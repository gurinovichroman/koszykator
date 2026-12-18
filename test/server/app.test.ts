import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AllegroFormatError } from "../../src/adapter/allegro/json.js";
import { buildErrorReport, RunTrace, withTrace } from "../../src/extension/error-report.js";
import { DEFAULT_SETTINGS } from "../../src/settings/settings.js";
import { createHandler } from "../../server/app.ts";
import type { Fetch } from "../../server/reports.ts";
import { issueBody, LIMITS, parseReport } from "../../server/reports.ts";

const CART = "https://allegro.pl/koszyk";
const cartHtml = `<script type="application/json">{"cartData":{"cart":{"owner":{"id":"48151623"},"groups":[]}}}</script>`;
const context = { extensionVersion: "1.1.0", userAgent: "Chrome/131", language: "pl", now: new Date("2026-12-18T10:00:00Z") };

/** A report as the extension builds it: the cart did not parse. */
async function extensionReport(comment = "Kliknąłem dwa razy") {
  const trace = new RunTrace();
  await trace.wrap(async (url) => ({ url, status: 200, text: async () => cartHtml }))(CART, {});
  const error = await withTrace(trace, Promise.reject(new AllegroFormatError("$.cartData.cart.groups", "unknown group"))).catch((e: unknown) => e);
  return buildErrorReport(error, DEFAULT_SETTINGS, context, comment);
}

let dir: string;
let server: Server;
let base: string;
let now: Date;
let github: ReturnType<typeof vi.fn<Fetch>>;
let sweep: () => Promise<void>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "koszykator-reports-"));
  now = new Date("2026-12-18T10:00:00Z");
  let issues = 0;
  github = vi.fn<Fetch>(async () => ({ ok: true, status: 201, text: async () => JSON.stringify({ number: ++issues }) }));
  const handler = createHandler(
    { dataDir: dir, githubToken: "ghp_test", githubRepo: "owner/private", publicUrl: "https://example.test/app", linkSecret: "secret" },
    { fetch: (url, init) => github(url, init), now: () => now, log: () => {} },
  );
  sweep = handler.sweep;
  server = createServer((req, res) => void handler.handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

const post = (body: Buffer, ip = "203.0.113.7") =>
  fetch(`${base}/report`, { method: "POST", headers: { "Content-Type": "application/gzip", "X-Forwarded-For": `1.2.3.4, ${ip}` }, body: new Uint8Array(body) });
const gz = (value: unknown) => gzipSync(JSON.stringify(value));

/** The download link the issue body carries. */
function issueLink(): string {
  const init = github.mock.calls.at(-1)![1];
  return /\[download\]\(([^)]+)\)/.exec(JSON.parse(init.body).body)![1]!;
}

describe("report server", () => {
  it("keeps a report and opens a private issue without the cart or the comment", async () => {
    const report = await extensionReport();
    const res = await post(gz(report));
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const { id } = (await res.json()) as { id: string };

    const [url, init] = github.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/repos/owner/private/issues");
    expect(init.headers.Authorization).toBe("Bearer ghp_test");
    const issue = JSON.parse(init.body) as { title: string; body: string };
    expect(issue.title).toBe("[report] AllegroFormatError: Unexpected Allegro data at $.cartData.cart.groups: unknown group");
    expect(issue.body).toContain("cart data: yes; user comment: yes");
    expect(issue.body).toContain("until 2027-03-18");
    expect(issue.body).not.toContain("Kliknąłem");
    expect(issue.body).not.toContain("cartData\"");

    const link = issueLink().replace("https://example.test/app", base);
    expect(link).toContain(`/reports/${id}?sig=`);
    const download = await fetch(link);
    expect(download.status).toBe(200);
    expect(await download.json()).toEqual(report);
    expect((await fetch(link.replace(/sig=.*/, "sig=forged"))).status).toBe(404);
  });

  it("refuses what is not a report", async () => {
    expect((await post(gz({ kind: "something else" }))).status).toBe(400);
    expect((await post(Buffer.from("not gzip"))).status).toBe(400);
    const bomb = gzipSync(Buffer.alloc(LIMITS.reportBytes + 1, " "));
    expect((await post(bomb)).status).toBe(400);
    expect(github).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
  });

  it("limits reports per address", async () => {
    const body = gz(await extensionReport());
    for (let i = 0; i < LIMITS.perIpPerHour; i++) expect((await post(body)).status).toBe(201);
    expect((await post(body)).status).toBe(429);
    expect((await post(body, "198.51.100.1")).status).toBe(201);
  });

  it("keeps the report when GitHub fails and opens the issue on the next sweep", async () => {
    github.mockResolvedValueOnce({ ok: false, status: 503, text: async () => "down" });
    expect((await post(gz(await extensionReport()))).status).toBe(201);
    expect(github).toHaveBeenCalledTimes(1);
    await sweep();
    expect(github).toHaveBeenCalledTimes(2);
    await sweep();
    expect(github).toHaveBeenCalledTimes(2);
  });

  it("keeps reports without a GitHub token and opens their issues once it is set", async () => {
    const config = { dataDir: dir, githubRepo: "owner/private", publicUrl: "https://example.test/app", linkSecret: "secret" };
    const deps = { fetch: (url: string, init: Parameters<Fetch>[1]) => github(url, init), now: () => now, log: () => {} };
    const tokenless = createServer((req, res) => void createHandler({ ...config, githubToken: "" }, deps).handle(req, res));
    await new Promise<void>((resolve) => tokenless.listen(0, "127.0.0.1", resolve));
    const res = await fetch(`http://127.0.0.1:${(tokenless.address() as AddressInfo).port}/report`, {
      method: "POST",
      body: new Uint8Array(gz(await extensionReport())),
    });
    await new Promise((resolve) => tokenless.close(resolve));
    expect(res.status).toBe(201);
    expect(github).not.toHaveBeenCalled();
    await createHandler({ ...config, githubToken: "ghp_new" }, deps).sweep();
    expect(github).toHaveBeenCalledTimes(1);
  });

  it("deletes reports after the retention period", async () => {
    await post(gz(await extensionReport()));
    const link = issueLink().replace("https://example.test/app", base);
    now = new Date(now.getTime() + (LIMITS.retentionDays - 1) * 24 * 3600_000);
    await sweep();
    expect((await readdir(dir)).length).toBe(2);
    now = new Date(now.getTime() + 2 * 24 * 3600_000);
    await sweep();
    expect(await readdir(dir)).toEqual([]);
    expect((await fetch(link)).status).toBe(404);
  });

  it("answers the CORS preflight and the health check", async () => {
    const pre = await fetch(`${base}/report`, { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-headers")).toBe("Content-Type");
    expect((await fetch(`${base}/`)).status).toBe(200);
  });
});

describe("issueBody", () => {
  it("renders text from the report literally: no mentions, links or markup", async () => {
    const report = parseReport(
      JSON.stringify({ ...(await extensionReport()), error: { name: "Error", message: "@everyone `x` [a](https://evil.test) **b**" } }),
    );
    const body = issueBody(report, "https://example.test/app/reports/x", new Date("2027-03-18T00:00:00Z"));
    expect(body).toContain("**Error:** `` Error: @everyone `x` [a](https://evil.test) **b** ``");
  });
});
