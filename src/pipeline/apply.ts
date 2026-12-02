// F10 without changing the cart for the user: whether Allegro lets an
// extension change the cart by requests is an open question in the PRD, so a
// plan is applied by hand, step by step, and checked against a fresh cart read.

import { APPLIED_TOTAL_TOLERANCE } from "../constants.js";
import type { CurrentCart, Grosze, Plan } from "../domain/types.js";

export type ApplyStep =
  | { readonly kind: "add"; readonly offerId: string; readonly sellerId: string; readonly name: string; readonly qty: number }
  | { readonly kind: "setQty"; readonly offerId: string; readonly sellerId: string; readonly name: string; readonly qty: number }
  | { readonly kind: "remove"; readonly offerId: string; readonly sellerId: string; readonly name: string };

/** Offer id → units, as the cart should hold them once the plan is applied. */
export function plannedCart(cart: CurrentCart, plan: Plan): Map<string, number> {
  const target = new Map<string, number>();
  for (const a of plan.assignments) {
    const line = cart.lines[a.itemIndex];
    if (!line) throw new RangeError(`Plan assigns cart line ${a.itemIndex}, the cart has ${cart.lines.length}`);
    target.set(a.offerId, (target.get(a.offerId) ?? 0) + line.qty);
  }
  return target;
}

/**
 * What to change in the Allegro cart to get the plan. Additions come first:
 * if a new offer turns out to be gone, the old one is still in the cart.
 */
export function applySteps(cart: CurrentCart, plan: Plan): ApplyStep[] {
  const target = plannedCart(cart, plan);
  const current = cartQuantities(cart);
  const sellerOf = new Map<number, string>();
  for (const s of plan.shipments) for (const i of s.itemIndices) sellerOf.set(i, s.sellerId);

  const adds: ApplyStep[] = [];
  const changes: ApplyStep[] = [];
  const seen = new Set<string>();
  for (const a of plan.assignments) {
    if (seen.has(a.offerId)) continue;
    seen.add(a.offerId);
    const qty = target.get(a.offerId)!;
    const sellerId = sellerOf.get(a.itemIndex);
    if (sellerId === undefined) throw new RangeError(`Plan ships no parcel with cart line ${a.itemIndex}`);
    const step = { offerId: a.offerId, sellerId, name: cart.lines[a.itemIndex]!.name, qty };
    const has = current.get(a.offerId);
    if (has === undefined) adds.push({ kind: "add", ...step });
    else if (has !== qty) changes.push({ kind: "setQty", ...step });
  }
  const removes: ApplyStep[] = [];
  for (const line of cart.lines) {
    if (target.has(line.offerId) || removes.some((r) => r.offerId === line.offerId)) continue;
    removes.push({ kind: "remove", offerId: line.offerId, sellerId: line.sellerId, name: line.name });
  }
  return [...adds, ...changes, ...removes];
}

export interface CartCheck {
  /** Per step of `applySteps`, in the same order: whether the fresh cart shows it done. */
  readonly done: readonly boolean[];
  /** Offers in the cart that neither the plan nor the original cart has. */
  readonly extraOffers: readonly string[];
  /** The cart holds exactly the plan's offers and units. */
  readonly matches: boolean;
  /** Allegro's own total for the fresh cart, the price the user will really pay. */
  readonly allegroTotal: Grosze;
  /** Matching offers, and Allegro's total is within the tolerance of the plan's. */
  readonly totalAgrees: boolean;
}

/** Compares a fresh read of the Allegro cart with the plan being applied. */
export function checkAppliedCart(original: CurrentCart, plan: Plan, steps: readonly ApplyStep[], fresh: CurrentCart): CartCheck {
  const target = plannedCart(original, plan);
  const now = cartQuantities(fresh);
  const done = steps.map((s) => (s.kind === "remove" ? !now.has(s.offerId) : now.get(s.offerId) === s.qty));
  const before = new Set(original.lines.map((l) => l.offerId));
  const extraOffers = [...now.keys()].filter((id) => !target.has(id) && !before.has(id));
  const matches = now.size === target.size && [...target].every(([id, qty]) => now.get(id) === qty);
  return {
    done,
    extraOffers,
    matches,
    allegroTotal: fresh.total,
    totalAgrees: matches && Math.abs(fresh.total - plan.total) <= APPLIED_TOTAL_TOLERANCE,
  };
}

function cartQuantities(cart: CurrentCart): Map<string, number> {
  const q = new Map<string, number>();
  for (const line of cart.lines) q.set(line.offerId, (q.get(line.offerId) ?? 0) + line.qty);
  return q;
}
