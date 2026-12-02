import { describe, expect, it } from "vitest";
import type { CartLine, CurrentCart, Plan } from "../../src/domain/types.js";
import { applySteps, checkAppliedCart } from "../../src/pipeline/apply.js";

function line(offerId: string, sellerId: string, name: string, qty = 1, unitPrice = 1000): CartLine {
  return { offerId, offerUrl: `https://allegro.pl/oferta/${offerId}`, name, qty, unitPrice, sellerId, sellerLogin: `s${sellerId}`, isSmart: true };
}

function cartOf(lines: CartLine[], total: number): CurrentCart {
  const goods = lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
  return { hasSmart: true, lines, parcels: [], goods, delivery: total - goods, total };
}

/** One parcel per seller; `picks[i]` is [offerId, sellerId] for cart line i. */
function planOf(picks: [string, string][], total: number): Plan {
  const bySeller = new Map<string, number[]>();
  picks.forEach(([, s], i) => bySeller.set(s, [...(bySeller.get(s) ?? []), i]));
  return {
    assignments: picks.map(([offerId], itemIndex) => ({ itemIndex, offerId, method: "pickup" as const })),
    shipments: [...bySeller].map(([sellerId, itemIndices]) => ({
      sellerId,
      smart: true,
      method: "pickup" as const,
      itemIndices,
      goods: 0,
      delivery: 0,
      smartReached: false,
      sellerFreeReached: false,
      missingToSmart: 0,
    })),
    goods: total,
    delivery: 0,
    total,
  };
}

const original = cartOf([line("A1", "1", "Pasta A", 2), line("B2", "2", "Pasta B"), line("C3", "3", "Pasta C")], 6000);

describe("applySteps", () => {
  it("adds new offers with the line's units first, then removes replaced ones", () => {
    const steps = applySteps(original, planOf([["A1", "1"], ["B1", "1"], ["C1", "1"]], 4000));
    expect(steps).toEqual([
      { kind: "add", offerId: "B1", sellerId: "1", name: "Pasta B", qty: 1 },
      { kind: "add", offerId: "C1", sellerId: "1", name: "Pasta C", qty: 1 },
      { kind: "remove", offerId: "B2", sellerId: "2", name: "Pasta B" },
      { kind: "remove", offerId: "C3", sellerId: "3", name: "Pasta C" },
    ]);
  });

  it("asks for nothing when the plan is the current cart", () => {
    expect(applySteps(original, planOf([["A1", "1"], ["B2", "2"], ["C3", "3"]], 6000))).toEqual([]);
  });

  it("keeps all units when two lines move to one offer", () => {
    const cart = cartOf([line("X1", "1", "Pasta", 2), line("X2", "2", "Pasta", 3)], 6000);
    expect(applySteps(cart, planOf([["X1", "1"], ["X1", "1"]], 5000))).toEqual([
      { kind: "setQty", offerId: "X1", sellerId: "1", name: "Pasta", qty: 5 },
      { kind: "remove", offerId: "X2", sellerId: "2", name: "Pasta" },
    ]);
  });
});

describe("checkAppliedCart", () => {
  const plan = planOf([["A1", "1"], ["B1", "1"], ["C1", "1"]], 4000);
  const steps = applySteps(original, plan);

  it("marks the steps the fresh cart shows done", () => {
    const fresh = cartOf([line("A1", "1", "Pasta A", 2), line("B1", "1", "Pasta B"), line("B2", "2", "Pasta B"), line("C3", "3", "Pasta C")], 7000);
    const check = checkAppliedCart(original, plan, steps, fresh);
    expect(check.done).toEqual([true, false, false, false]);
    expect(check.matches).toBe(false);
    expect(check.totalAgrees).toBe(false);
    expect(check.extraOffers).toEqual([]);
  });

  it("agrees when the cart holds the plan and Allegro's total is within 1 zł", () => {
    const fresh = cartOf([line("A1", "1", "Pasta A", 2), line("B1", "1", "Pasta B"), line("C1", "1", "Pasta C")], 4100);
    const check = checkAppliedCart(original, plan, steps, fresh);
    expect(check.done).toEqual([true, true, true, true]);
    expect(check).toMatchObject({ matches: true, totalAgrees: true, allegroTotal: 4100 });
  });

  it("reports Allegro's total when it differs from the plan's", () => {
    const fresh = cartOf([line("A1", "1", "Pasta A", 2), line("B1", "1", "Pasta B"), line("C1", "1", "Pasta C")], 4101);
    expect(checkAppliedCart(original, plan, steps, fresh)).toMatchObject({ matches: true, totalAgrees: false, allegroTotal: 4101 });
  });

  it("does not match when units are lost or something else is in the cart", () => {
    const lostUnit = cartOf([line("A1", "1", "Pasta A", 1), line("B1", "1", "Pasta B"), line("C1", "1", "Pasta C")], 3000);
    expect(checkAppliedCart(original, plan, steps, lostUnit).matches).toBe(false);
    const extra = cartOf([line("A1", "1", "Pasta A", 2), line("B1", "1", "Pasta B"), line("C1", "1", "Pasta C"), line("Z9", "9", "Inne")], 5000);
    expect(checkAppliedCart(original, plan, steps, extra)).toMatchObject({ matches: false, extraOffers: ["Z9"] });
  });
});
