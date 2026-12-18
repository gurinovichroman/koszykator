// What the panel sends the developer when it fails, at the user's click: the
// only request the extension makes outside allegro.pl. The report server
// (server/) keeps it for a limited time and opens a private issue.

import { CART_URL, cartSnapshot } from "../adapter/allegro/cart.js";
import { AllegroFormatError } from "../adapter/allegro/json.js";
import { REPORT_PAGES_KEPT } from "../constants.js";
import type { FetchFn } from "../net/queue.js";
import type { UserSettings } from "../settings/settings.js";

/** Also allowed by connect-src in the manifest's CSP; nothing else outside the extension is. */
export const REPORT_URL = "https://koszykator.apposters.com/app/report";
/** The server refuses longer comments. */
export const MAX_REPORT_COMMENT = 2000;

export interface RequestRecord {
  readonly url: string;
  /** Where redirects led, when not to `url`. */
  readonly finalUrl?: string;
  readonly status?: number;
  readonly ms: number;
  /** Why the request failed before Allegro answered. */
  readonly error?: string;
}

/** The requests of one cart read or optimization, and the last pages they fetched. */
export class RunTrace {
  readonly requests: RequestRecord[] = [];
  private cart: string | undefined;
  /** Insertion-ordered, oldest first; a page fails to parse right after it arrives, so the last few suffice. */
  private readonly pages = new Map<string, string>();

  constructor(
    private readonly keepPages = REPORT_PAGES_KEPT,
    private readonly now: () => number = () => performance.now(),
  ) {}

  wrap(fetch: FetchFn): FetchFn {
    return async (url, init) => {
      const start = this.now();
      try {
        const response = await fetch(url, init);
        const text = await response.text();
        const ms = Math.round(this.now() - start);
        this.requests.push({ url, ...(response.url && response.url !== url ? { finalUrl: response.url } : {}), status: response.status, ms });
        this.keep(url, text);
        return { url: response.url, status: response.status, text: async () => text };
      } catch (e) {
        this.requests.push({ url, ms: Math.round(this.now() - start), error: String(e) });
        throw e;
      }
    };
  }

  cartPage(): string | undefined {
    return this.cart;
  }

  page(url: string): string | undefined {
    return url === CART_URL ? this.cart : this.pages.get(url);
  }

  /** Kept pages other than the cart, oldest first. */
  otherPages(): { url: string; html: string }[] {
    return [...this.pages].map(([url, html]) => ({ url, html }));
  }

  private keep(url: string, text: string): void {
    if (url === CART_URL) {
      this.cart = text;
      return;
    }
    this.pages.delete(url);
    this.pages.set(url, text);
    if (this.pages.size > this.keepPages) this.pages.delete(this.pages.keys().next().value!);
  }
}

const traces = new WeakMap<object, RunTrace>();

/** `promise`, whose rejection carries `trace` for traceOf. */
export function withTrace<T>(trace: RunTrace, promise: Promise<T>): Promise<T> {
  return promise.catch((e: unknown) => {
    if (typeof e === "object" && e !== null && !traces.has(e)) traces.set(e, trace);
    throw e;
  });
}

export function traceOf(e: unknown): RunTrace | undefined {
  return typeof e === "object" && e !== null ? traces.get(e) : undefined;
}

export interface ErrorInfo {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  /** The error's own fields, such as the JSON path of an AllegroFormatError. */
  readonly fields?: Record<string, string | number | boolean | null>;
  readonly cause?: ErrorInfo;
}

export interface ErrorReport {
  readonly kind: "koszykator-error-report";
  readonly version: 1;
  readonly extensionVersion: string;
  readonly createdAt: string;
  readonly userAgent: string;
  readonly language: string;
  readonly error: ErrorInfo;
  /** Pinned offers as a count: their ids are in the cart data when it matters. */
  readonly settings: Omit<UserSettings, "pinnedOffers"> & { readonly pinnedOffers: number };
  readonly requests: readonly RequestRecord[];
  /** Allegro pages as fetched: the one that did not parse, or those the failure may depend on. Never the cart page. */
  readonly pages: readonly { readonly url: string; readonly html: string }[];
  /** The cart data block with the account id zeroed (see cartSnapshot); null when the cart is not involved or cannot be cut out. */
  readonly cartData: string | null;
  /** What the user wrote about the failure; may be empty. */
  readonly comment: string;
}

export interface ReportContext {
  readonly extensionVersion: string;
  readonly userAgent: string;
  readonly language: string;
  readonly now: Date;
}

export function buildErrorReport(error: unknown, settings: UserSettings, context: ReportContext, comment = ""): ErrorReport {
  const trace = traceOf(error);
  const failedAt = error instanceof AllegroFormatError ? (error.source ?? CART_URL) : null;
  let pages: { url: string; html: string }[] = [];
  let cartData: string | null = null;
  if (failedAt !== null && failedAt !== CART_URL) {
    // A page that did not parse is a test snapshot by itself.
    const html = trace?.page(failedAt);
    if (html !== undefined) pages = [{ url: failedAt, html }];
  } else {
    const cart = trace?.cartPage();
    cartData = cart === undefined ? null : cartSnapshot(cart);
    // Other failures (delivery rule, bugs) may depend on any page read so far.
    if (failedAt === null) pages = trace?.otherPages() ?? [];
  }
  return {
    kind: "koszykator-error-report",
    version: 1,
    extensionVersion: context.extensionVersion,
    createdAt: context.now.toISOString(),
    userAgent: context.userAgent,
    language: context.language,
    error: describeError(error),
    settings: { ...settings, pinnedOffers: settings.pinnedOffers.length },
    requests: trace?.requests ?? [],
    pages,
    cartData,
    comment: comment.trim().slice(0, MAX_REPORT_COMMENT),
  };
}

const MAX_CAUSE_DEPTH = 3;

function describeError(e: unknown, depth = 0): ErrorInfo {
  if (!(e instanceof Error)) return { name: typeof e, message: String(e) };
  const fields = Object.fromEntries(
    Object.entries(e).filter(
      ([key, value]) =>
        !["name", "message", "stack", "cause"].includes(key) && (value === null || ["string", "number", "boolean"].includes(typeof value)),
    ),
  ) as Record<string, string | number | boolean | null>;
  return {
    name: e.name,
    message: e.message,
    ...(e.stack ? { stack: e.stack } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(e.cause !== undefined && depth < MAX_CAUSE_DEPTH ? { cause: describeError(e.cause, depth + 1) } : {}),
  };
}

const SEND_TIMEOUT_MS = 60_000;

/** Posts the report gzipped (HTML pages shrink about tenfold); throws unless the server kept it. */
export async function sendErrorReport(report: ErrorReport, fetchFn: typeof fetch = fetch): Promise<void> {
  const gzipped = await new Response(
    new Blob([JSON.stringify(report)]).stream().pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
  const response = await fetchFn(REPORT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/gzip" },
    body: gzipped,
    credentials: "omit",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (response.status !== 201) throw new Error(`The report server answered ${response.status}`);
}
