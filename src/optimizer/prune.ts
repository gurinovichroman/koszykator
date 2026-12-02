import { DELIVERY_METHODS, type DeliveryMethod, type DeliveryOption, type Offer } from "../domain/types.js";
import type { Problem } from "./problem.js";

/**
 * Drops a seller's delivery method when another method is never worse for it:
 * every offer of the seller that ships by `drop` also ships by `keep` no
 * dearer (alone, as an add-on, and as a first unit), with the same Smart
 * eligibility and a package no smaller, and Smart is reached no later by
 * `keep`. The seller's `keep` options also name at most one carrier, so a
 * `keep` parcel is priced as the sum only when the `drop` parcel is too. Any
 * plan shipping the seller by `drop` then costs no less than the same plan
 * shipped by `keep` (every combine rule is monotone in these prices), so the
 * optimum is unchanged. Listing estimates price every method alike, so this
 * roughly halves the model on live carts.
 */
export function pruneDominatedMethods(problem: Problem): Problem {
  const { settings } = problem;
  const offersBySeller = new Map<string, Offer[]>();
  for (const item of problem.items) {
    for (const offer of item.candidates) {
      const list = offersBySeller.get(offer.sellerId);
      if (list) list.push(offer);
      else offersBySeller.set(offer.sellerId, [offer]);
    }
  }

  const dropped = new Map<string, Set<DeliveryMethod>>();
  for (const [sellerId, offers] of offersBySeller) {
    for (const keep of settings.methods) {
      for (const drop of DELIVERY_METHODS) {
        if (keep === drop || dropped.get(sellerId)?.has(keep)) continue;
        if (settings.hasSmart && settings.smartThreshold[keep] > settings.smartThreshold[drop]) continue;
        if (!offers.some((o) => hasMethod(o, drop))) continue;
        const keepCarriers = new Set(offers.flatMap((o) => o.deliveryOptions.filter((d) => d.method === keep && d.carrier !== null).map((d) => d.carrier)));
        if (keepCarriers.size > 1) continue;
        if (offers.every((o) => dominated(o, keep, drop))) {
          const set = dropped.get(sellerId) ?? new Set();
          set.add(drop);
          dropped.set(sellerId, set);
        }
      }
    }
  }
  if (dropped.size === 0) return problem;

  return {
    ...problem,
    items: problem.items.map((item) => ({
      ...item,
      candidates: item.candidates.map((offer) => {
        const drop = dropped.get(offer.sellerId);
        if (!drop) return offer;
        return { ...offer, deliveryOptions: offer.deliveryOptions.filter((o) => !drop.has(o.method)) };
      }),
    })),
  };
}

function hasMethod(offer: Offer, method: DeliveryMethod): boolean {
  return offer.deliveryOptions.some((o) => o.method === method);
}

/** Every `drop` option of the offer has a `keep` option no worse with the same Smart eligibility. */
function dominated(offer: Offer, keep: DeliveryMethod, drop: DeliveryMethod): boolean {
  const keeps = offer.deliveryOptions.filter((o) => o.method === keep);
  return offer.deliveryOptions.filter((o) => o.method === drop).every((d) => keeps.some((k) => noWorse(k, d)));
}

function noWorse(k: DeliveryOption, d: DeliveryOption): boolean {
  return (
    k.isSmartEligible === d.isSmartEligible &&
    k.price <= d.price &&
    k.addOn <= d.addOn &&
    k.price - k.addOn <= d.price - d.addOn &&
    (k.packageSize === null || (d.packageSize !== null && k.packageSize >= d.packageSize))
  );
}
