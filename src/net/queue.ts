// The only way to reach the network. Every request to allegro.pl goes through
// one RequestQueue: it enforces the pace, the per-optimization budget, the host
// allowlist, and stops for good on the first block (403 / captcha).

export interface FetchedPage {
  readonly url: string;
  readonly status: number;
  readonly text: string;
  readonly elapsedMs: number;
}

/** The part of a fetch Response the queue reads; also what the cart page's content script sends back. */
export interface FetchResponse {
  /** Final URL after redirects; may be empty. */
  readonly url: string;
  readonly status: number;
  text(): Promise<string>;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<FetchResponse>;

export interface QueueOptions {
  readonly minIntervalMs: number;
  readonly budget: number;
  readonly fetch: FetchFn;
  /** Returns a reason if the page means Allegro is blocking us, else null. */
  readonly detectBlock: (page: FetchedPage) => string | null;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export class BlockedError extends Error {
  constructor(
    readonly url: string,
    readonly reason: string,
  ) {
    super(`Allegro blocked the request (${reason}): ${url}`);
    this.name = "BlockedError";
  }
}

export class BudgetExhaustedError extends Error {
  constructor(readonly budget: number) {
    super(`Request budget of ${budget} is used up`);
    this.name = "BudgetExhaustedError";
  }
}

export class ForbiddenHostError extends Error {
  constructor(readonly url: string) {
    super(`Refusing to request a non-allegro.pl URL: ${url}`);
    this.name = "ForbiddenHostError";
  }
}

export function assertAllegroUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ForbiddenHostError(url);
  }
  const host = parsed.hostname;
  if (parsed.protocol !== "https:" || !(host === "allegro.pl" || host.endsWith(".allegro.pl"))) {
    throw new ForbiddenHostError(url);
  }
  return parsed;
}

export class RequestQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private lastStart = -Infinity;
  private used = 0;
  private blockedBy: BlockedError | null = null;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: QueueOptions) {
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get requestsUsed(): number {
    return this.used;
  }

  get requestsLeft(): number {
    return this.options.budget - this.used;
  }

  get blocked(): BlockedError | null {
    return this.blockedBy;
  }

  get(url: string): Promise<FetchedPage> {
    const run = () => this.run(url);
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async run(url: string): Promise<FetchedPage> {
    assertAllegroUrl(url);
    if (this.blockedBy) throw this.blockedBy;
    if (this.used >= this.options.budget) throw new BudgetExhaustedError(this.options.budget);

    const wait = this.lastStart + this.options.minIntervalMs - this.now();
    if (wait > 0) await this.sleep(wait);

    this.lastStart = this.now();
    this.used++;
    const response = await this.options.fetch(url, { credentials: "include", redirect: "follow" });
    const text = await response.text();
    const page: FetchedPage = { url: response.url || url, status: response.status, text, elapsedMs: this.now() - this.lastStart };

    const reason = this.options.detectBlock(page);
    if (reason) {
      this.blockedBy = new BlockedError(url, reason);
      throw this.blockedBy;
    }
    return page;
  }
}
