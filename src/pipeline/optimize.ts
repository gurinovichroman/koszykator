import { CART_URL } from "../adapter/allegro/cart.js";
import {
  CANDIDATES_PER_PRODUCT,
  DEFAULT_FEWER_PARCELS_MAX_EXTRA,
  DEFAULT_PARCEL_PENALTY,
  SOLVER_TIME_LIMIT_S,
} from "../constants.js";
import { todayInPoland, type IsoDate } from "../domain/dates.js";
import type { CurrentCart, Grosze, Seller } from "../domain/types.js";
import type { RequestQueue } from "../net/queue.js";
import { NoCandidatesError, type PlanVariant, type Problem, type Solver } from "../optimizer/index.js";
import type { UserSettings } from "../settings/settings.js";
import { cartOfferIssues, collectCandidates, type CartOfferIssue } from "./candidates.js";
import { loadCart } from "./cart.js";
import { deadlineOf } from "./deadline.js";
import { checkCartDelivery } from "./delivery-check.js";
import { findVerifiedPlans } from "./verify.js";

/** Pipeline steps as the progress screen names them (PRD «Конвейер»). */
export type Stage = "cart" | "offers" | "recheck";

export interface Progress {
  readonly stage: Stage;
  /** Requests to Allegro made so far. */
  readonly requests: number;
}

export interface OptimizeInput {
  readonly queue: RequestQueue;
  readonly solver: Solver;
  readonly settings: UserSettings;
  readonly onStage?: (stage: Stage) => void;
  /** The day Allegro's relative delivery times count from; today in Poland unless a test sets it. */
  readonly today?: IsoDate;
}

export interface OptimizeResult {
  readonly cart: CurrentCart;
  /** Cheapest first, then the other F8 variants that differ from it. */
  readonly variants: readonly PlanVariant[];
  readonly sellers: ReadonlyMap<string, Seller>;
  /** Cart line index → why its own offer cannot stay in any plan. */
  readonly cartIssues: ReadonlyMap<number, readonly CartOfferIssue[]>;
  /** Offer id → unit price, re-read from its page, for every offer of every variant. */
  readonly unitPrices: ReadonlyMap<string, Grosze>;
}

/** The whole optimization for the current cart, with the user's settings. */
export async function optimizeCart({ queue, solver, settings, onStage, today = todayInPoland() }: OptimizeInput): Promise<OptimizeResult> {
  onStage?.("cart");
  const page = await queue.get(CART_URL);
  if (page.status !== 200) throw new Error(`Cart page answered ${page.status}`);
  const loaded = await loadCart(page.text, queue, new Set(settings.pinnedOffers));
  const optimizerSettings = {
    methods: settings.methods,
    hasSmart: settings.hasSmart ?? loaded.cart.hasSmart,
    smartThreshold: settings.smartThreshold,
  };
  checkCartDelivery(loaded, optimizerSettings);

  onStage?.("offers");
  const candidates = await collectCandidates(loaded, queue, CANDIDATES_PER_PRODUCT, settings, today);

  onStage?.("recheck");
  try {
    const { variants, problem } = await findVerifiedPlans({
      loaded,
      candidates,
      settings: optimizerSettings,
      queue,
      solver,
      timeLimitS: SOLVER_TIME_LIMIT_S,
      variants: { fewerParcelsMaxExtra: DEFAULT_FEWER_PARCELS_MAX_EXTRA, parcelPenalty: DEFAULT_PARCEL_PENALTY },
      deadline: deadlineOf(settings.deliverBy, today),
    });
    return {
      cart: loaded.cart,
      variants,
      sellers: problem.sellers,
      cartIssues: cartOfferIssues(loaded, settings, settings.methods, today),
      unitPrices: unitPrices(variants, problem),
    };
  } catch (e) {
    if (!(e instanceof NoCandidatesError)) throw e;
    // Optimizer items are the cart lines in cart order.
    const line = loaded.cart.lines[e.itemIndex];
    if (!line) throw e;
    throw new NoOffersError(line.name);
  }
}

function unitPrices(variants: readonly PlanVariant[], problem: Problem): Map<string, Grosze> {
  const prices = new Map<string, Grosze>();
  for (const { plan } of variants) {
    for (const a of plan.assignments) {
      const offer = problem.items[a.itemIndex]?.candidates.find((o) => o.offerId === a.offerId);
      if (!offer) throw new Error(`Plan offer ${a.offerId} is not a candidate for cart line ${a.itemIndex}`);
      prices.set(a.offerId, offer.price);
    }
  }
  return prices;
}

/** The user's filters leave a cart line without a single offer. */
export class NoOffersError extends Error {
  constructor(readonly itemName: string) {
    super(`No offer matches the settings for "${itemName}"`);
    this.name = "NoOffersError";
  }
}
