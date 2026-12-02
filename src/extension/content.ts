// Runs on allegro.pl/koszyk. Performs the side panel's requests from the cart
// page itself, so they carry the page's cookies and look like the page's own
// (PRD «Архитектура»). Pacing and budget are the panel's RequestQueue.

import { assertAllegroUrl } from "../net/queue.js";
import { isFetchRequest, type FetchReply } from "./messages.js";

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (reply: FetchReply) => void) => {
  if (sender.id !== chrome.runtime.id || !isFetchRequest(message)) return false;
  try {
    assertAllegroUrl(message.url);
  } catch (e) {
    sendResponse({ ok: false, error: String(e) });
    return false;
  }
  fetch(message.url, { credentials: "include", redirect: "follow" })
    .then(async (r) => sendResponse({ ok: true, url: r.url, status: r.status, text: await r.text() }))
    .catch((e: unknown) => sendResponse({ ok: false, error: String(e) }));
  return true; // the reply comes asynchronously
});
