import type { LegacyHighs } from "highs";
import { MILP_PATTERN_LIMIT } from "../constants.js";
import type { Grosze, Plan } from "../domain/types.js";
import { evaluate } from "./evaluate.js";
import { buildPatternMilp } from "./patterns.js";
import {
  buildChoices,
  combineRuleOf,
  InfeasibleError,
  sellerOf,
  shipmentKey,
  virtualSellerKey,
  type Choice,
  type Problem,
} from "./problem.js";

export type Solver = Pick<LegacyHighs, "solve">;

export type MilpOutcome =
  | { readonly status: "optimal"; readonly plan: Plan }
  /** `plan` is the incumbent when the solver found one before the limit. */
  | { readonly status: "timeout"; readonly plan: Plan | null };

interface Member {
  readonly x: string;
  readonly choice: Choice;
}

interface ShipmentVars {
  readonly u: string;
  readonly d: string;
  readonly z: string | null;
  readonly members: Member[];
  readonly first: Choice;
}

type Term = readonly [coef: number, name: string];

export interface MilpModel {
  /** CPLEX LP text for HiGHS. */
  readonly lp: string;
  /** The picks a solution stands for, one per item, or null if it is not a whole plan. */
  readonly decode: (primal: (column: string) => number) => Choice[] | null;
}

/** "auto" enumerates seller patterns when that is small enough, else uses the compact model. */
export type Formulation = "auto" | "patterns" | "compact";

/**
 * What a plan variant minimizes (F8): costWeight × total + parcelWeight ×
 * parcels, over plans whose total is at most maxCost.
 */
export interface Objective {
  readonly costWeight: number;
  readonly parcelWeight: number;
  readonly maxCost: Grosze | null;
}

export const CHEAPEST: Objective = { costWeight: 1, parcelWeight: 0, maxCost: null };

export function score(objective: Objective, plan: Plan): number {
  return objective.costWeight * plan.total + objective.parcelWeight * plan.shipments.length;
}

export function buildMilp(problem: Problem, formulation: Formulation = "auto", objective: Objective = CHEAPEST): MilpModel {
  if (formulation !== "compact") {
    const model = buildPatternMilp(problem, formulation === "patterns" ? Infinity : MILP_PATTERN_LIMIT, objective);
    if (model) return model;
  }
  return buildCompactMilp(problem, objective);
}

/**
 * Exact cheapest plan in the compact form of PRD «Формулировка». Variables:
 * x — item bought via (offer, method); u — shipment k is used; z — Smart
 * threshold reached in k; f — the seller's own free-delivery threshold reached
 * (one per real seller, over all its parcels); d — delivery paid for k; w —
 * which member's price a "min" seller charges; e — parcel k of an "unknown"
 * seller is priced as the sum (see parcelDelivery), forced by v — carrier c is
 * used in k — or by too many units. Shipments are keyed by virtual seller
 * (seller × Smart part) and method; a virtual seller uses at most one method.
 */
