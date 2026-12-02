import highsLoader from "highs";
import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { SOLVER_TIME_LIMIT_S } from "../../src/constants.js";
import { solveBruteForce } from "../../src/optimizer/bruteforce.js";
import { solveHeuristic } from "../../src/optimizer/heuristic.js";
import { findCheapest, InfeasibleError, NoCandidatesError, type Solver } from "../../src/optimizer/index.js";
import { CHEAPEST, solveMilp, type Formulation } from "../../src/optimizer/milp.js";
import { buildPatternMilp } from "../../src/optimizer/patterns.js";
import type { Seller } from "../../src/domain/types.js";
import { offer, problem, randomProblem, seller } from "./fixtures.js";

let highs: Solver;
beforeAll(async () => {
  highs = await highsLoader();
});

function milpTotal(p: Parameters<typeof solveMilp>[0], formulation: Formulation = "auto"): number | "infeasible" {
  try {
    const outcome = solveMilp(p, highs, 10, formulation);
    if (outcome.status !== "optimal") throw new Error("unexpected timeout");
    return outcome.plan.total;
  } catch (e) {
    if (e instanceof InfeasibleError) return "infeasible";
    throw e;
  }
}

function bruteTotal(p: Parameters<typeof solveBruteForce>[0]): number | "infeasible" {
  try {
    return solveBruteForce(p).total;
  } catch (e) {
    if (e instanceof InfeasibleError) return "infeasible";
    throw e;
  }
}

describe("MILP", () => {
  it("consolidates at one Smart seller even when it is not cheapest per item", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("cheap1", 2000, { smart: true, delivery: { pickup: 999 } }), offer("all", 2300, { smart: true, delivery: { pickup: 999 } })] },
        { qty: 1, candidates: [offer("cheap2", 2000, { smart: true, delivery: { pickup: 999 } }), offer("all", 2300, { smart: true, delivery: { pickup: 999 } })] },
      ],
      [seller("cheap1"), seller("cheap2"), seller("all")],
    );
    const outcome = solveMilp(p, highs, SOLVER_TIME_LIMIT_S);
    expect(outcome.status).toBe("optimal");
    if (outcome.status !== "optimal") return;
    expect(outcome.plan.total).toBe(4600);
    expect(outcome.plan.shipments).toHaveLength(1);
    expect(outcome.plan.shipments[0]!.sellerId).toBe("all");
  });

  it("gives up on patterns when they would exceed the limit", () => {
    const p = randomProblem(7, { items: [4, 4], sellers: [3, 3], offersPerItem: [3, 3] });
    expect(buildPatternMilp(p, 1, CHEAPEST)).toBeNull();
    expect(buildPatternMilp(p, Infinity, CHEAPEST)).not.toBeNull();
  });

  it.each(["patterns", "compact"] as const)("matches brute force on random small instances (%s model)", (formulation) => {
    const shape = { items: [1, 4], sellers: [1, 4], offersPerItem: [1, 4] } satisfies Parameters<typeof randomProblem>[1];
    let infeasible = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const p = randomProblem(seed, shape);
      const brute = bruteTotal(p);
      if (brute === "infeasible") infeasible++;
      expect(milpTotal(p, formulation), `seed ${seed}`).toBe(brute);
    }
    expect(infeasible).toBeLessThan(400);
  }, 60_000);

  it("throws when an item has no deliverable offer", () => {
    const p = problem([{ qty: 1, candidates: [offer("a", 1000, { delivery: { courier: 500 } })] }], [seller("a")]);
    expect(() => solveMilp(p, highs, SOLVER_TIME_LIMIT_S)).toThrow(NoCandidatesError);
  });

  // The snapshot of a real cart stays out of the public repository.
  const liveCart = new URL("../fixtures/optimizer/live-9-items.json", import.meta.url);
  it.skipIf(!existsSync(liveCart))("solves a live cart (9 products, 177 sellers, 346 offers) within the solver time limit", () => {
    const raw = JSON.parse(readFileSync(liveCart, "utf8"));
    const p = { ...raw, sellers: new Map(raw.sellers.map((s: Seller) => [s.sellerId, s])) };
    const started = performance.now();
    const result = findCheapest(p, highs, SOLVER_TIME_LIMIT_S);
    const elapsedMs = performance.now() - started;
    expect(result.provenOptimal).toBe(true);
    // The fixture keeps no carriers, so each seller's offers count as one price list: one delivery per parcel.
    expect(result.plan.total).toBe(16514);
    expect(elapsedMs).toBeLessThan(SOLVER_TIME_LIMIT_S * 1000);
  });

  it("solves a dense synthetic cart (15 products × 30 offers, 60 sellers) to optimality", () => {
    // Far denser in shared sellers than live carts, so it runs on the compact model; only correctness is checked here.
    const p = randomProblem(42, { items: [15, 15], sellers: [60, 60], offersPerItem: [30, 30] });
    expect(findCheapest(p, highs, 30).provenOptimal).toBe(true);
  }, 60_000);
});

describe("heuristic", () => {
  it("is never cheaper than the MILP optimum", () => {
    const shape = { items: [2, 6], sellers: [2, 6], offersPerItem: [2, 6] } satisfies Parameters<typeof randomProblem>[1];
    let matched = 0;
    let feasible = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const p = randomProblem(seed, shape);
      const milp = milpTotal(p);
      if (milp === "infeasible") continue;
      let heuristic: number;
      try {
        heuristic = solveHeuristic(p).total;
      } catch (e) {
        if (e instanceof InfeasibleError) continue;
        throw e;
      }
      feasible++;
      expect(heuristic, `seed ${seed}`).toBeGreaterThanOrEqual(milp);
      if (heuristic === milp) matched++;
    }
    expect(feasible).toBeGreaterThan(100);
    expect(matched / feasible).toBeGreaterThan(0.8);
  });
});
