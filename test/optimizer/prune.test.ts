import highsLoader from "highs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Offer } from "../../src/domain/types.js";
import { solveBruteForce } from "../../src/optimizer/bruteforce.js";
import { findCheapest, InfeasibleError, type Solver } from "../../src/optimizer/index.js";
import type { Problem } from "../../src/optimizer/problem.js";
import { pruneDominatedMethods } from "../../src/optimizer/prune.js";
import { mulberry32, offer, problem, randomProblem, seller } from "./fixtures.js";

let highs: Solver;
beforeAll(async () => {
  highs = await highsLoader();
});

const methodsOf = (o: Offer) => o.deliveryOptions.map((d) => `${d.method}:${d.price}${d.isSmartEligible ? "s" : ""}`);

describe("pruneDominatedMethods", () => {
  const both = { methods: ["pickup", "courier"] as const };

  it("drops courier for a seller priced alike on both methods, as listing estimates are", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 1000, { smart: true, delivery: { pickup: 1049, courier: 1049 } })] },
        { qty: 1, candidates: [offer("a", 2000, { smart: true, delivery: { pickup: 1049, courier: 1049 } })] },
      ],
      [seller("a", "unknown")],
      both,
    );
    for (const item of pruneDominatedMethods(p).items) expect(methodsOf(item.candidates[0]!)).toEqual(["pickup:1049s"]);
  });

  it("keeps courier when one offer of the seller ships cheaper by courier", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 1000, { smart: true, delivery: { pickup: 1049, courier: 1049 } })] },
        { qty: 1, candidates: [offer("a", 2000, { smart: true, delivery: { pickup: 1049, courier: 799 } })] },
      ],
      [seller("a", "unknown")],
      both,
    );
    expect(pruneDominatedMethods(p)).toBe(p);
  });

  it("drops pickup instead when Smart is reached sooner by courier", () => {
    const p = problem(
      [{ qty: 1, candidates: [offer("a", 1000, { smart: true, delivery: { pickup: 1049, courier: 1049 } })] }],
      [seller("a")],
      { ...both, smartThreshold: { pickup: 6500, courier: 4500 } },
    );
    expect(methodsOf(pruneDominatedMethods(p).items[0]!.candidates[0]!)).toEqual(["courier:1049s"]);
  });

  it("never changes the cheapest total", () => {
    let pruned = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const p = estimateLike(randomProblem(seed, { items: [1, 4], sellers: [1, 4], offersPerItem: [1, 4] }), seed);
      if (pruneDominatedMethods(p) !== p) pruned++;
      let brute: number | "infeasible";
      try {
        brute = solveBruteForce(p).total;
      } catch (e) {
        if (!(e instanceof InfeasibleError)) throw e;
        brute = "infeasible";
      }
      let found: number | "infeasible";
      try {
        found = findCheapest(p, highs, 10).plan.total;
      } catch (e) {
        if (!(e instanceof InfeasibleError)) throw e;
        found = "infeasible";
      }
      expect(found, `seed ${seed}`).toBe(brute);
    }
    expect(pruned).toBeGreaterThan(50);
  }, 60_000);
});

/** Gives about half the sellers listing-style offers: one price, one Smart flag, on every method. */
function estimateLike(p: Problem, seed: number): Problem {
  const rnd = mulberry32(seed * 7919);
  const alike = new Set([...p.sellers.keys()].filter(() => rnd() < 0.5));
  return {
    ...p,
    settings: { ...p.settings, methods: ["pickup", "courier"] },
    items: p.items.map((item) => ({
      ...item,
      candidates: item.candidates.map((o) => {
        if (!alike.has(o.sellerId)) return o;
        const first = o.deliveryOptions[0]!;
        return { ...o, deliveryOptions: (["pickup", "courier"] as const).map((method) => ({ ...first, method })) };
      }),
    })),
  };
}
