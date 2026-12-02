import type { CartLine, CartParcel, CurrentCart } from "../../domain/types.js";
import { findJsonBlock, jsonBlocks, Node } from "./json.js";
import { SALE_UNITS } from "./offer.js";

export const CART_URL = "https://allegro.pl/koszyk";

/** Whether a tab shows the cart, where the extension's content script runs. */
export function isCartUrl(url: string): boolean {
  return url === CART_URL || url.startsWith(`${CART_URL}?`) || url.startsWith(`${CART_URL}#`) || url.startsWith(`${CART_URL}/`);
}

/**
 * Reads the cart page (allegro.pl/koszyk). Only shapes seen in saved snapshots
 * are accepted; anything else throws AllegroFormatError. Allegro's own totals
 * are cross-checked against the lines so a misread price cannot slip through.
 */
export function parseCartPage(html: string): CurrentCart {
  const root = findJsonBlock(html, "cartData").get("cartData");
  const cart = root.get("cart");
  const benefits = new Map(root.get("benefits").get("individual").entries());

  const lines: CartLine[] = [];
  const parcels: CartParcel[] = [];
  for (const order of cart.get("orders").items()) {
    const sellers = order.get("sections").items().flatMap((s) => s.get("sellers").items());
    if (sellers.length !== 1) order.get("sections").fail("expected exactly one seller per parcel");
    const seller = sellers[0]!;
    const sellerId = seller.get("id").str();
    const sellerLogin = seller.get("login").str();

    const parcelLines = seller.get("items").items().map((item) => readLine(item, sellerId, sellerLogin));
    const goods = sum(parcelLines.map((l) => l.unitPrice * l.qty));
    expectEqual(order.get("prices").get("price"), goods);

    const minPrice = order.get("shipment").get("minPrice");
    const delivery = minPrice.money();
    const smart = readSmart(benefits.get(sellerId));
    if (smart?.reached && delivery !== 0) minPrice.fail("expected free delivery once Smart is reached");

    lines.push(...parcelLines);
    parcels.push({ sellerId, offerIds: parcelLines.map((l) => l.offerId), goods, delivery, smart });
  }

  const prices = cart.get("prices");
  const goods = sum(parcels.map((p) => p.goods));
  const delivery = sum(parcels.map((p) => p.delivery));
  expectEqual(prices.get("total"), goods);
  expectEqual(prices.get("shipment").get("totalMin"), delivery);

  return {
    hasSmart: cart.get("owner").get("smartSubscriptionActive").bool(),
    lines,
    parcels,
    goods,
    delivery,
    total: goods + delivery,
  };
}

/**
 * The cart data block alone, with the account id zeroed: the part of the cart
 * page needed for a test snapshot, without the rest of the page (address,
 * name). Null when it cannot be cut out safely.
 */
export function cartSnapshot(html: string): string | null {
  const blocks = jsonBlocks(html, "cartData");
  if (blocks.length !== 1) return null;
  const { tag, value } = blocks[0]!;
  try {
    const ownerId = new Node(value, "$").get("cartData").get("cart").get("owner").get("id").str();
    return tag.split(ownerId).join("0".repeat(ownerId.length));
  } catch {
    return null;
  }
}

function readLine(item: Node, sellerId: string, sellerLogin: string): CartLine {
  if (!item.get("selected").bool()) item.get("selected").fail("unselected cart items are not supported yet");
  if (!item.get("available").get("status").bool()) item.get("available").fail("unavailable cart items are not supported yet");
  const quantity = item.get("quantity");
  if (!SALE_UNITS.has(quantity.get("type").str())) quantity.get("type").fail("expected UNIT or SET");
  const qty = quantity.get("selected").positiveInt();

  const offers = item.get("offers").items();
  if (offers.length !== 1) item.get("offers").fail("bundles of several offers are not supported yet");
  const offer = offers[0]!;
  const unitPrice = item.get("prices").get("unitPrice").money();
  expectEqual(offer.get("unitPrice"), unitPrice);
  expectEqual(item.get("prices").get("totalPrice"), unitPrice * qty);

  return {
    offerId: offer.get("id").str(),
    offerUrl: offer.get("url").str(),
    name: offer.get("name").str(),
    qty,
    unitPrice,
    sellerId,
    sellerLogin,
    isSmart: offer.get("freebox").bool(),
  };
}

function readSmart(benefits: Node | undefined): CartParcel["smart"] {
  if (!benefits) return null;
  const freebox = benefits
    .get("benefits")
    .items()
    .filter((b) => b.get("type").str() === "DELIVERY_FREEBOX");
  if (freebox.length === 0) return null;
  if (freebox.length > 1) benefits.fail("expected at most one DELIVERY_FREEBOX benefit");
  const b = freebox[0]!;
  const reached = b.get("achieved").bool();
  const target = b.get("target");
  if (target.value === null) {
    if (!reached) target.fail("expected a threshold while Smart is not reached");
    return { threshold: null, reached };
  }
  return { threshold: target.money(), reached };
}

function expectEqual(node: Node, expected: number): void {
  if (node.money() !== expected) node.fail(`expected ${expected} grosze from the lines`);
}

function sum(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
