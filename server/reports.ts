// Error reports sent by the extension's "Report the error" button: what a
// valid report is, where it is kept, and the issue that tells the developer.
// No dependencies: Node runs this file as is (type stripping), so only
// erasable TypeScript is allowed here.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const LIMITS = {
  /** Gzipped upload; a report with 20 Allegro pages is about 1 MB gzipped. */
  uploadBytes: 10 * 1024 * 1024,
  /** The same report unpacked. */
  reportBytes: 40 * 1024 * 1024,
  commentChars: 2000,
  perIpPerHour: 10,
  perDay: 200,
  /** All kept reports together; the app's disk also holds its image. */
  storedBytes: 1024 * 1024 * 1024,
  retentionDays: 90,
  /** GitHub refuses issue bodies over 65 536 characters. */
  issueBodyChars: 60_000,
  issueRequests: 40,
};

export class BadReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadReportError";
  }
}

/** The fields the server reads; the rest of the report is kept as sent. */
export interface Report {
  readonly extensionVersion: string;
  readonly createdAt: string;
  readonly userAgent: string;
  readonly language: string;
  readonly error: ErrorInfo;
  readonly settings: unknown;
  readonly requests: readonly { readonly url: string; readonly status?: number; readonly ms?: number; readonly error?: string }[];
  readonly pages: readonly { readonly url: string; readonly html: string }[];
  readonly cartData: string | null;
  readonly comment: string;
}

export interface ErrorInfo {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly fields?: Record<string, unknown>;
  readonly cause?: ErrorInfo;
}

/** Throws BadReportError unless `text` is a report as the extension builds it. */
export function parseReport(text: string): Report {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BadReportError("not JSON");
  }
  const r = record(value, "report");
  if (r.kind !== "koszykator-error-report" || r.version !== 1) throw new BadReportError("not a Koszykator error report");
  const requests = array(r.requests, "requests").map((q, i) => {
    const req = record(q, `requests[${i}]`);
    return {
      url: str(req.url, `requests[${i}].url`, 2000),
      ...(req.status === undefined ? {} : { status: num(req.status, `requests[${i}].status`) }),
      ...(req.ms === undefined ? {} : { ms: num(req.ms, `requests[${i}].ms`) }),
      ...(req.error === undefined ? {} : { error: str(req.error, `requests[${i}].error`, 2000) }),
    };
  });
  const pages = array(r.pages, "pages").map((p, i) => {
    const page = record(p, `pages[${i}]`);
    return { url: str(page.url, `pages[${i}].url`, 2000), html: str(page.html, `pages[${i}].html`, Infinity) };
  });
  return {
    extensionVersion: str(r.extensionVersion, "extensionVersion", 50),
    createdAt: str(r.createdAt, "createdAt", 50),
    userAgent: str(r.userAgent, "userAgent", 500),
    language: str(r.language, "language", 20),
    error: errorInfo(r.error, "error", 0),
    settings: r.settings ?? null,
    requests,
    pages,
    cartData: r.cartData === null ? null : str(r.cartData, "cartData", Infinity),
    comment: r.comment === undefined ? "" : str(r.comment, "comment", LIMITS.commentChars),
  };
}

function errorInfo(v: unknown, path: string, depth: number): ErrorInfo {
  const e = record(v, path);
  return {
    name: str(e.name, `${path}.name`, 200),
    message: str(e.message, `${path}.message`, 5000),
    ...(e.stack === undefined ? {} : { stack: str(e.stack, `${path}.stack`, 20_000) }),
    ...(e.fields === undefined ? {} : { fields: record(e.fields, `${path}.fields`) }),
    ...(e.cause === undefined || depth >= 3 ? {} : { cause: errorInfo(e.cause, `${path}.cause`, depth + 1) }),
  };
}

function record(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new BadReportError(`${path}: expected an object`);
  return v as Record<string, unknown>;
}
function array(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) throw new BadReportError(`${path}: expected an array`);
  return v;
}
function str(v: unknown, path: string, max: number): string {
  if (typeof v !== "string" || v.length > max) throw new BadReportError(`${path}: expected a string up to ${max} characters`);
  return v;
}
function num(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new BadReportError(`${path}: expected a number`);
  return v;
}

/** Sliding one-hour window per address, and a calendar-free 24-hour cap for everyone. */
export class RateLimiter {
  private readonly byIp = new Map<string, number[]>();
  private all: number[] = [];
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  allow(ip: string): boolean {
    const t = this.now();
    this.all = this.all.filter((x) => x > t - 24 * 3600_000);
    const mine = (this.byIp.get(ip) ?? []).filter((x) => x > t - 3600_000);
    if (mine.length >= LIMITS.perIpPerHour || this.all.length >= LIMITS.perDay) {
      this.byIp.set(ip, mine);
      return false;
    }
    mine.push(t);
    this.all.push(t);
    this.byIp.set(ip, mine);
    return true;
  }
}

/** The client address as nginx saw it: the last X-Forwarded-For entry is the one nginx appended. */
export function clientIp(forwardedFor: string | string[] | undefined, remote: string | undefined): string {
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor;
  const last = header?.split(",").map((s) => s.trim()).filter(Boolean).pop();
  return last ?? remote ?? "unknown";
}

const ID = /^\d{8}-\d{6}-[0-9a-f]{8}$/;

export function newReportId(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `${stamp}-${randomBytes(4).toString("hex")}`;
}

export function isReportId(id: string): boolean {
  return ID.test(id);
}

/** Who may download a report: whoever has its link, and the link is only in the private issue. */
export function signReport(id: string, secret: string): string {
  return createHmac("sha256", secret).update(id).digest("base64url");
}

