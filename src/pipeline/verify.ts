import { readFrom } from "../adapter/allegro/json.js";
import { offerPageUrl, parseOfferPage, type OfferPage } from "../adapter/allegro/offer.js";
import { DELIVERY_METHODS, type DeliveryOption } from "../domain/types.js";
import type { RequestQueue } from "../net/queue.js";
import {
  findCheapest,
  findPlans,
  InfeasibleError,
  NoCandidatesError,
  type OptimizerSettings,
  type PlanVariant,
  type Problem,
  type Solver,
  type VariantSettings,
} from "../optimizer/index.js";
import { requiredQty, type Candidates } from "./candidates.js";
import type { LoadedCart } from "./cart.js";
import { carrierArrives, type Deadline } from "./deadline.js";

export interface VerifyInput {
  readonly loaded: LoadedCart;
  readonly candidates: Candidates;
  readonly settings: OptimizerSettings;
  readonly queue: RequestQueue;
  readonly solver: Solver;
  readonly timeLimitS: number;
  readonly variants: VariantSettings;
  /** F3: carriers that do not promise delivery by it are left out, except for pinned offers (F2). */
  readonly deadline?: Deadline | null;
}

/**
 * Pipeline step 5: build the plan variants (F8) on listing estimates, re-read
 * their offers from their own pages and build them again until every variant
 * holds only re-read offers. Estimates never undercut real prices, so the
 * cheapest variant is the cheapest among the candidates, and only a few offer
 * pages are fetched.
 *
 * One exception: a seller's own free-delivery threshold is known only once one
 * of its offer pages is read. Until then the seller is priced without it, so
 * a plan never promises free delivery that Allegro will not give, but a seller
 * whose threshold would make it cheapest can be missed.
 *
 * A plan that saves nothing is not worth changing the cart for: see keepCart.
 */
export interface VerifiedPlans {
  /** Cheapest first, then the other F8 variants that differ from it. */
  readonly variants: readonly PlanVariant[];
  /** The last problem solved: candidates with every re-read offer's own prices. */
  readonly problem: Problem;
}

export async function findVerifiedPlans(input: VerifyInput): Promise<VerifiedPlans> {
  const { loaded, candidates, settings, queue } = input;
  const qty = requiredQty(loaded);
  const byProduct = new Map([...candidates.byProduct].map(([productId, offers]) => [productId, [...offers]]));
  const checked = new Set<string>();
  const sellers = new Map(candidates.sellers);
  const pinned = new Set(loaded.items.filter((i) => i.substitutionRule === "exact").map((i) => i.offerIdOriginal));
  const deadline = input.deadline ?? null;

  const apply = (page: OfferPage) => {
    const offers = byProduct.get(page.productId);
    const i = offers?.findIndex((o) => o.offerId === page.offerId) ?? -1;
    if (!offers || i < 0) throw new Error(`Offer ${page.offerId} is not a candidate for product ${page.productId}`);
    const listed = offers[i]!;
    if (page.sellerId !== listed.sellerId) {
      throw new Error(`Offer ${page.offerId} is sold by ${page.sellerId} on its page, by ${listed.sellerId} in the list`);
    }
    offers[i] = {
      ...listed,
      price: page.price,
      isSmart: page.isSmart,
      stock: page.stock,
      deliveryOptions: deliveryOptions(page, qty.get(page.productId)!, settings, pinned.has(page.offerId) ? null : deadline),
    };
    checked.add(page.offerId);
    const seller = sellers.get(page.sellerId);
    if (!seller) throw new Error(`Seller ${page.sellerId} is missing from the candidates`);
    sellers.set(page.sellerId, { ...seller, freeDeliveryFrom: page.sellerFreeDeliveryFrom });
  };

  for (const page of loaded.offerPages.values()) {
    if (byProduct.get(page.productId)?.some((o) => o.offerId === page.offerId)) apply(page);
  }

  for (;;) {
    const problem: Problem = {
      items: loaded.items.map((item) => {
        const offers = byProduct.get(item.productId) ?? [];
        return { qty: item.qty, candidates: item.substitutionRule === "exact" ? offers.filter((o) => o.offerId === item.offerIdOriginal) : offers };
      }),
      sellers,
      settings,
    };
    const variants = findPlans(problem, input.solver, input.timeLimitS, input.variants);
    const offerIds = variants.flatMap((v) => v.plan.assignments.map((a) => a.offerId));
    const unchecked = [...new Set(offerIds)].filter((id) => !checked.has(id));
    if (unchecked.length === 0) return { variants: keepCart(variants, problem, loaded, input), problem };

    for (const offerId of unchecked) {
      const url = offerPageUrl(offerId);
      const response = await queue.get(url);
      if (response.status !== 200) throw new Error(`Offer page ${url} answered ${response.status}`);
      const page = readFrom(url, () => parseOfferPage(response.text));
      if (page.offerId !== offerId) throw new Error(`Offer page ${url} describes offer ${page.offerId}, expected ${offerId}`);
      apply(page);
    }
  }
}

