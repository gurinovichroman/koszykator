import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchReply } from "../../src/extension/messages.js";
import { CartPageUnreachableError, fetchThroughTab } from "../../src/extension/tab-fetch.js";

type Listener = (message: unknown, sender: { id?: string }, reply: (r: FetchReply) => void) => boolean;

describe("content script", () => {
  let listener: Listener;
  const pageFetch = vi.fn(async (url: string) => ({ url: `${url}-final`, status: 200, text: async () => "<html>ok</html>" }));

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal("chrome", { runtime: { id: "ext", onMessage: { addListener: (l: Listener) => (listener = l) } } });
    vi.stubGlobal("fetch", pageFetch);
    await import("../../src/extension/content.js");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    pageFetch.mockClear();
  });

  const ask = (message: unknown, senderId = "ext") =>
    new Promise<FetchReply | "ignored">((resolve) => {
      const async = listener(message, { id: senderId }, resolve);
      if (!async) setTimeout(() => resolve("ignored"), 0);
    });

  it("fetches an allegro.pl page with the page's cookies", async () => {
    expect(await ask({ kind: "koszykator/fetch", url: "https://allegro.pl/oferta/1" })).toEqual({
      ok: true,
      url: "https://allegro.pl/oferta/1-final",
      status: 200,
      text: "<html>ok</html>",
    });
    expect(pageFetch).toHaveBeenCalledWith("https://allegro.pl/oferta/1", { credentials: "include", redirect: "follow" });
  });

  it("refuses any other host", async () => {
    expect(await ask({ kind: "koszykator/fetch", url: "https://evil.example/" })).toMatchObject({ ok: false });
    expect(pageFetch).not.toHaveBeenCalled();
  });

  it("ignores messages from other extensions and unknown messages", async () => {
    expect(await ask({ kind: "koszykator/fetch", url: "https://allegro.pl/" }, "other")).toBe("ignored");
    expect(await ask({ kind: "something-else" })).toBe("ignored");
    expect(pageFetch).not.toHaveBeenCalled();
  });
});

describe("fetchThroughTab", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns the page the content script fetched", async () => {
    const sendMessage = vi.fn(async () => ({ ok: true, url: "https://allegro.pl/koszyk", status: 200, text: "cart" }));
    vi.stubGlobal("chrome", { tabs: { sendMessage } });
    const response = await fetchThroughTab(7)("https://allegro.pl/koszyk", {});
    expect(sendMessage).toHaveBeenCalledWith(7, { kind: "koszykator/fetch", url: "https://allegro.pl/koszyk" });
    expect([response.url, response.status, await response.text()]).toEqual(["https://allegro.pl/koszyk", 200, "cart"]);
  });

  it("tells when the cart tab has no content script", async () => {
    vi.stubGlobal("chrome", { tabs: { sendMessage: async () => Promise.reject(new Error("Receiving end does not exist")) } });
    await expect(fetchThroughTab(7)("https://allegro.pl/koszyk", {})).rejects.toBeInstanceOf(CartPageUnreachableError);
  });

  it("passes on a failed fetch", async () => {
    vi.stubGlobal("chrome", { tabs: { sendMessage: async () => ({ ok: false, error: "TypeError: Failed to fetch" }) } });
    await expect(fetchThroughTab(7)("https://allegro.pl/koszyk", {})).rejects.toThrow("Failed to fetch");
  });
});
