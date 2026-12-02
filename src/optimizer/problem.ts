import {
  assertGrosze,
  type CombineRule,
  type DeliveryMethod,
  type Grosze,
  type Offer,
  type Seller,
} from "../domain/types.js";

export interface OptimizerItem {
  readonly qty: number;
  readonly candidates: readonly Offer[];
}

export interface OptimizerSettings {
  readonly methods: readonly DeliveryMethod[];
  readonly hasSmart: boolean;
  readonly smartThreshold: Readonly<Record<DeliveryMethod, Grosze>>;
}

export interface Problem {
  readonly items: readonly OptimizerItem[];
  readonly sellers: ReadonlyMap<string, Seller>;
  readonly settings: OptimizerSettings;
}

/** What pricing a parcel needs to know of each item in it. */
export interface ParcelMember {
  /** Shipping the item alone (DeliveryOption.price). */
  readonly deliveryPrice: Grosze;
  /** DeliveryOption.addOn. */
  readonly deliveryAddOn: Grosze;
  readonly carrier: string | null;
  readonly packageSize: number | null;
  /** Units of the offer bought. */
  readonly units: number;
}

/** Buying `offer` for item `itemIndex` and shipping it by `method`. */
export interface Choice extends ParcelMember {
  readonly itemIndex: number;
  readonly offer: Offer;
  readonly method: DeliveryMethod;
  readonly goods: Grosze;
  readonly smart: boolean;
}

export function virtualSellerKey(c: Pick<Choice, "offer" | "smart">): string {
  return `${c.offer.sellerId}|${c.smart ? "smart" : "regular"}`;
}

export function shipmentKey(c: Pick<Choice, "offer" | "smart" | "method">): string {
  return `${virtualSellerKey(c)}|${c.method}`;
}

/**
 * Delivery of one paid parcel. A seller's own rule is not known (Allegro does
 * not show it), so "unknown" prices the parcel as Allegro's cart did: the
 * dearest first unit plus the next-unit cost of everything else — two offers
 * at 10.49 zł each cost 10.49 zł together. When the items' cheapest carriers
 * differ (different price lists) or the parcel holds more units than some
 * item's carrier fits, how Allegro charges is unknown, and the sum is taken.
 */
export function parcelDelivery(rule: CombineRule, members: readonly ParcelMember[]): Grosze {
  const prices = members.map((m) => m.deliveryPrice);
  switch (rule) {
    case "max":
      return Math.max(...prices);
    case "min":
      return Math.min(...prices);
    case "sum":
      return total(prices);
    case "unknown":
      if (pricedAsSum(members)) return total(prices);
      return total(members.map((m) => m.deliveryAddOn)) + Math.max(...members.map((m) => m.deliveryPrice - m.deliveryAddOn));
  }
}

/** For rule "unknown": the parcel mixes carriers or overflows one of them, so it is priced as the sum. */
export function pricedAsSum(members: readonly ParcelMember[]): boolean {
  const carriers = new Set(members.flatMap((m) => (m.carrier === null ? [] : [m.carrier])));
  if (carriers.size > 1) return true;
  const units = total(members.map((m) => m.units));
  return members.some((m) => m.packageSize !== null && units > m.packageSize);
}

function total(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

export function sellerOf(problem: Problem, sellerId: string): Seller {
  const seller = problem.sellers.get(sellerId);
  if (!seller) throw new Error(`Seller ${sellerId} is missing from the problem`);
  return seller;
}

export function combineRuleOf(problem: Problem, sellerId: string): CombineRule {
  return sellerOf(problem, sellerId).deliveryCombineRule;
}

/** All (offer, method) pairs for each item, validated. Throws if an item has none. */
export function buildChoices(problem: Problem): Choice[][] {
  const { settings } = problem;
  return problem.items.map((item, itemIndex) => {
    if (!Number.isInteger(item.qty) || item.qty < 1) {
      throw new RangeError(`Item ${itemIndex}: qty must be a positive integer, got ${item.qty}`);
    }
    const choices: Choice[] = [];
    for (const offer of item.candidates) {
      if (offer.stock < item.qty) continue;
      assertGrosze(offer.price, `Offer ${offer.offerId} price`);
      const { freeDeliveryFrom } = sellerOf(problem, offer.sellerId);
      if (freeDeliveryFrom !== null) assertGrosze(freeDeliveryFrom, `Seller ${offer.sellerId} free delivery threshold`);
      for (const option of offer.deliveryOptions) {
        if (!settings.methods.includes(option.method)) continue;
        assertGrosze(option.price, `Offer ${offer.offerId} ${option.method} delivery`);
        assertGrosze(option.addOn, `Offer ${offer.offerId} ${option.method} delivery add-on`);
        if (option.addOn > option.price) {
          throw new RangeError(`Offer ${offer.offerId} ${option.method}: add-on ${option.addOn} exceeds the price ${option.price}`);
        }
        if (option.packageSize !== null && !(Number.isSafeInteger(option.packageSize) && option.packageSize >= item.qty)) {
          throw new RangeError(`Offer ${offer.offerId} ${option.method}: package size ${option.packageSize} cannot hold ${item.qty}`);
        }
        choices.push({
          itemIndex,
          offer,
          method: option.method,
          goods: offer.price * item.qty,
          deliveryPrice: option.price,
          deliveryAddOn: option.addOn,
          carrier: option.carrier,
          packageSize: option.packageSize,
          units: item.qty,
          smart: settings.hasSmart && offer.isSmart && option.isSmartEligible,
        });
      }
    }
    if (choices.length === 0) {
      throw new NoCandidatesError(itemIndex);
    }
    return choices;
  });
}

export class NoCandidatesError extends Error {
  constructor(readonly itemIndex: number) {
    super(`Item ${itemIndex} has no offer deliverable by the allowed methods`);
    this.name = "NoCandidatesError";
  }
}

export class InfeasibleError extends Error {
  constructor() {
    super("No plan satisfies the constraints");
    this.name = "InfeasibleError";
  }
}
