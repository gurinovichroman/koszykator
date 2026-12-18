import { detectAllegroBlock } from "../adapter/allegro/blocking.js";
import { CART_URL, isCartUrl, parseCartPage } from "../adapter/allegro/cart.js";
import { MIN_REQUEST_INTERVAL_MS, REQUEST_BUDGET_PER_OPTIMIZATION } from "../constants.js";
import type { CurrentCart } from "../domain/types.js";
import { RequestQueue, type FetchFn } from "../net/queue.js";
import type { Solver } from "../optimizer/index.js";
import { optimizeCart, type OptimizeResult, type Progress, type Stage } from "../pipeline/optimize.js";
import type { UserSettings } from "../settings/settings.js";
import { loadHighs } from "../solver/highs.js";
import { RunTrace, withTrace } from "./error-report.js";
import { fetchThroughTab } from "./tab-fetch.js";

export interface Run {
  readonly done: Promise<OptimizeResult>;
  /** Stops before the next request; `done` then rejects with StoppedError. */
  stop(): void;
}

export class NotOnCartError extends Error {
  constructor() {
    super("The active tab is not the Allegro cart");
    this.name = "NotOnCartError";
  }
}

export class StoppedError extends Error {
  constructor() {
    super("Stopped by the user");
    this.name = "StoppedError";
  }
}

let solver: Promise<Solver> | undefined;

/** HiGHS from the extension's own copy of the binary; loaded once per panel. */
function getSolver(): Promise<Solver> {
  solver ??= fetch(chrome.runtime.getURL("highs.wasm"))
    .then((r) => r.arrayBuffer())
    .then((bytes) => loadHighs(bytes));
  solver.catch(() => (solver = undefined));
  return solver;
}

async function activeCartTab(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url || !isCartUrl(tab.url)) throw new NotOnCartError();
  return tab.id;
}

/** The cart open in the active tab, for choosing which lines to pin (F2): one request, through its own queue. */
export function readCart(): Promise<CurrentCart> {
  const trace = new RunTrace();
  return withTrace(
    trace,
    (async () => {
      const queue = new RequestQueue({
        minIntervalMs: MIN_REQUEST_INTERVAL_MS,
        budget: 1,
        fetch: trace.wrap(fetchThroughTab(await activeCartTab())),
        detectBlock: detectAllegroBlock,
      });
      const page = await queue.get(CART_URL);
      if (page.status !== 200) throw new Error(`Cart page answered ${page.status}`);
      return parseCartPage(page.text);
    })(),
  );
}

/** Optimizes the cart open in the active tab; requests go through that tab's content script. */
export function startOptimization(settings: UserSettings, onProgress: (progress: Progress) => void): Run {
  let stopped = false;
  const trace = new RunTrace();
  const done = (async () => {
    const throughTab = trace.wrap(fetchThroughTab(await activeCartTab()));
    let stage: Stage = "cart";
    let requests = 0;
    const fetchFn: FetchFn = (url, init) => {
      if (stopped) throw new StoppedError();
      requests++;
      onProgress({ stage, requests });
      return throughTab(url, init);
    };
    const queue = new RequestQueue({
      minIntervalMs: MIN_REQUEST_INTERVAL_MS,
      budget: REQUEST_BUDGET_PER_OPTIMIZATION,
      fetch: fetchFn,
      detectBlock: detectAllegroBlock,
    });
    return optimizeCart({
      queue,
      solver: await getSolver(),
      settings,
      onStage: (s) => {
        stage = s;
        onProgress({ stage, requests });
      },
    });
  })();
  return { done: withTrace(trace, done), stop: () => (stopped = true) };
}
