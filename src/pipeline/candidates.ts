import { readFrom } from "../adapter/allegro/json.js";
import { listingPageUrl, parseListingPage, type ListedOffer } from "../adapter/allegro/listing.js";
import type { OfferPage } from "../adapter/allegro/offer.js";
import { LISTING_PAGES_PER_PRODUCT, RECHECK_RESERVE_PER_PRODUCT } from "../constants.js";
import { DELIVERY_METHODS, type Condition, type Offer, type Seller } from "../domain/types.js";
import type { RequestQueue } from "../net/queue.js";
import { DEFAULT_SETTINGS } from "../settings/settings.js";
import type { LoadedCart } from "./cart.js";

export interface Candidates {
  /**
   * productId → the N cheapest offers plus those of shared sellers, cheapest
   * with delivery first, then the cart's own offers not among them: pinned
   * ones (F2) always, the others when they pass the filter.
   */
  readonly byProduct: ReadonlyMap<string, readonly Offer[]>;
  readonly sellers: ReadonlyMap<string, Seller>;
  /** Offers kept beyond the N cheapest because their seller lists several cart products (F6). */
  readonly sharedSellerOffers: number;
}

/** F3: which offers may be candidates at all. */
export interface CandidateFilter {
  readonly conditions: readonly Condition[];
  /** Minimum share of positive seller ratings, in percent. */
  readonly minSellerRating: number;
  readonly onlySmart: boolean;
  /** Seller logins, compared without case. */
  readonly blockedSellers: readonly string[];
}

/** The largest quantity any cart line asks of each product. */
export function requiredQty(loaded: LoadedCart): Map<string, number> {
  const qty = new Map<string, number>();
  for (const item of loaded.items) qty.set(item.productId, Math.max(item.qty, qty.get(item.productId) ?? 0));
  return qty;
}

/**
 * F5: the N cheapest offers (price + cheapest delivery) of every cart product,
 * from its all-offers page. Further pages are fetched only while fewer than N
 * offers passing the filter (F3) can cover the quantity, or when Allegro did
 * not sort the list as asked. Filtering comes before taking the N cheapest,
 * so offers the user excluded never crowd out ones they accept.
 *
 * F6: a seller listed for two or more cart products keeps all its offers of
 * them, even beyond the N cheapest. One parcel from such a seller can reach
 * Smart where cheaper offers from many sellers cannot. To find more of them,
 * every list is then read on up to LISTING_PAGES_PER_PRODUCT pages, as long as
 * the request budget keeps enough for re-checking the plan.
 *
 * The cart's own offers are candidates even beyond the N cheapest, so that a
 * plan can keep the cart as it is when nothing beats it (pipeline/verify).
 *
 * F2: a pinned cart offer (rule "exact") is a candidate whatever the filters
 * say, since the user chose it. A product whose every line is pinned needs no
 * list at all. The pinned offer's seller counts as listed for its product, so
 * its offers of other cart products are kept as a shared seller's (F6).
 */