export function checkSignature(id: string, sig: string, secret: string): boolean {
  const want = Buffer.from(signReport(id, secret));
  const got = Buffer.from(sig);
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface ReportMeta {
  readonly receivedAt: string;
  /** null until the issue is created; the hourly sweep retries. */
  readonly issue: number | null;
}

const gzPath = (dir: string, id: string) => join(dir, `${id}.json.gz`);
const metaPath = (dir: string, id: string) => join(dir, `${id}.meta.json`);

export async function storeReport(dir: string, id: string, gzipped: Buffer, now: Date): Promise<void> {
  await writeFile(gzPath(dir, id), gzipped);
  await writeMeta(dir, id, { receivedAt: now.toISOString(), issue: null });
}

export async function writeMeta(dir: string, id: string, meta: ReportMeta): Promise<void> {
  await writeFile(metaPath(dir, id), JSON.stringify(meta));
}

export async function readMeta(dir: string, id: string): Promise<ReportMeta | null> {
  try {
    return JSON.parse(await readFile(metaPath(dir, id), "utf8")) as ReportMeta;
  } catch {
    return null;
  }
}

export async function readStoredReport(dir: string, id: string): Promise<Buffer | null> {
  try {
    return await readFile(gzPath(dir, id));
  } catch {
    return null;
  }
}

export async function storedIds(dir: string): Promise<string[]> {
  // Either file counts: a crash between writing the report and its meta must not leave the report undeletable.
  const ids = (await readdir(dir)).map((f) => f.replace(/\.(meta\.json|json\.gz)$/, "")).filter(isReportId);
  return [...new Set(ids)];
}

export async function storedBytes(dir: string): Promise<number> {
  let total = 0;
  for (const f of await readdir(dir)) total += (await stat(join(dir, f))).size;
  return total;
}

/** Deletes reports older than the retention period; returns their ids. */
export async function deleteExpired(dir: string, now: Date): Promise<string[]> {
  const cutoff = now.getTime() - LIMITS.retentionDays * 24 * 3600_000;
  const gone: string[] = [];
  for (const id of await storedIds(dir)) {
    const meta = await readMeta(dir, id);
    // Without meta the file's own age decides; a report being stored right now is new.
    const receivedAt = meta ? Date.parse(meta.receivedAt) : await stat(gzPath(dir, id)).then((s) => s.mtimeMs, () => 0);
    if (receivedAt >= cutoff) continue;
    await rm(gzPath(dir, id), { force: true });
    await rm(metaPath(dir, id), { force: true });
    gone.push(id);
  }
  return gone;
}

export function expiresAt(meta: ReportMeta): Date {
  return new Date(Date.parse(meta.receivedAt) + LIMITS.retentionDays * 24 * 3600_000);
}

/** An inline code span that renders `text` literally: no markdown, no @mentions, no links. */
function code(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const ticks = "`".repeat(Math.max(1, ...[...flat.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return flat ? `${ticks} ${flat} ${ticks}` : "—";
}

function block(text: string): string {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}\n${text}\n${fence}`;
}

const MAX_TITLE = 120;

export function issueTitle(report: Report): string {
  const line = `[report] ${report.error.name}: ${report.error.message}`.replace(/\s+/g, " ");
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
}

/**
 * The issue lives in a private repository and is kept after the report is
 * deleted, so it holds only what is not personal: the error and the request
 * log. The cart, the pages and the user's comment stay in the report file.
 */
export function issueBody(report: Report, link: string, until: Date): string {
  const e = report.error;
  const lines = [
    `**Error:** ${code(`${e.name}: ${e.message}`)}`,
    ...Object.entries(e.fields ?? {}).map(([k, v]) => `- ${k}: ${code(String(v))}`),
    "",
    `**Extension:** ${code(report.extensionVersion)} · **UI language:** ${code(report.language)} · **Created:** ${code(report.createdAt)}`,
    `**Browser:** ${code(report.userAgent)}`,
    "",
    `**Report file:** [download](${link}) (until ${until.toISOString().slice(0, 10)}). ` +
      `Allegro pages: ${report.pages.length}; cart data: ${report.cartData === null ? "no" : "yes"}; user comment: ${report.comment ? "yes" : "no"}.`,
  ];
  let cause = e.cause;
  while (cause) {
    lines.push(`**Caused by:** ${code(`${cause.name}: ${cause.message}`)}`);
    cause = cause.cause;
  }
  if (e.stack) lines.push("", "<details><summary>Stack</summary>", "", block(e.stack), "", "</details>");
  const requests = report.requests.slice(-LIMITS.issueRequests);
  if (requests.length) {
    const rows = requests.map((r) => `${r.status ?? r.error ?? "?"}  ${r.ms ?? "?"} ms  ${r.url}`);
    const skipped = report.requests.length - requests.length;
    lines.push(
      "",
      `<details><summary>Requests (${report.requests.length}${skipped ? `, last ${requests.length}` : ""})</summary>`,
      "",
      block(rows.join("\n")),
      "",
      "</details>",
    );
  }
  const body = lines.join("\n");
  return body.length > LIMITS.issueBodyChars ? `${body.slice(0, LIMITS.issueBodyChars)}\n\n(cut)` : body;
}

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** Opens an issue in `repo` ("owner/name"); returns its number. */
export async function createIssue(fetch: Fetch, token: string, repo: string, title: string, body: string): Promise<number> {
  const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "koszykator-report-server",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title, body }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${text.slice(0, 300)}`);
  const number = (JSON.parse(text) as { number?: unknown }).number;
  if (typeof number !== "number") throw new Error("GitHub answered without an issue number");
  return number;
}
