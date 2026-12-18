import type { Condition, DeliveryMethod, Grosze } from "../../domain/types.js";
import { conditionFromLabel, findJsonBlock, type Node } from "./json.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One carrier of an offer's price list, e.g. "InPost Paczkomat". */
export interface OfferDelivery {
  readonly method: DeliveryMethod;
  readonly carrier: string;
  readonly firstItem: Grosze;
  readonly nextItem: Grosze;
  /** Most items of this offer that fit one parcel. */
  readonly packageSize: number;
  /**
   * Order value from which Smart makes this carrier free; null when it is not Smart.
   * 0 when one unit already reaches it: any parcel with this offer is free.
   */
  readonly smartThreshold: Grosze | null;
  /** When the carrier delivers, as Allegro words it; read with latestDeliveryDate. */
  readonly deliveryLabel: string | null;
}

export interface OfferPage {
  readonly offerId: string;
  readonly productId: string;
  /** The product's all-offers page, without query. */
  readonly listingUrl: string;
  readonly sellerId: string;
  readonly sellerLogin: string;
  /** Share of positive ratings over the last year, in percent. */
  /** null for a seller nobody has rated yet. */
  readonly sellerRatingPercent: number | null;
  readonly sellerIsSuperSeller: boolean;
  /** The seller's own free-delivery threshold for everything bought from it; null when none. */
  readonly sellerFreeDeliveryFrom: Grosze | null;
  readonly price: Grosze;
  readonly isSmart: boolean;
  readonly stock: number;
  /** null when the "Stan" parameter is missing or a value we do not classify. */
  readonly condition: Condition | null;
  /** Domestic carriers by pickup point or courier; cash on delivery is left out. */
  readonly delivery: readonly OfferDelivery[];
}

/**
 * The offer's own page. Built from the id rather than taken from the list:
 * sponsored entries link through Allegro's ad-click counter, which we must not
 * trigger. Allegro's own ad redirect targets exactly this form.
 */
export function offerPageUrl(offerId: string): string {
  if (!/^\d+$/.test(offerId)) throw new RangeError(`Not an Allegro offer id: ${offerId}`);
  return `https://allegro.pl/oferta/${offerId}`;
}

// Units an offer is counted in. A set ("komplet") is one unit of a product
// that is itself a kit, so its price and quantity mean the same as for UNIT.
export const SALE_UNITS: ReadonlySet<string> = new Set(["UNIT", "SET"]);

// Group names seen in snapshots. Cash on delivery costs more and is paid
// differently, so it never wins and is not modelled.
const GROUPS: Readonly<Record<string, DeliveryMethod | null>> = {
  "Odbiór w punkcie": "pickup",
  "Na adres": "courier",
  "Odbiór w punkcie za pobraniem": null,
  "Na adres za pobraniem": null,
};

/**
 * Reads an offer page (allegro.pl/oferta/… or a product page with ?offerId=).
 * The cart and the all-offers list lack product ids and per-carrier delivery
 * prices; this page has both.
 */
export function parseOfferPage(html: string): OfferPage {
  const facade = findJsonBlock(html, "facade").get("facade");
  const offerId = numericId(facade.get("id"));
  const product = facade.get("product");
  const productId = product.get("id").str();
  if (!UUID.test(productId)) product.get("id").fail("expected a product UUID");
  const link = product.get("listing").get("link").get("url");
  const listingUrl = link.str();
  if (!listingUrl.startsWith("https://allegro.pl/oferty-produktu/") || !listingUrl.endsWith(`-${productId}`)) {
    link.fail(`expected the all-offers page of product ${productId}`);
  }

  const buyNow = facade.get("sellingMode").get("buyNow");
  if (!buyNow.get("active").bool()) buyNow.get("active").fail("expected a buy-now offer");
  const price = buyNow.get("price").get("sale").money();

  const stock = facade.get("stock");
  if (!SALE_UNITS.has(stock.get("type").str())) stock.get("type").fail("expected UNIT or SET");

  const shipping = facade.get("shipping");
  const { delivery, cheapestDomestic } = readDelivery(shipping.get("delivery").get("groups"));
  checkPriceWithDelivery(shipping.get("priceWithDeliveryLabel"), price, cheapestDomestic);

  const seller = facade.get("seller");
  const sellerFree = shipping.get("sellerFreeDelivery");
  return {
    offerId,
    productId,
    listingUrl,
    sellerId: numericId(seller.get("id")),
    sellerLogin: seller.get("login").str(),
    sellerRatingPercent: readRating(seller.get("ratings")),
    sellerIsSuperSeller: readSuperSeller(seller.get("superSeller")),
    sellerFreeDeliveryFrom: sellerFree.value === null ? null : sellerFree.get("minimalTotalPrice").money(),
    price,
    isSmart: readSmart(facade.get("freebox")),
    stock: stock.get("available").positiveInt(),
    condition: readCondition(facade.get("parameters")),
    delivery,
  };
}

// A seller nobody has rated yet gets null ratings.
function readRating(ratings: Node): number | null {
  return ratings.value === null ? null : ratings.get("lastYear").get("positive").get("percentage").percent();
}

// Sellers outside the programme get null rather than { active: false }.
function readSuperSeller(superSeller: Node): boolean {
  return superSeller.value === null ? false : superSeller.get("active").bool();
}

