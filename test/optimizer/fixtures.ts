import { DEFAULT_SMART_THRESHOLD } from "../../src/constants.js";
import {
  DELIVERY_METHODS,
  type CombineRule,
  type DeliveryMethod,
  type DeliveryOption,
  type Offer,
  type Seller,
} from "../../src/domain/types.js";
import type { OptimizerItem, OptimizerSettings, Problem } from "../../src/optimizer/problem.js";

let offerSeq = 0;

export function offer(
  sellerId: string,
  price: number,
  opts: {
    smart?: boolean;
    delivery?: Partial<Record<DeliveryMethod, number>>;
    smartEligible?: boolean;
    /** Defaults: no add-on, no carrier, no package limit — a listing estimate. */
    addOn?: number;
    carrier?: string | null;
    packageSize?: number | null;
  } = {},
): Offer {
  const delivery = opts.delivery ?? { pickup: 999 };
  return {
    offerId: `o${++offerSeq}`,
    productId: "p",
    sellerId,
    price,
    isSmart: opts.smart ?? false,
    condition: "new",
    stock: 100,
    deliveryOptions: Object.entries(delivery).map(
      ([method, p]): DeliveryOption => ({
        method: method as DeliveryMethod,
        price: p,
        addOn: Math.min(opts.addOn ?? 0, p),
        carrier: opts.carrier ?? null,
        packageSize: opts.packageSize ?? null,
        isSmartEligible: opts.smartEligible ?? true,
      }),
    ),
  };
}

export function seller(sellerId: string, rule: CombineRule = "max", freeDeliveryFrom: number | null = null): Seller {
  return { sellerId, login: sellerId, ratingPercent: 99, isSuperSeller: false, deliveryCombineRule: rule, freeDeliveryFrom };
}

export function problem(
  items: OptimizerItem[],
  sellers: Seller[],
  settings: Partial<OptimizerSettings> = {},
): Problem {
  return {
    items,
    sellers: new Map(sellers.map((s) => [s.sellerId, s])),
    settings: {
      methods: ["pickup"],
      hasSmart: true,
      smartThreshold: DEFAULT_SMART_THRESHOLD,
      ...settings,
    },
  };
}

/** Deterministic PRNG so a failing random case can be reproduced by its seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RandomShape {
  items: [number, number];
  sellers: [number, number];
  offersPerItem: [number, number];
}

export function randomProblem(seed: number, shape: RandomShape): Problem {
  const rnd = mulberry32(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const rules: CombineRule[] = ["max", "sum", "min", "unknown"];

  const sellerCount = int(...shape.sellers);
  const sellers = Array.from({ length: sellerCount }, (_, s) =>
    seller(`s${s}`, pick(rules), rnd() < 0.4 ? int(1000, 12000) : null),
  );
  const methods = DELIVERY_METHODS.filter(() => rnd() < 0.7);
  if (methods.length === 0) methods.push(pick(DELIVERY_METHODS));

  const items: OptimizerItem[] = Array.from({ length: int(...shape.items) }, () => {
    const candidates = Array.from({ length: int(...shape.offersPerItem) }, () => {
      const delivery: Partial<Record<DeliveryMethod, number>> = {};
      for (const m of DELIVERY_METHODS) if (rnd() < 0.6) delivery[m] = pick([0, 499, 899, 1199, int(300, 2000)]);
      if (!methods.some((m) => m in delivery)) delivery[pick(methods)] = int(0, 2000);
      // Half the offers are priced from their page: a carrier, a next-unit cost, a package size.
      const fromPage = rnd() < 0.5;
      return offer(pick(sellers).sellerId, int(100, 6000), {
        smart: rnd() < 0.6,
        delivery,
        smartEligible: rnd() < 0.8,
        ...(fromPage && { addOn: pick([0, 0, 199, 499]), carrier: pick(["A", "A", "B"]), packageSize: pick([3, 4, 6, 20]) }),
      });
    });
    return { qty: int(1, 3), candidates };
  });

  const threshold = rnd() < 0.5 ? 4500 : int(1000, 8000);
  return problem(items, sellers, {
    methods,
    hasSmart: rnd() < 0.8,
    smartThreshold: { pickup: threshold, courier: int(1000, 8000) },
  });
}
