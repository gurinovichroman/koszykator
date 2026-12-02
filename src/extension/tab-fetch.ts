import type { FetchFn } from "../net/queue.js";
import type { FetchReply, FetchRequest } from "./messages.js";

/** The cart tab has no content script: it was open before the extension was installed or updated. */
export class CartPageUnreachableError extends Error {
  constructor(cause: unknown) {
    super(`The cart page did not answer: ${String(cause)}`);
    this.name = "CartPageUnreachableError";
  }
}

/** Fetches through the content script of the given cart tab. */
export function fetchThroughTab(tabId: number): FetchFn {
  return async (url) => {
    const request: FetchRequest = { kind: "koszykator/fetch", url };
    let reply: FetchReply | undefined;
    try {
      reply = (await chrome.tabs.sendMessage(tabId, request)) as FetchReply | undefined;
    } catch (e) {
      throw new CartPageUnreachableError(e);
    }
    if (!reply) throw new CartPageUnreachableError("no reply");
    if (!reply.ok) throw new Error(reply.error);
    const { text } = reply;
    return { url: reply.url, status: reply.status, text: async () => text };
  };
}