function buildCompactMilp(problem: Problem, goal: Objective): MilpModel {
  const choices = buildChoices(problem);
  const shipments = new Map<string, ShipmentVars>();
  const shipmentsByVirtualSeller = new Map<string, ShipmentVars[]>();
  const binaries: string[] = [];
  const objective: Term[] = [];
  const cost: Term[] = [];
  const rows: string[] = [];
  const row = (terms: readonly Term[], sense: "<=" | ">=" | "=", rhs: number) => {
    rows.push(` r${rows.length}: ${linear(terms)} ${sense} ${rhs}`);
  };

  choices.forEach((itemChoices, i) => {
    const itemRow: Term[] = [];
    itemChoices.forEach((choice, j) => {
      const x = `x${i}_${j}`;
      binaries.push(x);
      itemRow.push([1, x]);
      objective.push([goal.costWeight * choice.goods, x]);
      cost.push([choice.goods, x]);
      const key = shipmentKey(choice);
      let s = shipments.get(key);
      if (!s) {
        const k = shipments.size;
        s = { u: `u${k}`, d: `d${k}`, z: choice.smart ? `z${k}` : null, members: [], first: choice };
        shipments.set(key, s);
        binaries.push(s.u);
        if (s.z) binaries.push(s.z);
        objective.push([goal.costWeight, s.d], [goal.parcelWeight, s.u]);
        cost.push([1, s.d]);
        const vs = virtualSellerKey(choice);
        const list = shipmentsByVirtualSeller.get(vs);
        if (list) list.push(s);
        else shipmentsByVirtualSeller.set(vs, [s]);
      }
      s.members.push({ x, choice });
    });
    row(itemRow, "=", 1);
  });

  for (const list of shipmentsByVirtualSeller.values()) {
    if (list.length > 1) row(list.map((s) => [1, s.u] as const), "<=", 1);
  }

  const sellerFree = new Map<string, string>();
  for (const s of shipments.values()) {
    const sellerId = s.first.offer.sellerId;
    const threshold = sellerOf(problem, sellerId).freeDeliveryFrom;
    if (threshold === null || sellerFree.has(sellerId)) continue;
    const f = `f${sellerFree.size}`;
    sellerFree.set(sellerId, f);
    binaries.push(f);
    const goods = [...shipments.values()]
      .filter((t) => t.first.offer.sellerId === sellerId)
      .flatMap((t) => t.members.map((m) => [m.choice.goods, m.x] as const));
    row([...goods, [-threshold, f]], ">=", 0);
  }

  let wCount = 0;
  let eCount = 0;
  let vCount = 0;
  for (const s of shipments.values()) {
    for (const m of s.members) row([[1, m.x], [-1, s.u]], "<=", 0);

    if (s.z) {
      row([[1, s.z], [-1, s.u]], "<=", 0);
      const threshold = problem.settings.smartThreshold[s.first.method];
      row([...s.members.map((m) => [m.choice.goods, m.x] as const), [-threshold, s.z]], ">=", 0);
    }

    const prices = s.members.map((m) => m.choice.deliveryPrice);
    const f = sellerFree.get(s.first.offer.sellerId);
    // Either reached threshold waives this parcel's delivery.
    const waivers = (bigM: number): Term[] => [...(s.z ? [[bigM, s.z] as const] : []), ...(f ? [[bigM, f] as const] : [])];
    const rule = combineRuleOf(problem, s.first.offer.sellerId);
    if (rule === "unknown") {
      const bigM = prices.reduce((a, b) => a + b, 0);
      if (bigM === 0) continue;
      const addOns = s.members.map((m) => [m.choice.deliveryAddOn, m.x] as const);
      // d ≥ Σ add-ons + (price − add-on) of each chosen member: the dearest first unit.
      for (const m of s.members) {
        row([[1, s.d], ...addOns.map(([c, x]) => [x === m.x ? -m.choice.deliveryPrice : -c, x] as const), ...waivers(bigM)], ">=", 0);
      }

      const carriers = new Map<string, string[]>();
      for (const m of s.members) {
        if (m.choice.carrier !== null) carriers.set(m.choice.carrier, [...(carriers.get(m.choice.carrier) ?? []), m.x]);
      }
      const units = s.members.reduce((n, m) => n + m.choice.units, 0);
      const overflowing = s.members.filter((m) => m.choice.packageSize !== null && m.choice.packageSize < units);
      if (carriers.size <= 1 && overflowing.length === 0) continue;

      const e = `e${eCount++}`;
      binaries.push(e);
      if (carriers.size > 1) {
        const vs = [...carriers.values()].map((xs) => {
          const v = `v${vCount++}`;
          binaries.push(v);
          for (const x of xs) row([[1, x], [-1, v]], "<=", 0);
          return v;
        });
        for (let a = 0; a < vs.length; a++) {
          for (let b = a + 1; b < vs.length; b++) row([[1, vs[a]!], [1, vs[b]!], [-1, e]], "<=", 1);
        }
      }
      // Chosen m with more units in the parcel than m's package holds forces e.
      for (const m of overflowing) {
        const size = m.choice.packageSize!;
        const terms = s.members.map((j) => [j.x === m.x ? j.choice.units + units : j.choice.units, j.x] as const);
        row([...terms, [-units, e]], "<=", size + units);
      }
      row([[1, s.d], ...s.members.map((m) => [-m.choice.deliveryPrice, m.x] as const), [-bigM, e], ...waivers(bigM)], ">=", -bigM);
    } else if (rule === "max") {
      for (const m of s.members) {
        const c = m.choice.deliveryPrice;
        if (c === 0) continue;
        row([[1, s.d], [-c, m.x], ...waivers(c)], ">=", 0);
      }
    } else if (rule === "sum") {
      const bigM = prices.reduce((a, b) => a + b, 0);
      if (bigM === 0) continue;
      row([[1, s.d], ...s.members.map((m) => [-m.choice.deliveryPrice, m.x] as const), ...waivers(bigM)], ">=", 0);
    } else {
      const bigM = Math.max(...prices);
      if (bigM === 0) continue;
      const ws = s.members.map((m) => {
        const w = `w${wCount++}`;
        row([[1, w], [-1, m.x]], "<=", 0);
        return [m.choice.deliveryPrice, w] as const;
      });
      row([...ws.map(([, w]) => [1, w] as const), [-1, s.u]], "=", 0);
      row([[1, s.d], ...ws.map(([c, w]) => [-c, w] as const), ...waivers(bigM)], ">=", 0);
    }
  }

  if (goal.maxCost !== null) row(cost, "<=", goal.maxCost);

  const lp = [
    "Minimize",
    ` obj: ${linear(objective)}`,
    "Subject To",
    ...rows,
    "Binary",
    ...chunk(binaries, 20).map((names) => ` ${names.join(" ")}`),
    "End",
  ].join("\n");
  return {
    lp,
    decode: (primal) => {
      const picks: Choice[] = [];
      for (const [i, itemChoices] of choices.entries()) {
        const chosen = itemChoices.filter((_, j) => primal(`x${i}_${j}`) > 0.5);
        if (chosen.length !== 1) return null;
        picks.push(chosen[0]!);
      }
      return picks;
    },
  };
}