export async function collectCandidates(
  loaded: LoadedCart,
  queue: RequestQueue,
  perProduct: number,
  filter: CandidateFilter = DEFAULT_SETTINGS,
): Promise<Candidates> {
  const sellers = new Map<string, Seller>();
  const blocked = new Set(filter.blockedSellers.map((l) => l.toLowerCase()));
  const usable = (offers: Iterable<ListedOffer>, qty: number) =>
    [...offers].filter((o) => {
      const seller = sellers.get(o.sellerId)!;
      return (
        o.stock >= qty &&
        filter.conditions.includes(o.condition) &&
        (!filter.onlySmart || o.isSmart) &&
        seller.ratingPercent >= filter.minSellerRating &&
        !blocked.has(seller.login.toLowerCase())
      );
    });
  const open = new Set(loaded.items.filter((i) => i.substitutionRule === "sameProduct").map((i) => i.productId));
  const lists = [...requiredQty(loaded)].filter(([productId]) => open.has(productId)).map(([productId, qty]) => {
    const listingUrl = loaded.listingUrls.get(productId);
    if (!listingUrl) throw new Error(`No all-offers page known for product ${productId}`);
    return { productId, qty, listingUrl, listed: new Map<string, ListedOffer>(), pagesRead: 0, lastPage: 1 };
  });
  const readPage = async (list: (typeof lists)[number], page: number) => {
    const url = listingPageUrl(list.listingUrl, page);
    const response = await queue.get(url);
    if (response.status !== 200) throw new Error(`All-offers page ${url} answered ${response.status}`);
    const parsed = readFrom(url, () => parseListingPage(response.text, list.productId));
    list.pagesRead = page;
    list.lastPage = parsed.lastPage;
    for (const offer of parsed.offers) if (!list.listed.has(offer.offerId)) list.listed.set(offer.offerId, offer);
    for (const seller of parsed.sellers) if (!sellers.has(seller.sellerId)) sellers.set(seller.sellerId, seller);
    return parsed;
  };

  for (const list of lists) {
    for (let page = 1; page <= list.lastPage; page++) {
      const parsed = await readPage(list, page);
      // Unsorted pages may hide cheaper offers further on, so then every page is read.
      if (parsed.sortedByPriceWithDelivery && usable(list.listed.values(), list.qty).length >= perProduct) break;
    }
  }

  const reserve = lists.length * RECHECK_RESERVE_PER_PRODUCT;
  // Page by page across all lists, so a tight budget is shared by every product instead of the first ones taking it all.
  for (let page = 2; page <= LISTING_PAGES_PER_PRODUCT; page++) {
    for (const list of lists) {
      if (list.pagesRead >= page || page > list.lastPage) continue;
      if (queue.requestsLeft <= reserve) break;
      await readPage(list, page);
    }
  }

  const pageOf = (offerId: string) => {
    const page = loaded.offerPages.get(offerId);
    if (!page) throw new Error(`Cart offer ${offerId} has no offer page`);
    return page;
  };
  const pinned = loaded.items.filter((i) => i.substitutionRule === "exact").map((i) => pageOf(i.offerIdOriginal));
  // Stock is checked against the line's own quantity: another line of the same product may ask for more.
  const own = loaded.items
    .filter((i) => i.substitutionRule === "sameProduct")
    .map((i) => ({ page: pageOf(i.offerIdOriginal), qty: i.qty }))
    .filter(
      ({ page, qty }) =>
        page.stock >= qty &&
        page.condition !== null &&
        filter.conditions.includes(page.condition) &&
        (!filter.onlySmart || page.isSmart) &&
        page.sellerRatingPercent >= filter.minSellerRating &&
        !blocked.has(page.sellerLogin.toLowerCase()),
    )
    .map(({ page }) => page);
  for (const page of [...pinned, ...own]) if (!sellers.has(page.sellerId)) sellers.set(page.sellerId, sellerOf(page));

  const usableByProduct = new Map(
    lists.map((list) => [
      list.productId,
      usable(list.listed.values(), list.qty).sort(
        (a, b) => a.price + a.lowestDelivery - (b.price + b.lowestDelivery) || compareIds(a.offerId, b.offerId),
      ),
    ]),
  );

  const productsBySeller = new Map<string, Set<string>>();
  const listedFor = (sellerId: string, productId: string) =>
    productsBySeller.set(sellerId, (productsBySeller.get(sellerId) ?? new Set()).add(productId));
  for (const [productId, offers] of usableByProduct) for (const o of offers) listedFor(o.sellerId, productId);
  for (const page of pinned) listedFor(page.sellerId, page.productId);
  const shared = (sellerId: string) => productsBySeller.get(sellerId)!.size >= 2;

  const byProduct = new Map<string, Offer[]>();
  let sharedSellerOffers = 0;
  for (const [productId, offers] of usableByProduct) {
    const kept = offers.filter((o, rank) => rank < perProduct || shared(o.sellerId));
    sharedSellerOffers += kept.length - Math.min(perProduct, offers.length);
    byProduct.set(productId, kept.map(toOffer));
  }
  for (const page of [...pinned, ...own]) {
    const offers = byProduct.get(page.productId) ?? [];
    if (!offers.some((o) => o.offerId === page.offerId)) offers.push(cartOffer(page));
    byProduct.set(page.productId, offers);
  }
  return { byProduct, sellers, sharedSellerOffers };
}

/** Delivery is left empty: like every cart offer, it is priced from this page when plans are built (pipeline/verify). */
function cartOffer(page: OfferPage): Offer {
  return {
    offerId: page.offerId,
    productId: page.productId,
    sellerId: page.sellerId,
    price: page.price,
    isSmart: page.isSmart,
    condition: page.condition,
    stock: page.stock,
    deliveryOptions: [],
  };
}

function sellerOf(page: OfferPage): Seller {
  return {
    sellerId: page.sellerId,
    login: page.sellerLogin,
    ratingPercent: page.sellerRatingPercent,
    isSuperSeller: page.sellerIsSuperSeller,
    deliveryCombineRule: "unknown",
    freeDeliveryFrom: null,
  };
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The listing gives only the cheapest delivery, so every method is priced at
 * it, adds nothing to a parcel of other items, fits any parcel and counts as
 * Smart-eligible when the offer is Smart. No real price list is cheaper than that, so once every offer of the cheapest plan is re-checked
 * on its own page (pipeline/verify), no other candidate could do better.
 */
function toOffer(o: ListedOffer): Offer {
  return {
    offerId: o.offerId,
    productId: o.productId,
    sellerId: o.sellerId,
    price: o.price,
    isSmart: o.isSmart,
    condition: o.condition,
    stock: o.stock,
    deliveryOptions: DELIVERY_METHODS.map((method) => ({
      method,
      price: o.lowestDelivery,
      addOn: 0,
      carrier: null,
      packageSize: null,
      isSmartEligible: o.isSmart,
    })),
  };
}
