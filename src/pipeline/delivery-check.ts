import { DELIVERY_METHODS, type Grosze } from "../domain/types.js";
import { parcelDelivery, type OptimizerSettings, type ParcelMember } from "../optimizer/problem.js";
import type { LoadedCart } from "./cart.js";
import { deliveryOptions } from "./verify.js";

export class DeliveryRuleError extends Error {
  constructor(
    readonly sellerLogin: string,
    readonly ours: Grosze,
    readonly allegro: Grosze,
  ) {
    super(`Allegro charges ${allegro} grosze to deliver the cart's parcel from ${sellerLogin}, our pricing gives ${ours}`);
    this.name = "DeliveryRuleError";
  }
}

/**
 * The cart is the one place where Allegro's own price for a parcel is known.
 * Each paid parcel of the current cart is priced the way plans price parcels
 * (optimizer parcelDelivery, rule "unknown"), by the cheapest method and
 * carriers, as Allegro quotes it. If that comes out cheaper than Allegro's
 * price, plans could promise totals Allegro will not charge, so this throws.
 * Coming out dearer is allowed: Allegro may quote a way we do not model, such
 * as personal pickup.
 */
export function checkCartDelivery(loaded: LoadedCart, settings: OptimizerSettings): void {
  for (const parcel of loaded.cart.parcels) {
    if (parcel.delivery === 0) continue;
    const lines = parcel.offerIds.map((offerId) => {
      const line = loaded.cart.lines.find((l) => l.offerId === offerId);
      const page = loaded.offerPages.get(offerId);
      if (!line || !page) throw new Error(`Cart parcel offer ${offerId} has no cart line or offer page`);
      return { line, page };
    });

    let ours = Infinity;
    for (const method of DELIVERY_METHODS) {
      const options = lines.map(({ line, page }) =>
        deliveryOptions(page, line.qty, settings)
          .filter((o) => o.method === method)
          .map(
            (o): ParcelMember => ({
              deliveryPrice: o.price,
              deliveryAddOn: o.addOn,
              carrier: o.carrier,
              packageSize: o.packageSize,
              units: line.qty,
            }),
          ),
      );
      for (const members of combinations(options)) ours = Math.min(ours, parcelDelivery("unknown", members));
    }
    if (ours < parcel.delivery) throw new DeliveryRuleError(lines[0]!.line.sellerLogin, ours, parcel.delivery);
  }
}

/** One option per line, every way; none when a line has no option. */
function* combinations<T>(options: readonly (readonly T[])[], picked: T[] = []): Generator<T[]> {
  if (picked.length === options.length) {
    yield [...picked];
    return;
  }
  for (const option of options[picked.length]!) {
    picked.push(option);
    yield* combinations(options, picked);
    picked.pop();
  }
}
