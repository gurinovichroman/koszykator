import { addDays, daysBetween, isoDate, weekday, type IsoDate } from "../../domain/dates.js";
import { AllegroFormatError } from "./json.js";

// Allegro's own words when a carrier gives no date before checkout.
const NO_DATE = "przewidywany czas dostawy sprawdzisz w kolejnym kroku";

const WEEKDAY_ABBR: Readonly<Record<string, number>> = { niedz: 0, pon: 1, wt: 2, śr: 3, czw: 4, pt: 5, sob: 6 };
// Weekday names as in "w poniedziałek", "we wtorek".
const WEEKDAY_LOCATIVE: Readonly<Record<string, number>> = {
  niedzielę: 0,
  poniedziałek: 1,
  wtorek: 2,
  środę: 3,
  czwartek: 4,
  piątek: 5,
  sobotę: 6,
};
const MONTH_ABBR: Readonly<Record<string, number>> = {
  sty: 1, lut: 2, mar: 3, kwi: 4, maj: 5, cze: 6, lip: 7, sie: 8, wrz: 9, paź: 10, lis: 11, gru: 12,
};

const DATE = /^(\p{L}+)\. (\d{1,2}) (\p{L}+)\.?$/u;
const IN_DAYS = /^za (\d{1,3})(?: - (\d{1,3}))? dni$/;
const ON_WEEKDAY = /^we? (\p{L}+)$/u;
const BEFORE_EVENT = /^przed [^()]+ \(([^()]+)\)$/;

/**
 * The latest day a delivery-time label promises, read on `today` (Polish time).
 * Labels come from the all-offers list ("dostawa jutro – kup do 18:20",
 * "przed świętami (sob. 19 gru.)") and from an offer page's carriers
 * ("kup do 14:50 - jutro w punkcie", "czw. 26 lis. - pt. 27 lis. u Ciebie",
 * "za 8 - 10 dni u Ciebie"). A range counts by its end. null when Allegro
 * gives no date before checkout. The "kup do" hour is ignored: the date is
 * the one Allegro shows when the page is read.
 */
export function latestDeliveryDate(label: string, today: IsoDate): IsoDate | null {
  const fail = (): never => {
    throw new AllegroFormatError("deliveryTime", `unknown delivery time "${label}"`);
  };
  let s = label.replace(/[\s\u00a0]+/g, " ").replace(/[–—]/g, "-").trim();
  if (s === NO_DATE) return null;
  s = s
    .replace(/^dostawa /, "")
    .replace(/^kup do \d{1,2}:\d{2} - /, "")
    .replace(/ - kup do \d{1,2}:\d{2}$/, "")
    .replace(/ (w punkcie|u Ciebie)$/, "");
  s = BEFORE_EVENT.exec(s)?.[1] ?? s;

  if (s === "jutro") return addDays(today, 1);
  if (s === "pojutrze") return addDays(today, 2);
  const inDays = IN_DAYS.exec(s);
  if (inDays) return addDays(today, Number(inDays[2] ?? inDays[1]));
  const onWeekday = ON_WEEKDAY.exec(s);
  if (onWeekday) {
    const target = WEEKDAY_LOCATIVE[onWeekday[1]!];
    if (target === undefined) return fail();
    return addDays(today, (target - weekday(today) + 7) % 7 || 7);
  }
  const parts = s.split(" - ");
  if (parts.length > 2) return fail();
  const dates = parts.map((p) => calendarDate(p, today) ?? fail());
  if (dates.length === 2 && dates[1]! < dates[0]!) return fail();
  return dates[dates.length - 1]!;
}

/** "sob. 19 gru." in the year that puts it nearest to today; null unless the weekday matches. */
function calendarDate(text: string, today: IsoDate): IsoDate | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const wd = WEEKDAY_ABBR[m[1]!];
  const month = MONTH_ABBR[m[3]!];
  if (wd === undefined || month === undefined) return null;
  const year = Number(today.slice(0, 4));
  const nearest = [year - 1, year, year + 1]
    .map((y) => isoDate(y, month, Number(m[2])))
    .filter((d): d is IsoDate => d !== null)
    .sort((a, b) => Math.abs(daysBetween(today, a)) - Math.abs(daysBetween(today, b)))[0];
  return nearest !== undefined && weekday(nearest) === wd ? nearest : null;
}
