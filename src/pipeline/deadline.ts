import { latestDeliveryDate } from "../adapter/allegro/delivery-time.js";
import { readFrom } from "../adapter/allegro/json.js";
import { offerPageUrl, type OfferDelivery } from "../adapter/allegro/offer.js";
import type { IsoDate } from "../domain/dates.js";

/** F3: every parcel must arrive by `by`; relative delivery times count from `today`. */
export interface Deadline {
  readonly by: IsoDate;
  readonly today: IsoDate;
}

export function deadlineOf(deliverBy: IsoDate | null, today: IsoDate): Deadline | null {
  return deliverBy === null ? null : { by: deliverBy, today };
}

/** Whether the carrier promises delivery by the deadline. A carrier without a date cannot promise it. */
export function carrierArrives(carrier: OfferDelivery, offerId: string, deadline: Deadline): boolean {
  const label = carrier.deliveryLabel;
  if (label === null) return false;
  const date = readFrom(offerPageUrl(offerId), () => latestDeliveryDate(label, deadline.today));
  return date !== null && date <= deadline.by;
}
