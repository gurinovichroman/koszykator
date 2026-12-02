/**
 * The seller's offers on Allegro. Offer pages link to the same path with a
 * category appended (facade.seller.categoryListing); without it, all categories.
 */
export function sellerOffersUrl(login: string): string {
  return `https://allegro.pl/uzytkownik/${encodeURIComponent(login)}`;
}
