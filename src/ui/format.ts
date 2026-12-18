import type { IsoDate } from "../domain/dates.js";
import type { Grosze } from "../domain/types.js";
import { t, type MessageKey } from "./i18n.js";
import { formatZloty } from "./money.js";

export function zl(grosze: Grosze): string {
  return `${formatZloty(grosze)} zł`;
}

const PARCELS: Record<Intl.LDMLPluralRule, MessageKey> = {
  zero: "parcelsOther",
  one: "parcelsOne",
  two: "parcelsOther",
  few: "parcelsFew",
  many: "parcelsMany",
  other: "parcelsOther",
};

/** "1 przesyłka", "2 przesyłki", "5 przesyłek" in the UI language. */
export function parcels(count: number): string {
  const rule = new Intl.PluralRules(chrome.i18n.getUILanguage()).select(count);
  return t(PARCELS[rule], String(count));
}

/** "pt., 18 gru" in the UI language. */
export function shortDate(date: IsoDate): string {
  return new Intl.DateTimeFormat(chrome.i18n.getUILanguage(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}
