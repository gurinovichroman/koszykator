import type { Plan, Shipment } from "../domain/types.js";
import {
  combineRuleOf,
  parcelDelivery,
  sellerOf,
  shipmentKey,
  virtualSellerKey,
  type Choice,
  type Problem,
} from "./problem.js";

/**
 * Reference pricing of a full or partial set of picks. Every solver's result is
 * re-priced here, so this function is the single definition of "total".
 * Returns null when one virtual seller would ship by two methods: a seller's
 * parcel has exactly one delivery method.
 */
export function evaluate(problem: Problem, picks: readonly Choice[]): Plan | null {
  const methodByVirtualSeller = new Map<string, string>();
  const groups = new Map<string, Choice[]>();
  for (const pick of picks) {
    const vs = virtualSellerKey(pick);
    const method = methodByVirtualSeller.get(vs);
    if (method !== undefined && method !== pick.method) return null;
    methodByVirtualSeller.set(vs, pick.method);
    const key = shipmentKey(pick);
    const group = groups.get(key);
    if (group) group.push(pick);
    else groups.set(key, [pick]);
  }

  const goodsBySeller = new Map<string, number>();
  for (const pick of picks) goodsBySeller.set(pick.offer.sellerId, (goodsBySeller.get(pick.offer.sellerId) ?? 0) + pick.goods);

  const shipments: Shipment[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    const goods = group.reduce((sum, c) => sum + c.goods, 0);
    const threshold = problem.settings.smartThreshold[first.method];
    const smartReached = first.smart && goods >= threshold;
    const freeFrom = sellerOf(problem, first.offer.sellerId).freeDeliveryFrom;
    const sellerFreeReached = freeFrom !== null && goodsBySeller.get(first.offer.sellerId)! >= freeFrom;
    const delivery = smartReached || sellerFreeReached ? 0 : parcelDelivery(combineRuleOf(problem, first.offer.sellerId), group);
    shipments.push({
      sellerId: first.offer.sellerId,
      smart: first.smart,
      method: first.method,
      itemIndices: group.map((c) => c.itemIndex),
      goods,
      delivery,
      smartReached,
      sellerFreeReached,
      missingToSmart: first.smart && !smartReached ? threshold - goods : 0,
    });
  }

  const goods = shipments.reduce((s, x) => s + x.goods, 0);
  const delivery = shipments.reduce((s, x) => s + x.delivery, 0);
  return {
    assignments: picks.map((c) => ({
      itemIndex: c.itemIndex,
      offerId: c.offer.offerId,
      method: c.method,
    })),
    shipments,
    goods,
    delivery,
    total: goods + delivery,
  };
}
