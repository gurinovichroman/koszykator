import { CART_URL } from "../adapter/allegro/cart.js";
import {
  CANDIDATES_PER_PRODUCT,
  DEFAULT_FEWER_PARCELS_MAX_EXTRA,
  DEFAULT_PARCEL_PENALTY,
  SOLVER_TIME_LIMIT_S,
} from "../constants.js";
import type { CurrentCart, Seller } from "../domain/types.js";
import type { RequestQueue } from "../net/queue.js";
import { NoCandidatesError, type PlanVariant, type Solver } from "../optimizer/index.js";
import type { UserSettings } from "../settings/settings.js";
import { collectCandidates } from "./candidates.js";
import { loadCart } from "./cart.js";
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
}

export interface OptimizeResult {
  readonly cart: CurrentCart;
  /** Cheapest first, then the other F8 variants that differ from it. */
  readonly variants: readonly PlanVariant[];
  readonly sellers: ReadonlyMap<string, Seller>;
}

/** The whole optimization for the current cart, with the user's settings. */
export async function optimizeCart({ queue, solver, settings, onStage }: OptimizeInput): Promise<OptimizeResult> {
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
  const candidates = await collectCandidates(loaded, queue, CANDIDATES_PER_PRODUCT, settings);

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
    });
    return { cart: loaded.cart, variants, sellers: problem.sellers };
  } catch (e) {
    if (!(e instanceof NoCandidatesError)) throw e;
    // Optimizer items are the cart lines in cart order.
    const line = loaded.cart.lines[e.itemIndex];
    if (!line) throw e;
    throw new NoOffersError(line.name);
  }
}

/** The user's filters leave a cart line without a single offer. */
export class NoOffersError extends Error {
  constructor(readonly itemName: string) {
    super(`No offer matches the settings for "${itemName}"`);
    this.name = "NoOffersError";
  }
}
