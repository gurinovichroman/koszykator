import type { DeliveryMethod, Plan } from "../domain/types.js";
import { evaluate } from "./evaluate.js";
import { buildChoices, InfeasibleError, type Choice, type Problem } from "./problem.js";

/**
 * Fallback when the MILP solver hits its time limit (PRD: greedy seller
 * consolidation + local search). Never better than the MILP optimum; may be
 * worse.
 */
export function solveHeuristic(problem: Problem): Plan {
  const choices = buildChoices(problem);
  const picks = greedyStart(problem, choices);
  let best = evaluate(problem, picks)!;

  let improved = true;
  while (improved) {
    improved = false;
    for (const candidate of [...consolidationMoves(choices, picks), ...singleMoves(choices, picks)]) {
      const plan = evaluate(problem, candidate);
      if (plan && plan.total < best.total) {
        best = plan;
        picks.splice(0, picks.length, ...candidate);
        improved = true;
        break;
      }
    }
  }
  return best;
}

function greedyStart(problem: Problem, choices: readonly Choice[][]): Choice[] {
  const picks: Choice[] = [];
  for (const itemChoices of choices) {
    let bestChoice: Choice | null = null;
    let bestTotal = Infinity;
    for (const c of itemChoices) {
      const plan = evaluate(problem, [...picks, c]);
      if (plan && plan.total < bestTotal) {
        bestTotal = plan.total;
        bestChoice = c;
      }
    }
    if (!bestChoice) throw new InfeasibleError();
    picks.push(bestChoice);
  }
  return picks;
}

/** Move every item that this seller can ship by this method to that seller. */
function* consolidationMoves(choices: readonly Choice[][], picks: readonly Choice[]): Generator<Choice[]> {
  const targets = new Map<string, { sellerId: string; method: DeliveryMethod }>();
  for (const itemChoices of choices) {
    for (const c of itemChoices) targets.set(`${c.offer.sellerId}|${c.method}`, { sellerId: c.offer.sellerId, method: c.method });
  }
  for (const { sellerId, method } of targets.values()) {
    let changed = false;
    const next = picks.map((current, i) => {
      const cheapest = choices[i]!
        .filter((c) => c.offer.sellerId === sellerId && c.method === method)
        .reduce<Choice | null>((a, c) => (a === null || c.goods < a.goods ? c : a), null);
      if (cheapest && cheapest !== current) {
        changed = true;
        return cheapest;
      }
      return current;
    });
    if (changed) yield next;
  }
}

function* singleMoves(choices: readonly Choice[][], picks: readonly Choice[]): Generator<Choice[]> {
  for (const [i, itemChoices] of choices.entries()) {
    for (const c of itemChoices) {
      if (c === picks[i]) continue;
      const next = picks.slice();
      next[i] = c;
      yield next;
    }
  }
}
