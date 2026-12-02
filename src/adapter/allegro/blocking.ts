import type { FetchedPage } from "../../net/queue.js";

// Markers of a captcha interstitial. Not yet confirmed against a saved Allegro
// captcha page: replace with snapshot-backed markers once one is captured.
const CAPTCHA_MARKERS = ["captcha-delivery.com", "g-recaptcha", "h-captcha"];

export function detectAllegroBlock(page: FetchedPage): string | null {
  if (page.status === 403) return "http-403";
  if (page.status === 429) return "http-429";
  const marker = CAPTCHA_MARKERS.find((m) => page.text.includes(m));
  return marker ? `captcha:${marker}` : null;
}
