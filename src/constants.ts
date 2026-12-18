// The only place in code for limits and thresholds. Values come from docs/PRD.md.

import type { DeliveryMethod, Grosze } from "./domain/types.js";

export const DEFAULT_SMART_THRESHOLD: Readonly<Record<DeliveryMethod, Grosze>> = {
  pickup: 4500,
  courier: 6500,
};

export const CANDIDATES_PER_PRODUCT = 30;
/** F3 default minimum share of positive seller ratings, in percent. */
export const DEFAULT_MIN_SELLER_RATING = 50;
/** F6 reads a product's all-offers list up to this page, looking for shared sellers' offers. */
export const LISTING_PAGES_PER_PRODUCT = 3;
/** Requests per cart product kept for re-checking plan offers; F6 page reads never touch them. */
export const RECHECK_RESERVE_PER_PRODUCT = 2;

export const MIN_REQUEST_INTERVAL_MS = 500;
export const REQUEST_BUDGET_PER_OPTIMIZATION = 150;

export const CANDIDATE_CACHE_TTL_MS = 15 * 60 * 1000;

export const SOLVER_TIME_LIMIT_S = 1;
/** Above this many seller pick combinations the MILP falls back from patterns to the compact model. */
export const MILP_PATTERN_LIMIT = 50_000;

/** F8: the fewest-parcels plan may cost at most this much more than the cheapest plan. */
export const DEFAULT_FEWER_PARCELS_MAX_EXTRA: Grosze = 1000;
/** F8: the balanced plan counts every parcel as this much extra. */
export const DEFAULT_PARCEL_PENALTY: Grosze = 300;

/** F10: once the plan is applied, Allegro's cart total may differ from the plan's by at most this (PRD F10). */
export const APPLIED_TOTAL_TOLERANCE: Grosze = 100;

export const SPIKE_PRODUCT_COUNT = 3;
export const SPIKE_COMPETITOR_OFFER_COUNT = 3;

/** An error report keeps this many of the last Allegro pages besides the cart: enough for all offer pages of a 15-line cart. */
export const REPORT_PAGES_KEPT = 20;