export function solveMilp(
  problem: Problem,
  solver: Solver,
  timeLimitS: number,
  formulation: Formulation = "auto",
  objective: Objective = CHEAPEST,
): MilpOutcome {
  const { lp, decode } = buildMilp(problem, formulation, objective);
  const solution = solver.solve(lp, {
    time_limit: timeLimitS,
    mip_rel_gap: 0,
    mip_abs_gap: 0.5,
    output_flag: false,
  });

  if (solution.Status === "Infeasible") throw new InfeasibleError();
  if (solution.Status !== "Optimal" && solution.Status !== "Time limit reached") {
    throw new Error(`HiGHS failed: ${solution.Status}`);
  }

  const picks = decode((column) => solution.Columns[column]?.Primal ?? 0);
  if (!picks) {
    if (solution.Status === "Time limit reached") return { status: "timeout", plan: null };
    throw new Error("MILP solution does not pick exactly one offer per item");
  }
  const plan = evaluate(problem, picks);

  if (solution.Status === "Time limit reached") return { status: "timeout", plan };
  if (!plan || Math.abs(score(objective, plan) - solution.ObjectiveValue) > 0.5) {
    throw new Error(
      `MILP model disagrees with reference pricing: objective ${solution.ObjectiveValue}, priced ${plan ? score(objective, plan) : "invalid plan"}`,
    );
  }
  return { status: "optimal", plan };
}

function linear(terms: readonly Term[]): string {
  const parts: string[] = [];
  for (const [coef, name] of terms) {
    if (coef === 0) continue;
    const sign = coef < 0 ? "-" : "+";
    const abs = Math.abs(coef);
    parts.push(`${sign} ${abs === 1 ? "" : `${abs} `}${name}`);
  }
  if (parts.length === 0) return `0 ${terms[0]![1]}`;
  return chunk(parts, 10)
    .map((line) => line.join(" "))
    .join("\n   ");
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}
