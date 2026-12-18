// Entities from docs/PRD.md («Сущности»). Nothing here knows Allegro's formats.

/** Integer amount in grosze (1 zł = 100). Never a float. */
export type Grosze = number;

export type DeliveryMethod = "pickup" | "courier";
export const DELIVERY_METHODS: readonly DeliveryMethod[] = ["pickup", "courier"];

export type Condition = "new" | "used";

/** How a seller charges delivery for several items in one parcel. */
export type CombineRule = "max" | "sum" | "min" | "unknown";

/** F2: "exact" keeps the cart's own offer; "sameProduct" allows any offer of the product. */
export type SubstitutionRule = "exact" | "sameProduct";

export interface DeliveryOption {
  readonly method: DeliveryMethod;
  /** Shipping this offer alone: first unit plus next units × (qty − 1). */
  readonly price: Grosze;
  /** What the offer adds to a parcel whose first unit is another offer's: next-unit cost × qty. Never above `price`. */
  readonly addOn: Grosze;
  /** The carrier priced; null for a listing estimate, which knows only the cheapest price. */
  readonly carrier: string | null;
  /** Most units of this offer that fit one parcel of the carrier; null when not known. */
  readonly packageSize: number | null;
  readonly isSmartEligible: boolean;
}

export interface Offer {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly price: Grosze;
  readonly isSmart: boolean;
  /** null when Allegro's condition is not one we classify; only a pinned offer (rule "exact") can have it. */
  readonly condition: Condition | null;
  readonly stock: number;
  readonly deliveryOptions: readonly DeliveryOption[];
}

export interface Seller {
  readonly sellerId: string;
  readonly login: string;
  /** Share of positive ratings in percent; null for a seller nobody has rated yet. */
  readonly ratingPercent: number | null;
  readonly isSuperSeller: boolean;
  readonly deliveryCombineRule: CombineRule;
  /**
   * The seller's own free delivery: all its parcels are free once the goods
   * bought from it reach this sum. null when it has none or it is not known yet.
   */
  readonly freeDeliveryFrom: Grosze | null;
}

export interface CartItem {
  readonly productId: string;
  readonly offerIdOriginal: string;
  readonly qty: number;
  readonly substitutionRule: SubstitutionRule;
}

/** A line of the user's Allegro cart as it is now (F1). */
export interface CartLine {
  readonly offerId: string;
  readonly offerUrl: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: Grosze;
  readonly sellerId: string;
  readonly sellerLogin: string;
  readonly isSmart: boolean;
}

/** One seller's parcel in the current cart, priced by Allegro. */
export interface CartParcel {
  readonly sellerId: string;
  readonly offerIds: readonly string[];
  readonly goods: Grosze;
  /** The cheapest delivery Allegro offers for this parcel right now. */
  readonly delivery: Grosze;
  /**
   * Smart free-delivery progress; null when the parcel has no Smart benefit.
   * Allegro omits the threshold once it is reached.
   */
  readonly smart: { readonly threshold: Grosze | null; readonly reached: boolean } | null;
}

/** The current cart and Allegro's own totals: the baseline for savings (F9). */
export interface CurrentCart {
  readonly hasSmart: boolean;
  readonly lines: readonly CartLine[];
  readonly parcels: readonly CartParcel[];
  readonly goods: Grosze;
  readonly delivery: Grosze;
  readonly total: Grosze;
}

export interface Assignment {
  readonly itemIndex: number;
  readonly offerId: string;
  readonly method: DeliveryMethod;
}

/** One parcel: a "virtual seller" (seller × Smart part) shipped by one method. */
export interface Shipment {
  readonly sellerId: string;
  readonly smart: boolean;
  readonly method: DeliveryMethod;
  readonly itemIndices: readonly number[];
  readonly goods: Grosze;
  readonly delivery: Grosze;
  readonly smartReached: boolean;
  /** Free because the seller's own threshold is reached (Seller.freeDeliveryFrom). */
  readonly sellerFreeReached: boolean;
  /** How much more Smart goods would make delivery free; 0 when not applicable. */
  readonly missingToSmart: Grosze;
}

export interface Plan {
  readonly assignments: readonly Assignment[];
  readonly shipments: readonly Shipment[];
  readonly goods: Grosze;
  readonly delivery: Grosze;
  readonly total: Grosze;
}

export function assertGrosze(value: number, what: string): Grosze {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${what} must be a non-negative integer amount in grosze, got ${value}`);
  }
  return value;
}
