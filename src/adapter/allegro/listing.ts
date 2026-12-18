import type { Condition, Grosze, Seller } from "../../domain/types.js";
import { AllegroFormatError, conditionFromLabel, findJsonBlock, type Node } from "./json.js";

/** An offer as the all-offers page shows it: delivery is only the cheapest method's price. */
export interface ListedOffer {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly price: Grosze;
  readonly isSmart: boolean;
  readonly condition: Condition;
  readonly stock: number;
  readonly lowestDelivery: Grosze;
  /** Allegro's delivery-time badge, the earliest any carrier promises; read with latestDeliveryDate. null when the entry has none. */
  readonly deliveryLabel: string | null;
}

export interface ListingPage {
  readonly offers: readonly ListedOffer[];
  readonly sellers: readonly Seller[];
  readonly lastPage: number;
  /** False when Allegro ignored our sort, so the cheapest offers may be on any page. */
  readonly sortedByPriceWithDelivery: boolean;
}

const LISTING_PREFIX = "https://allegro.pl/oferty-produktu/";
// "cena z dostawą: od najniższej" in the page's sort selector.
const PRICE_WITH_DELIVERY_ORDER = "d";
// Element types seen in snapshots; banners and section labels carry no offer.
const SKIPPED_TYPES = new Set(["banner", "label"]);

/** Page `page` of a product's all-offers list, cheapest with delivery first. */
export function listingPageUrl(listingUrl: string, page: number): string {
  if (!listingUrl.startsWith(LISTING_PREFIX) || listingUrl.includes("?")) {
    throw new AllegroFormatError("listingUrl", `unexpected all-offers URL ${listingUrl}`);
  }
  const order = `order=${PRICE_WITH_DELIVERY_ORDER}`;
  return page === 1 ? `${listingUrl}?${order}` : `${listingUrl}?${order}&p=${page}`;
}

/**
 * Reads a product's all-offers page (allegro.pl/oferty-produktu/…). Sponsored
 * entries repeat regular ones and are merged; multipacks ("Wielopak N sztuk"),
 * other products, conditions we cannot classify and offers that cannot be put
 * in the cart are left out.
 */
export function parseListingPage(html: string, productId: string): ListingPage {
  const items = findJsonBlock(html, "__listing_StoreState").get("__listing_StoreState").get("items");
  const pageUrl = items.get("pageUrl");
  if (!pageUrl.str().split("?")[0]!.endsWith(`-${productId}`)) pageUrl.fail(`expected the list of product ${productId}`);

  const offers = new Map<string, ListedOffer>();
  const sellers = new Map<string, Seller>();
  for (const el of items.get("elements").items()) {
    const type = el.get("type").str();
    if (SKIPPED_TYPES.has(type)) continue;
    if (type !== "buyNow") el.get("type").fail("unknown listing element type");

    const read = readElement(el, productId);
    if (!read) continue;
    const { offer, seller } = read;
    const seen = offers.get(offer.offerId);
    if (seen && JSON.stringify(seen) !== JSON.stringify(offer)) el.fail(`differs from another entry of offer ${offer.offerId}`);
    const knownSeller = sellers.get(seller.sellerId);
    if (knownSeller && knownSeller.login !== seller.login) el.get("seller").fail(`login differs from ${knownSeller.login}`);
    offers.set(offer.offerId, offer);
    sellers.set(seller.sellerId, knownSeller ?? seller);
  }

  return {
    offers: [...offers.values()],
    sellers: [...sellers.values()],
    lastPage: items.get("searchMeta").get("lastAvailablePage").positiveInt(),
    sortedByPriceWithDelivery: items.get("order").str() === PRICE_WITH_DELIVERY_ORDER,
  };
}

function readElement(el: Node, productId: string): { offer: ListedOffer; seller: Seller } | null {
  if (el.get("productDetails").get("productId").str() !== productId) return null;
  if (has(el, "productSetLabel")) return null;
  const condition = readCondition(el.get("parameters"));
  if (!condition) return null;
  // Such offers (seen from a pharmacy) also carry no delivery prices; a plan could not use them anyway.
  if (!el.get("cartAvailable").bool()) return null;

  const offerId = numericId(el.get("offerId"));
  if (el.get("id").str() !== offerId) el.get("id").fail(`expected ${offerId}`);

  const price = el.get("price").get("mainPrice").money();
  const shipping = el.get("shipping");
  const lowestDelivery = shipping.get("lowest").money();
  const withDelivery = shipping.get("itemWithDelivery");
  if (withDelivery.money() !== price + lowestDelivery) withDelivery.fail(`expected price + lowest delivery = ${price + lowestDelivery}`);

  const s = el.get("seller");
  const seller: Seller = {
    sellerId: numericId(s.get("id")),
    login: s.get("login").str(),
    ratingPercent: readRating(s),
    isSuperSeller: s.get("superSeller").bool(),
    // The listing says nothing about how the seller combines delivery or
    // whether it has its own free-delivery threshold; the offer page does.
    deliveryCombineRule: "unknown",
    freeDeliveryFrom: null,
  };

  return {
    offer: {
      offerId,
      productId,
      sellerId: seller.sellerId,
      price,
      isSmart: readSmart(el),
      condition,
      stock: el.get("quantity").positiveInt(),
      lowestDelivery,
      deliveryLabel: readDeliveryLabel(el),
    },
    seller,
  };
}

// The badge is text parts between icons: "dostawa jutro " and "– kup do 18:20".
function readDeliveryLabel(el: Node): string | null {
  if (!has(el, "badges") || !has(el.get("badges"), "logistics")) return null;
  const texts = el
    .get("badges")
    .get("logistics")
    .get("labels")
    .items()
    .flatMap((l) => l.get("labelParts").items())
    .filter((p) => has(p, "text"))
    .map((p) => p.get("text").str());
  return texts.length > 0 ? texts.join("").trim() : null;
}

function readCondition(parameters: Node): Condition | null {
  const stan = parameters.items().filter((p) => p.get("name").str() === "Stan");
  if (stan.length !== 1) return null;
  const values = stan[0]!.get("values").items();
  if (values.length !== 1) return null;
  return conditionFromLabel(values[0]!.str());
}

/** Smart offers carry a `freebox` badge; the others have no such key. */
function readSmart(el: Node): boolean {
  if (!has(el, "freebox")) return false;
  const texts = el
    .get("freebox")
    .get("labels")
    .items()
    .flatMap((l) => l.get("labelParts").items())
    .filter((p) => has(p, "text"))
    .map((p) => p.get("text").str());
  if (!texts.includes("Smart!")) el.get("freebox").fail('expected a "Smart!" label');
  return true;
}

// A seller nobody has rated yet comes without both the share and the count.
function readRating(seller: Node): number | null {
  if (has(seller, "positiveFeedbackPercent")) return seller.get("positiveFeedbackPercent").percent();
  if (has(seller, "positiveFeedbackCount")) seller.get("positiveFeedbackPercent").fail("expected along with positiveFeedbackCount");
  return null;
}

function has(node: Node, key: string): boolean {
  const v = node.value;
  return typeof v === "object" && v !== null && key in v;
}

function numericId(node: Node): string {
  const id = node.str();
  if (!/^\d+$/.test(id)) node.fail("expected a numeric id");
  return id;
}
