import type { Grosze, Plan } from "../domain/types.js";
import { solveHeuristic } from "./heuristic.js";
import { solveMilp, type Objective, type Solver } from "./milp.js";
import type { Problem } from "./problem.js";
import { pruneDominatedMethods } from "./prune.js";

export type { OptimizerItem, OptimizerSettings, Problem } from "./problem.js";
export { InfeasibleError, NoCandidatesError } from "./problem.js";
export type { Solver } from "./milp.js";

export interface CheapestResult {
  readonly plan: Plan;
  /** False when the solver ran out of time and the plan may not be optimal. */
  readonly provenOptimal: boolean;
}

export type VariantKind = "cheapest" | "fewestParcels" | "balanced";

export interface PlanVariant extends CheapestResult {
  readonly kind: VariantKind;
}

/** F8 knobs; defaults are in constants (PRD F8). */
export interface VariantSettings {
  /** The fewest-parcels plan may cost at most this much more than the cheapest plan. */
  readonly fewerParcelsMaxExtra: Grosze;
  /** The balanced plan minimizes total + this × parcels. */
  readonly parcelPenalty: Grosze;
}

export function findCheapest(problem: Problem, solver: Solver, timeLimitS: number): CheapestResult {
  return cheapestOf(pruneDominatedMethods(problem), solver, timeLimitS);
}

/**
 * F8: up to three plans — cheapest, fewest parcels within a surcharge, and a
 * balance of total and parcels — without repeats, cheapest first.
 */
export function findPlans(problem: Problem, solver: Solver, timeLimitS: number, settings: VariantSettings): PlanVariant[] {
  const pruned = pruneDominatedMethods(problem);
  const cheapest = cheapestOf(pruned, solver, timeLimitS);
  const variants: PlanVariant[] = [{ kind: "cheapest", ...cheapest }];
  const others: [VariantKind, Objective][] = [
    // Parcels first: totals within the cap differ by at most the surcharge, less than one parcel's weight.
    [
      "fewestParcels",
      {
        costWeight: 1,
        parcelWeight: settings.fewerParcelsMaxExtra + 1,
        maxCost: cheapest.plan.total + settings.fewerParcelsMaxExtra,
      },
    ],
    ["balanced", { costWeight: 1, parcelWeight: settings.parcelPenalty, maxCost: null }],
  ];
  for (const [kind, objective] of others) {
    const outcome = solveMilp(pruned, solver, timeLimitS, "auto", objective);
    if (!outcome.plan) continue;
    if (variants.some((v) => sameAssignments(v.plan, outcome.plan!))) continue;
    variants.push({ kind, plan: outcome.plan, provenOptimal: outcome.status === "optimal" && cheapest.provenOptimal });
  }
  return variants;
}

function cheapestOf(pruned: Problem, solver: Solver, timeLimitS: number): CheapestResult {
  const outcome = solveMilp(pruned, solver, timeLimitS);
  if (outcome.status === "optimal") return { plan: outcome.plan, provenOptimal: true };
  const heuristic = solveHeuristic(pruned);
  const plan = outcome.plan && outcome.plan.total <= heuristic.total ? outcome.plan : heuristic;
  return { plan, provenOptimal: false };
}

function sameAssignments(a: Plan, b: Plan): boolean {
  return JSON.stringify(a.assignments) === JSON.stringify(b.assignments);
}
