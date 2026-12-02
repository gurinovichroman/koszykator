import type { Grosze } from "../domain/types.js";

/** "45", "45,5", "45.50" or "45,50 zł" → 4550; null if it is not an amount. */
export function parseZloty(text: string): Grosze | null {
  const m = /^\s*(\d{1,6})(?:[.,](\d{1,2}))?\s*(?:zł)?\s*$/i.exec(text);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** 4550 → "45,50", the way Allegro writes prices. */
export function formatZloty(grosze: Grosze): string {
  const abs = Math.abs(grosze);
  return `${grosze < 0 ? "-" : ""}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}
