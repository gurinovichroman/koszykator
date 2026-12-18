// The user's settings (F3, F4): what they are, their defaults, and how a stored
// copy of unknown shape is read back. No chrome.* here: storage lives in the extension.

import { DEFAULT_MIN_SELLER_RATING, DEFAULT_SMART_THRESHOLD } from "../constants.js";
import { isIsoDate, type IsoDate } from "../domain/dates.js";
import { DELIVERY_METHODS, type Condition, type DeliveryMethod, type Grosze } from "../domain/types.js";

export const CONDITIONS: readonly Condition[] = ["new", "used"];

export interface UserSettings {
  /** F4: delivery methods the plan may use; never empty. */
  readonly methods: readonly DeliveryMethod[];
  /** F4: order value from which Smart makes each method free. */
  readonly smartThreshold: Readonly<Record<DeliveryMethod, Grosze>>;
  /** Whether the user has Smart; null means "as the cart says". */
  readonly hasSmart: boolean | null;
  /** F3: accepted offer conditions; never empty. */
  readonly conditions: readonly Condition[];
  /** F3: minimum share of positive seller ratings, in percent. */
  readonly minSellerRating: number;
  /** F3: whether sellers nobody has rated yet pass the rating filter. */
  readonly includeUnratedSellers: boolean;
  /** F3: only offers with Smart. */
  readonly onlySmart: boolean;
  /** F3: the latest day every parcel must arrive by; null for no limit. */
  readonly deliverBy: IsoDate | null;
  /** F3: seller logins never to buy from. */
  readonly blockedSellers: readonly string[];
  /** F2: cart offers the user keeps as they are (rule "exact"); every other line may take any offer of its product. */
  readonly pinnedOffers: readonly string[];
}

export const DEFAULT_SETTINGS: UserSettings = {
  methods: ["pickup", "courier"],
  smartThreshold: DEFAULT_SMART_THRESHOLD,
  hasSmart: null,
  conditions: ["new"],
  minSellerRating: DEFAULT_MIN_SELLER_RATING,
  includeUnratedSellers: true,
  onlySmart: false,
  deliverBy: null,
  blockedSellers: [],
  pinnedOffers: [],
};

/**
 * Settings from storage, which may be missing, from an older version or
 * edited by hand. Each field that is not valid falls back to its default.
 * A delivery date no later than `today` cannot be met any more and means no limit again.
 */
export function readSettings(stored: unknown, today: IsoDate): UserSettings {
  const s = isRecord(stored) ? stored : {};
  const d = DEFAULT_SETTINGS;
  return {
    methods: subset(s.methods, DELIVERY_METHODS) ?? d.methods,
    smartThreshold: Object.fromEntries(
      DELIVERY_METHODS.map((m) => {
        const v = isRecord(s.smartThreshold) ? s.smartThreshold[m] : undefined;
        return [m, Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : d.smartThreshold[m]];
      }),
    ) as Record<DeliveryMethod, Grosze>,
    hasSmart: typeof s.hasSmart === "boolean" || s.hasSmart === null ? s.hasSmart : d.hasSmart,
    conditions: subset(s.conditions, CONDITIONS) ?? d.conditions,
    minSellerRating:
      typeof s.minSellerRating === "number" && s.minSellerRating >= 0 && s.minSellerRating <= 100
        ? s.minSellerRating
        : d.minSellerRating,
    includeUnratedSellers: typeof s.includeUnratedSellers === "boolean" ? s.includeUnratedSellers : d.includeUnratedSellers,
    onlySmart: typeof s.onlySmart === "boolean" ? s.onlySmart : d.onlySmart,
    deliverBy: isIsoDate(s.deliverBy) && s.deliverBy > today ? s.deliverBy : d.deliverBy,
    blockedSellers: Array.isArray(s.blockedSellers) ? parseLogins(s.blockedSellers.filter((x): x is string => typeof x === "string").join("\n")) : d.blockedSellers,
    pinnedOffers: Array.isArray(s.pinnedOffers)
      ? [...new Set(s.pinnedOffers.filter((x): x is string => typeof x === "string" && /^\d+$/.test(x)))]
      : d.pinnedOffers,
  };
}

/** Logins typed one per line or separated by commas, trimmed and without repeats. */
export function parseLogins(text: string): string[] {
  const seen = new Set<string>();
  const logins: string[] = [];
  for (const raw of text.split(/[\n,]/)) {
    const login = raw.trim();
    if (login && !seen.has(login.toLowerCase())) {
      seen.add(login.toLowerCase());
      logins.push(login);
    }
  }
  return logins;
}

/** The non-empty part of `value` made of `allowed` items, in their order; null if none. */
function subset<T extends string>(value: unknown, allowed: readonly T[]): T[] | null {
  if (!Array.isArray(value)) return null;
  const picked = allowed.filter((a) => value.includes(a));
  return picked.length > 0 ? picked : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
