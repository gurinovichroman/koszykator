// The report server's HTTP surface. Apposters strips the /app prefix, so
// https://<site>/app/report reaches this server as /report.

import type { IncomingMessage, ServerResponse } from "node:http";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import {
  BadReportError,
  checkSignature,
  clientIp,
  createIssue,
  deleteExpired,
  expiresAt,
  isReportId,
  issueBody,
  issueTitle,
  LIMITS,
  newReportId,
  parseReport,
  RateLimiter,
  readMeta,
  readStoredReport,
  signReport,
  storedBytes,
  storedIds,
  storeReport,
  writeMeta,
  type Fetch,
} from "./reports.ts";

const unzip = promisify(gunzip);

export interface Config {
  readonly dataDir: string;
  /** Empty until the owner sets one: reports wait, and the sweep after a restart opens their issues. */
  readonly githubToken: string;
  /** "owner/name" of the private repository the issues go to. */
  readonly githubRepo: string;
  /** The server's public address, without a trailing slash: download links start with it. */
  readonly publicUrl: string;
  readonly linkSecret: string;
}

export interface Deps {
  readonly fetch: Fetch;
  readonly now: () => Date;
  readonly log: (message: string) => void;
}

export function createHandler(config: Config, deps: Deps) {
  const limiter = new RateLimiter(() => deps.now().getTime());

  /** Opens the issue of a stored report; leaves it for the next sweep when GitHub fails. */
  async function announce(id: string, report: ReturnType<typeof parseReport>): Promise<void> {
    const meta = await readMeta(config.dataDir, id);
    if (!meta || meta.issue !== null || !config.githubToken) return;
    const link = `${config.publicUrl}/reports/${id}?sig=${signReport(id, config.linkSecret)}`;
    try {
      const issue = await createIssue(deps.fetch, config.githubToken, config.githubRepo, issueTitle(report), issueBody(report, link, expiresAt(meta)));
      await writeMeta(config.dataDir, id, { ...meta, issue });
    } catch (e) {
      deps.log(`report ${id}: issue not created: ${String(e)}`);
    }
  }

  /** Deletes expired reports and retries issues GitHub refused before. */
  async function sweep(): Promise<void> {
    for (const id of await deleteExpired(config.dataDir, deps.now())) deps.log(`report ${id}: deleted after ${LIMITS.retentionDays} days`);
    for (const id of await storedIds(config.dataDir)) {
      const meta = await readMeta(config.dataDir, id);
      const gz = meta?.issue === null ? await readStoredReport(config.dataDir, id) : null;
      if (gz) await announce(id, parseReport((await unzip(gz)).toString("utf8")));
    }
  }

  async function receive(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!limiter.allow(clientIp(req.headers["x-forwarded-for"], req.socket.remoteAddress))) return reply(res, 429, { error: "too many reports" });
    if (Number(req.headers["content-length"] ?? 0) > LIMITS.uploadBytes) return reply(res, 413, { error: "report too large" });
    const gz = await readBody(req, LIMITS.uploadBytes);
    if (!gz) return reply(res, 413, { error: "report too large" });
    let report;
    try {
      const text = (await unzip(gz, { maxOutputLength: LIMITS.reportBytes })).toString("utf8");
      report = parseReport(text);
    } catch (e) {
      return reply(res, 400, { error: e instanceof BadReportError ? e.message : "expected a gzipped report" });
    }
    if ((await storedBytes(config.dataDir)) + gz.length > LIMITS.storedBytes) {
      deps.log("report refused: storage full");
      return reply(res, 507, { error: "storage full" });
    }
    const id = newReportId(deps.now());
    await storeReport(config.dataDir, id, gz, deps.now());
    deps.log(`report ${id}: ${gz.length} bytes, ${report.error.name}`);
    await announce(id, report);
    reply(res, 201, { id });
  }

  async function download(id: string, sig: string, res: ServerResponse): Promise<void> {
    if (!isReportId(id) || !checkSignature(id, sig, config.linkSecret)) return reply(res, 404, { error: "not found" });
    const gz = await readStoredReport(config.dataDir, id);
    if (!gz) return reply(res, 404, { error: "not found" });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Encoding": "gzip",
      "Content-Disposition": `attachment; filename="koszykator-report-${id}.json"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    });
    res.end(gz);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname === "/" && req.method === "GET") return reply(res, 200, { ok: true });
      if (url.pathname === "/report" && req.method === "OPTIONS") return reply(res, 204, null);
      if (url.pathname === "/report" && req.method === "POST") return await receive(req, res);
      const m = /^\/reports\/([^/]+)$/.exec(url.pathname);
      if (m && req.method === "GET") return await download(m[1]!, url.searchParams.get("sig") ?? "", res);
      reply(res, 404, { error: "not found" });
    } catch (e) {
      deps.log(`${req.method} ${url.pathname} failed: ${String(e)}`);
      if (!res.headersSent) reply(res, 500, { error: "server error" });
    }
  }

  return { handle, sweep };
}

/** The extension posts from a chrome-extension:// page; no cookies are involved, so any origin may. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...CORS, ...(body === null ? {} : { "Content-Type": "application/json" }), "Cache-Control": "no-store" });
  res.end(body === null ? undefined : JSON.stringify(body));
}

/** The body, or null once it grows past `max`. */
function readBody(req: IncomingMessage, max: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        req.removeAllListeners("data");
        req.resume();
        resolve(null);
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve(size > max ? null : Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