/**
 * When the cart's own offers are all candidates and no plan is cheaper than
 * them, the cheapest variant is the cart as it is, so the panel can say the
 * cart is already optimal instead of offering an equally priced swap. The
 * comparison is also with Allegro's total: our price of the cart may be dearer
 * than Allegro's (pipeline/delivery-check stops only when it is cheaper), and
 * a plan no cheaper than Allegro's total saves nothing either.
 */
function keepCart(variants: PlanVariant[], problem: Problem, loaded: LoadedCart, input: VerifyInput): PlanVariant[] {
  const cheapest = variants[0]!;
  const asIs: Problem = {
    ...problem,
    items: problem.items.map((item, i) => ({
      ...item,
      candidates: item.candidates.filter((o) => o.offerId === loaded.items[i]!.offerIdOriginal),
    })),
  };
  if (asIs.items.some((item) => item.candidates.length === 0)) return variants;
  let keptResult;
  try {
    keptResult = findCheapest(asIs, input.solver, input.timeLimitS);
  } catch (e) {
    // The cart's offers cannot ship by the allowed delivery methods.
    if (e instanceof NoCandidatesError || e instanceof InfeasibleError) return variants;
    throw e;
  }
  const kept = keptResult.plan;
  if (kept.total > cheapest.plan.total && cheapest.plan.total < loaded.cart.total) return variants;
  const same = (plan: PlanVariant["plan"]) => JSON.stringify(plan.assignments) === JSON.stringify(kept.assignments);
  // On a tie the cheapest plan's proof covers the cart too; otherwise only the cart's own solve counts.
  const provenOptimal = keptResult.provenOptimal && (kept.total > cheapest.plan.total || cheapest.provenOptimal);
  return [{ ...cheapest, plan: kept, provenOptimal }, ...variants.slice(1).filter((v) => !same(v.plan))];
}

/**
 * Per method: the cheapest Smart carrier, plus the cheapest carrier overall
 * when it is cheaper still (it then ships as a regular, non-Smart parcel).
 * Carriers whose parcel cannot hold `qty` items or that do not promise delivery
 * by the deadline are left out. Ties go to the
 * carrier first by name, so offers sharing a seller's price list name the same
 * carrier and are priced as one parcel (optimizer/problem parcelDelivery).
 */
export function deliveryOptions(
  page: OfferPage,
  qty: number,
  settings: OptimizerSettings,
  deadline: Deadline | null = null,
): DeliveryOption[] {
  const options: DeliveryOption[] = [];
  for (const method of DELIVERY_METHODS) {
    const fitting = page.delivery.filter(
      (d) => d.method === method && d.packageSize >= qty && (!deadline || carrierArrives(d, page.offerId, deadline)),
    );
    let smart: DeliveryOption | undefined;
    let any: DeliveryOption | undefined;
    for (const d of fitting) {
      const option = (isSmartEligible: boolean): DeliveryOption => ({
        method,
        price: d.firstItem + (qty - 1) * d.nextItem,
        addOn: qty * d.nextItem,
        carrier: d.carrier,
        packageSize: d.packageSize,
        isSmartEligible,
      });
      if (better(option(false), any)) any = option(false);
      if (d.smartThreshold === null) continue;
      if (d.smartThreshold > settings.smartThreshold[method]) {
        throw new Error(
          `Offer ${page.offerId}: ${d.carrier} is free with Smart from ${d.smartThreshold} grosze, ` +
            `settings assume ${settings.smartThreshold[method]}`,
        );
      }
      if (better(option(true), smart)) smart = option(true);
    }
    if (smart) options.push(smart);
    if (any && (!smart || any.price < smart.price)) options.push(any);
  }
  return options;
}

function better(a: DeliveryOption, b: DeliveryOption | undefined): boolean {
  return !b || a.price < b.price || (a.price === b.price && a.carrier! < b.carrier!);
}
