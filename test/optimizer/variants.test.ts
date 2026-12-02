import highsLoader from "highs";
import { beforeAll, describe, expect, it } from "vitest";
import { allPlans } from "../../src/optimizer/bruteforce.js";
import { findPlans, InfeasibleError, type Solver } from "../../src/optimizer/index.js";
import { score, solveMilp, type Objective } from "../../src/optimizer/milp.js";
import { offer, problem, randomProblem, seller } from "./fixtures.js";

let highs: Solver;
beforeAll(async () => {
  highs = await highsLoader();
});

const parcels = (p: { shipments: readonly unknown[] }) => p.shipments.length;

describe("findPlans", () => {
  // Seller "a" has everything but dearer; c and d are cheap single-item sellers.
  // a,c,d: 45 zł in 3 parcels · a,c,a: 46 zł in 2 · a,a,d: 47 zł in 2 · a,a,a: 48 zł in 1.
  const shop = problem(
    [
      { qty: 1, candidates: [offer("a", 1000, { delivery: { pickup: 500 } })] },
      { qty: 1, candidates: [offer("c", 1000, { delivery: { pickup: 500 } }), offer("a", 1700, { delivery: { pickup: 500 } })] },
      { qty: 1, candidates: [offer("d", 1000, { delivery: { pickup: 500 } }), offer("a", 1600, { delivery: { pickup: 500 } })] },
    ],
    [seller("a", "max"), seller("c"), seller("d")],
    { hasSmart: false },
  );

  it("gives the cheapest plan, the fewest parcels within the surcharge, and the balance", () => {
    const variants = findPlans(shop, highs, 10, { fewerParcelsMaxExtra: 1000, parcelPenalty: 150 });
    expect(variants.map((v) => [v.kind, v.plan.total, parcels(v.plan)])).toEqual([
      ["cheapest", 4500, 3],
      ["fewestParcels", 4800, 1],
      ["balanced", 4600, 2],
    ]);
  });

  it("keeps fewest parcels within the surcharge, cheapest among them, and drops repeats", () => {
    const variants = findPlans(shop, highs, 10, { fewerParcelsMaxExtra: 200, parcelPenalty: 150 });
    // a,c,a (46 zł) beats a,a,d (47 zł) at 2 parcels; the balance is the same plan.
    expect(variants.map((v) => [v.kind, v.plan.total, parcels(v.plan)])).toEqual([
      ["cheapest", 4500, 3],
      ["fewestParcels", 4600, 2],
    ]);
  });

  it("offers an equally cheap plan with fewer parcels even without a surcharge", () => {
    const tie = problem(
      [
        { qty: 1, candidates: [offer("x", 1000, { delivery: { pickup: 500 } }), offer("y", 1000, { delivery: { pickup: 500 } })] },
        { qty: 1, candidates: [offer("y", 1000, { delivery: { pickup: 500 } })] },
      ],
      [seller("x", "sum"), seller("y", "sum")],
      { hasSmart: false },
    );
    const variants = findPlans(tie, highs, 10, { fewerParcelsMaxExtra: 0, parcelPenalty: 0 });
    expect(variants.some((v) => v.plan.total === 3000 && parcels(v.plan) === 1)).toBe(true);
  });

  it("matches exhaustive search on random small instances", () => {
    const settings = { fewerParcelsMaxExtra: 1000, parcelPenalty: 300 };
    let checked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const p = randomProblem(seed, { items: [1, 4], sellers: [1, 4], offersPerItem: [1, 4] });
      const plans = allPlans(p);
      if (plans.length === 0) {
        expect(() => findPlans(p, highs, 10, settings)).toThrow(InfeasibleError);
        continue;
      }
      checked++;
      const variants = findPlans(p, highs, 10, settings);
      const cheapest = Math.min(...plans.map((x) => x.total));
      const fewest = Math.min(...plans.filter((x) => x.total <= cheapest + 1000).map(parcels));
      const balance = Math.min(...plans.map((x) => x.total + 300 * parcels(x)));
      const byKind = new Map(variants.map((v) => [v.kind, v.plan]));
      expect(variants[0]!.plan.total, `seed ${seed}`).toBe(cheapest);
      // A variant missing from the list repeats an earlier one, which then must also be optimal for it.
      const fewestPlan = byKind.get("fewestParcels") ?? variants.find((v) => parcels(v.plan) === fewest && v.plan.total <= cheapest + 1000)?.plan;
      expect(fewestPlan && parcels(fewestPlan), `seed ${seed}`).toBe(fewest);
      expect(fewestPlan!.total, `seed ${seed}`).toBe(Math.min(...plans.filter((x) => x.total <= cheapest + 1000 && parcels(x) === fewest).map((x) => x.total)));
      const balancedPlan = byKind.get("balanced") ?? variants.find((v) => v.plan.total + 300 * parcels(v.plan) === balance)?.plan;
      expect(balancedPlan && balancedPlan.total + 300 * parcels(balancedPlan), `seed ${seed}`).toBe(balance);
    }
    expect(checked).toBeGreaterThan(100);
  }, 60_000);

  it("prices variant objectives alike in the patterns and compact models", () => {
    const objectives: Objective[] = [
      { costWeight: 1, parcelWeight: 1001, maxCost: null },
      { costWeight: 1, parcelWeight: 300, maxCost: null },
    ];
    for (let seed = 1; seed <= 60; seed++) {
      const p = randomProblem(seed, { items: [1, 3], sellers: [1, 3], offersPerItem: [1, 3] });
      if (allPlans(p).length === 0) continue;
      for (const objective of objectives) {
        const a = solveMilp(p, highs, 10, "patterns", objective).plan!;
        const b = solveMilp(p, highs, 10, "compact", objective).plan!;
        expect(score(objective, b), `seed ${seed}`).toBe(score(objective, a));
      }
    }
  }, 60_000);
});
