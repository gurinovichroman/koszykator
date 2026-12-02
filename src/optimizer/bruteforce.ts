import type { Plan } from "../domain/types.js";
import { evaluate } from "./evaluate.js";
import { buildChoices, InfeasibleError, type Choice, type Problem } from "./problem.js";

/** Every valid plan. Exponential: only for tests on tiny instances. */
export function allPlans(problem: Problem): Plan[] {
  const choices = buildChoices(problem);
  const plans: Plan[] = [];
  const picks: Choice[] = [];
  const walk = (i: number): void => {
    if (i === choices.length) {
      const plan = evaluate(problem, picks);
      if (plan) plans.push(plan);
      return;
    }
    for (const c of choices[i]!) {
      picks.push(c);
      walk(i + 1);
      picks.pop();
    }
  };
  walk(0);
  return plans;
}

/** Exhaustive search for the cheapest plan. */
export function solveBruteForce(problem: Problem): Plan {
  const plans = allPlans(problem);
  if (plans.length === 0) throw new InfeasibleError();
  return plans.reduce((best, p) => (p.total < best.total ? p : best));
}
