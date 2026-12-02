import { evaluate } from "./evaluate.js";
import type { MilpModel, Objective } from "./milp.js";
import { buildChoices, type Choice, type Problem } from "./problem.js";

interface Pattern {
  readonly sellerIndex: number;
  readonly picks: readonly Choice[];
  readonly cost: number;
  readonly parcels: number;
}

/**
 * The cheapest plan as a set partitioning. A plan's total splits by seller:
 * delivery, Smart and a seller's own threshold depend only on what is bought
 * from that seller. So for every seller and every set of items it could
 * supply, the cheapest way to buy that set from it is found by enumeration
 * and priced by evaluate() itself; the MILP then picks at most one set per
 * seller so that every item is covered once. Its LP relaxation is tight,
 * which the compact model's big-M rows are not: on live carts this is what
 * makes proving optimality fast.
 *
 * For each set of items, the cheapest pattern is kept per parcel count, so
 * objectives that weigh parcels (F8) lose nothing.
 *
 * Returns null when the enumeration would exceed `limit` evaluations: then
 * the compact model is used instead.
 */
export function buildPatternMilp(problem: Problem, limit: number, objective: Objective): MilpModel | null {
  const choices = buildChoices(problem);
  const bySeller = new Map<string, Map<number, Choice[]>>();
  for (const itemChoices of choices) {
    for (const c of itemChoices) {
      const items = bySeller.get(c.offer.sellerId) ?? new Map<number, Choice[]>();
      items.set(c.itemIndex, [...(items.get(c.itemIndex) ?? []), c]);
      bySeller.set(c.offer.sellerId, items);
    }
  }

  let combinations = 0;
  for (const items of bySeller.values()) {
    combinations += [...items.values()].reduce((n, cs) => n * (cs.length + 1), 1) - 1;
    if (combinations > limit) return null;
  }

  const patterns: Pattern[] = [];
  [...bySeller.values()].forEach((items, sellerIndex) => {
    const options = [...items.values()];
    const best = new Map<string, Pattern>();
    const picks: Choice[] = [];
    const visit = (depth: number) => {
      if (depth === options.length) {
        if (picks.length === 0) return;
        const plan = evaluate(problem, picks);
        if (!plan) return;
        const parcels = plan.shipments.length;
        const key = `${picks.map((p) => p.itemIndex).join(",")}|${parcels}`;
        const known = best.get(key);
        if (!known || plan.total < known.cost) best.set(key, { sellerIndex, picks: [...picks], cost: plan.total, parcels });
        return;
      }
      visit(depth + 1);
      for (const c of options[depth]!) {
        picks.push(c);
        visit(depth + 1);
        picks.pop();
      }
    };
    visit(0);
    patterns.push(...best.values());
  });

  const coverRows = choices.map(() => [] as string[]);
  const sellerRows = new Map<number, string[]>();
  patterns.forEach((p, k) => {
    for (const pick of p.picks) coverRows[pick.itemIndex]!.push(`y${k}`);
    sellerRows.set(p.sellerIndex, [...(sellerRows.get(p.sellerIndex) ?? []), `y${k}`]);
  });
  const sum = (ys: readonly string[]) => lines(ys.map((y, n) => (n === 0 ? y : `+ ${y}`)));
  const rows = [
    ...coverRows.map((ys) => `${sum(ys)} = 1`),
    ...[...sellerRows.values()].filter((ys) => ys.length > 1).map((ys) => `${sum(ys)} <= 1`),
  ];
  if (objective.maxCost !== null) rows.push(`${lines(patterns.map((p, k) => `+ ${p.cost} y${k}`))} <= ${objective.maxCost}`);
  const weight = (p: Pattern) => objective.costWeight * p.cost + objective.parcelWeight * p.parcels;
  const lp = [
    "Minimize",
    ` obj: ${lines(patterns.map((p, k) => `+ ${weight(p)} y${k}`))}`,
    "Subject To",
    ...rows.map((r, i) => ` r${i}: ${r}`),
    "Binary",
    ...chunk(
      patterns.map((_, k) => `y${k}`),
      20,
    ).map((names) => ` ${names.join(" ")}`),
    "End",
  ].join("\n");

  return {
    lp,
    decode: (primal) => {
      const picks = patterns.filter((_, k) => primal(`y${k}`) > 0.5).flatMap((p) => p.picks);
      const covered = picks.map((p) => p.itemIndex).sort((a, b) => a - b);
      if (covered.length !== choices.length || covered.some((i, n) => i !== n)) return null;
      return picks.sort((a, b) => a.itemIndex - b.itemIndex);
    },
  };
}

function lines(parts: readonly string[]): string {
  return chunk(parts, 10)
    .map((line) => line.join(" "))
    .join("\n   ");
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}