function readCondition(parameters: Node): Condition | null {
  const stan = parameters.items().filter((p) => p.get("name").str() === "Stan");
  if (stan.length !== 1) return null;
  const values = stan[0]!.get("values").items();
  if (values.length !== 1) return null;
  return conditionFromLabel(values[0]!.get("valueLabel").str());
}

function readDelivery(groups: Node): { delivery: OfferDelivery[]; cheapestDomestic: Grosze | null } {
  const delivery: OfferDelivery[] = [];
  let cheapestDomestic: Grosze | null = null;
  for (const group of groups.items()) {
    if (group.get("abroad").bool() || group.get("countryCode").str() !== "PL") continue;
    const name = group.get("name").str();
    if (!Object.hasOwn(GROUPS, name)) group.get("name").fail("unknown delivery group");
    const method = GROUPS[name] ?? null;

    for (const m of group.get("deliveryMethods").items()) {
      if (m.get("personal").bool()) continue;
      const first = m.get("firstItemCost");
      const firstItem = first.get("price").money();
      expectNull(first.get("freeDeliveryLabel"));
      expectNull(m.get("freeDeliveryLabel"));
      cheapestDomestic = cheapestDomestic === null ? firstItem : Math.min(cheapestDomestic, firstItem);
      if (!method) continue;

      const next = m.get("nextItemCost");
      const nextItem = next.get("price").money();
      // Parcel pricing (optimizer parcelDelivery) relies on it; no snapshot has a dearer next unit.
      if (nextItem > firstItem) next.get("price").fail(`expected no more than the first unit, ${firstItem}`);
      const smartThreshold = readSmartThreshold(m);
      // With the first unit free with Smart, Allegro also shows a paid next unit as 0 with Smart.
      const nextDiscounted = next.get("discountedPrice");
      if (nextDiscounted.value !== null) {
        const d = nextDiscounted.money();
        if (d !== nextItem && !(d === 0 && smartThreshold === 0)) nextDiscounted.fail(`expected ${nextItem}`);
      }
      expectNull(next.get("freeDeliveryLabel"));

      delivery.push({
        method,
        carrier: m.get("name").str(),
        firstItem,
        nextItem,
        packageSize: m.get("packageSize").positiveInt(),
        smartThreshold,
        deliveryLabel: m.get("deliveryTimeLabel").value === null ? null : m.get("deliveryTimeLabel").str(),
      });
    }
  }
  return { delivery, cheapestDomestic };
}

// Allegro puts a no-break space before "zł".
const SMART_THRESHOLD = /^dla zakupu od (\d+)[\s ]zł$/;

function readSmartThreshold(method: Node): Grosze | null {
  const firstDiscounted = method.get("firstItemCost").get("discountedPrice");
  const v = method.value;
  if (typeof v !== "object" || v === null || !("discountedPrice" in v) || v.discountedPrice === null) {
    expectNull(firstDiscounted);
    return null;
  }
  const discounted = method.get("discountedPrice");
  if (discounted.get("icon").get("id").str() !== "FREEBOX") discounted.get("icon").fail("expected the Smart icon");
  const label = discounted.get("label").get("text");
  const info = discounted.get("additionalInfo");
  switch (label.str()) {
    case "za darmo z pakietem": {
      expectNull(firstDiscounted);
      const m = SMART_THRESHOLD.exec(info.get("text").str());
      if (!m) return info.get("text").fail('expected "dla zakupu od N zł"');
      return Number(m[1]) * 100;
    }
    // The offer's price already reaches the threshold, logged in or not:
    // Allegro hides the threshold and shows the first unit free with Smart.
    case "z pakietem":
      expectNull(info);
      if (firstDiscounted.money() !== 0) firstDiscounted.fail("expected the first unit free with Smart");
      return 0;
    default:
      return label.fail("expected free delivery with Smart");
  }
}

function readSmart(freebox: Node): boolean {
  if (freebox.value === null) return false;
  const icon = freebox.get("summary").get("icon").get("id");
  if (icon.str() !== "FREEBOX") icon.fail("expected the Smart icon");
  return true;
}

// "27,19 zł z dostawą", or "14 zł z dostawą" for whole zloty: Allegro's own price plus cheapest delivery,
// a check on our reading; "darmowa dostawa" when a carrier is free of charge.
const PRICE_WITH_DELIVERY = /^(\d{1,3}(?:[\s ]\d{3})*|\d+)(?:,(\d{2}))?[\s ]zł z dostawą$/;

function checkPriceWithDelivery(label: Node, price: Grosze, cheapestDomestic: Grosze | null): void {
  if (cheapestDomestic === null) {
    expectNull(label);
    return;
  }
  if (label.str() === "darmowa dostawa") {
    if (cheapestDomestic !== 0) label.fail("expected a carrier free of charge");
    return;
  }
  const m = PRICE_WITH_DELIVERY.exec(label.str());
  if (!m) return label.fail('expected "zł[,gr] zł z dostawą"');
  const shown = Number(m[1]!.replace(/\D/g, "")) * 100 + Number(m[2] ?? 0);
  if (shown !== price + cheapestDomestic) label.fail(`expected price + cheapest delivery = ${price + cheapestDomestic}`);
}

function expectNull(node: Node): void {
  if (node.value !== null) node.fail("expected null (no snapshot with a value yet)");
}

function numericId(node: Node): string {
  const id = node.str();
  if (!/^\d+$/.test(id)) node.fail("expected a numeric id");
  return id;
}
