import { describe, expect, it } from "vitest";
import { evaluate } from "../../src/optimizer/evaluate.js";
import { buildChoices, type Problem } from "../../src/optimizer/problem.js";
import { offer, problem, seller } from "./fixtures.js";

function priceFirstChoices(p: Problem) {
  return evaluate(p, buildChoices(p).map((c) => c[0]!));
}

describe("evaluate", () => {
  it("charges the most expensive delivery for a 'max' seller below the Smart threshold", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 1000, { smart: true, delivery: { pickup: 899 } })] },
        { qty: 2, candidates: [offer("a", 500, { smart: true, delivery: { pickup: 1199 } })] },
      ],
      [seller("a", "max")],
    );
    const plan = priceFirstChoices(p)!;
    expect(plan.goods).toBe(2000);
    expect(plan.delivery).toBe(1199);
    expect(plan.total).toBe(3199);
    expect(plan.shipments).toHaveLength(1);
    expect(plan.shipments[0]!.missingToSmart).toBe(2500);
  });

  it("makes delivery free once Smart goods reach the threshold", () => {
    const p = problem(
      [
        { qty: 3, candidates: [offer("a", 1000, { smart: true, delivery: { pickup: 899 } })] },
        { qty: 1, candidates: [offer("a", 1500, { smart: true, delivery: { pickup: 899 } })] },
      ],
      [seller("a")],
    );
    const plan = priceFirstChoices(p)!;
    expect(plan.delivery).toBe(0);
    expect(plan.shipments[0]!.smartReached).toBe(true);
    expect(plan.shipments[0]!.missingToSmart).toBe(0);
  });

  it("keeps Smart and non-Smart parts of one seller as separate parcels", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 5000, { smart: true, delivery: { pickup: 899 } })] },
        { qty: 1, candidates: [offer("a", 1000, { smart: false, delivery: { pickup: 799 } })] },
      ],
      [seller("a")],
    );
    const plan = priceFirstChoices(p)!;
    expect(plan.shipments).toHaveLength(2);
    expect(plan.delivery).toBe(799);
  });

  it("ignores Smart when the user has no Smart subscription", () => {
    const p = problem(
      [{ qty: 1, candidates: [offer("a", 5000, { smart: true, delivery: { pickup: 899 } })] }],
      [seller("a")],
      { hasSmart: false },
    );
    expect(priceFirstChoices(p)!.delivery).toBe(899);
  });

  it("ignores Smart for a delivery option that is not Smart-eligible", () => {
    const p = problem(
      [{ qty: 1, candidates: [offer("a", 5000, { smart: true, smartEligible: false, delivery: { pickup: 899 } })] }],
      [seller("a")],
    );
    expect(priceFirstChoices(p)!.delivery).toBe(899);
  });

  it.each([
    ["sum", 2098],
    ["min", 899],
    ["unknown", 1199],
  ] as const)("combines delivery by the '%s' rule", (rule, expected) => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 1000, { delivery: { pickup: 899 } })] },
        { qty: 1, candidates: [offer("a", 1000, { delivery: { pickup: 1199 } })] },
      ],
      [seller("a", rule)],
    );
    expect(priceFirstChoices(p)!.delivery).toBe(expected);
  });

  describe("the 'unknown' rule", () => {
    const two = (a: Parameters<typeof offer>[2], b: Parameters<typeof offer>[2], qty: [number, number] = [1, 1]) =>
      priceFirstChoices(
        problem(
          [
            { qty: qty[0], candidates: [offer("a", 1000, a)] },
            { qty: qty[1], candidates: [offer("a", 1000, b)] },
          ],
          [seller("a", "unknown")],
        ),
      )!.delivery;

    it("charges one delivery for two offers on one price list, as Allegro's cart did (oliwna_pl: 10.49 zł, not 20.98)", () => {
      const pasta = { delivery: { pickup: 1049 }, carrier: "InPost Paczkomat", packageSize: 20 };
      expect(two(pasta, pasta)).toBe(1049);
    });

    it("adds the next-unit cost of the other items to the dearest first unit", () => {
      // first 10.00 + next 2.00 for 2 units: alone 12.00, as an add-on 4.00; the other: first 8.99, next 1.00.
      const a = { delivery: { pickup: 1200 }, addOn: 400, carrier: "X" };
      const b = { delivery: { pickup: 899 }, addOn: 100, carrier: "X" };
      expect(two(a, b, [2, 1])).toBe(400 + 100 + Math.max(1200 - 400, 899 - 100));
    });

    it("takes the sum when the items' carriers differ", () => {
      expect(two({ delivery: { pickup: 1049 }, carrier: "X" }, { delivery: { pickup: 899 }, carrier: "Y" })).toBe(1948);
    });

    it("takes the sum when the parcel holds more units than one item's package", () => {
      const small = { delivery: { pickup: 1049 }, carrier: "X", packageSize: 3 };
      const big = { delivery: { pickup: 1049 }, carrier: "X", packageSize: 20 };
      expect(two(small, big, [2, 1])).toBe(1049);
      expect(two(small, big, [2, 2])).toBe(2098);
    });
  });

  it("makes every parcel of a seller free once all its goods reach the seller's own threshold", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 9000, { smart: true, delivery: { pickup: 899 } })] },
        { qty: 1, candidates: [offer("a", 7000, { smart: false, delivery: { pickup: 1199 } })] },
      ],
      [seller("a", "sum", 15600)],
      { smartThreshold: { pickup: 20000, courier: 20000 } },
    );
    const plan = priceFirstChoices(p)!;
    expect(plan.delivery).toBe(0);
    expect(plan.shipments).toHaveLength(2);
    for (const s of plan.shipments) expect(s).toMatchObject({ sellerFreeReached: true, smartReached: false, delivery: 0 });
  });

  it("charges delivery below the seller's own threshold", () => {
    const p = problem(
      [{ qty: 1, candidates: [offer("a", 15599, { delivery: { pickup: 899 } })] }],
      [seller("a", "sum", 15600)],
    );
    expect(priceFirstChoices(p)).toMatchObject({ delivery: 899, shipments: [{ sellerFreeReached: false }] });
  });

  it("rejects one virtual seller shipping by two methods", () => {
    const p = problem(
      [
        { qty: 1, candidates: [offer("a", 1000, { delivery: { pickup: 899 } })] },
        { qty: 1, candidates: [offer("a", 1000, { delivery: { courier: 1199 } })] },
      ],
      [seller("a")],
      { methods: ["pickup", "courier"] },
    );
    expect(priceFirstChoices(p)).toBeNull();
  });

  it("throws when an offer price is not integer grosze", () => {
    const p = problem([{ qty: 1, candidates: [offer("a", 10.5)] }], [seller("a")]);
    expect(() => buildChoices(p)).toThrow(RangeError);
  });

  it("throws when a seller is unknown", () => {
    const p = problem([{ qty: 1, candidates: [offer("ghost", 1000)] }], [seller("a")]);
    expect(() => buildChoices(p)).toThrow(/ghost/);
  });
});
