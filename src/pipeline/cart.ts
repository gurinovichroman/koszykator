import { readFrom } from "../adapter/allegro/json.js";
import { parseCartPage } from "../adapter/allegro/cart.js";
import { parseOfferPage, type OfferPage } from "../adapter/allegro/offer.js";
import type { CartItem, CurrentCart } from "../domain/types.js";
import type { RequestQueue } from "../net/queue.js";

export interface LoadedCart {
  readonly cart: CurrentCart;
  readonly items: readonly CartItem[];
  /** productId → the product's all-offers page. */
  readonly listingUrls: ReadonlyMap<string, string>;
  /** offerId → the cart offer's own page, already fetched, so its prices need no second request. */
  readonly offerPages: ReadonlyMap<string, OfferPage>;
}

/**
 * F1: the current cart plus one CartItem per line. Product ids are not in the
 * cart data, so each line costs one offer-page request through the queue.
 * Lines whose offer is in `pinned` keep that offer (F2 rule "exact"); the
 * others take the default "same product from any seller" (PRD, main scenario step 3).
 */
export async function loadCart(cartHtml: string, queue: RequestQueue, pinned: ReadonlySet<string> = new Set()): Promise<LoadedCart> {
  const cart = parseCartPage(cartHtml);
  const items: CartItem[] = [];
  const listingUrls = new Map<string, string>();
  const offerPages = new Map<string, OfferPage>();
  for (const line of cart.lines) {
    const page = await queue.get(line.offerUrl);
    if (page.status !== 200) throw new Error(`Offer page ${line.offerUrl} answered ${page.status}`);
    const offer = readFrom(line.offerUrl, () => parseOfferPage(page.text));
    if (offer.offerId !== line.offerId) {
      throw new Error(`Offer page ${line.offerUrl} describes offer ${offer.offerId}, expected ${line.offerId}`);
    }
    items.push({
      productId: offer.productId,
      offerIdOriginal: offer.offerId,
      qty: line.qty,
      substitutionRule: pinned.has(offer.offerId) ? "exact" : "sameProduct",
    });
    listingUrls.set(offer.productId, offer.listingUrl);
    offerPages.set(offer.offerId, offer);
  }
  return { cart, items, listingUrls, offerPages };
}
