import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { AllegroFormatError } from "../../src/adapter/allegro/json.js";
import { buildErrorReport, REPORT_URL, RunTrace, sendErrorReport, traceOf, withTrace } from "../../src/extension/error-report.js";
import type { FetchFn } from "../../src/net/queue.js";
import { DEFAULT_SETTINGS } from "../../src/settings/settings.js";

const CART = "https://allegro.pl/koszyk";
const OWNER = "48151623";
const cartHtml =
  `<html><body><p>Jan Kowalski, ul. Prosta 1</p>` +
  `<script type="application/json">{"cartData":{"cart":{"owner":{"id":"${OWNER}"},"groups":[{"offerId":"111"}]}}}</script>` +
  `</body></html>`;

/** Answers every URL with a page naming it; `/fail` URLs throw before Allegro answers. */
const fakeFetch: FetchFn = async (url) => {
  if (url.endsWith("/fail")) throw new Error("network down");
  return { url: url.endsWith("/redirect") ? `${url}-to` : url, status: 200, text: async () => (url === CART ? cartHtml : `<html>${url}</html>`) };
};

const context = { extensionVersion: "1.2.3", userAgent: "Chrome", language: "pl", now: new Date("2026-12-18T10:20:30.456Z") };

async function traced(urls: string[], keepPages = 20) {
  const trace = new RunTrace(keepPages, () => 0);
  const fetch = trace.wrap(fakeFetch);
  for (const url of urls) await fetch(url, {}).catch(() => {});
  return trace;
}

function failWith<T extends Error>(trace: RunTrace, error: T): Promise<T> {
  return withTrace(trace, Promise.reject(error)).catch((e: T) => e);
}

describe("RunTrace", () => {
  it("logs every request and passes the page through", async () => {
    const trace = new RunTrace(20, () => 0);
    const response = await trace.wrap(fakeFetch)("https://allegro.pl/oferta/1/redirect", {});
    expect(await response.text()).toBe("<html>https://allegro.pl/oferta/1/redirect</html>");
    await trace.wrap(fakeFetch)("https://allegro.pl/fail", {}).catch(() => {});
    expect(trace.requests).toEqual([
      { url: "https://allegro.pl/oferta/1/redirect", finalUrl: "https://allegro.pl/oferta/1/redirect-to", status: 200, ms: 0 },
      { url: "https://allegro.pl/fail", ms: 0, error: "Error: network down" },
    ]);
  });

  it("keeps the cart and only the last pages besides it", async () => {
    const trace = await traced([CART, "https://allegro.pl/oferta/1", "https://allegro.pl/oferta/2", "https://allegro.pl/oferta/3"], 2);
    expect(trace.cartPage()).toBe(cartHtml);
    expect(trace.otherPages().map((p) => p.url)).toEqual(["https://allegro.pl/oferta/2", "https://allegro.pl/oferta/3"]);
  });
});

describe("withTrace", () => {
  it("ties a failure to the run it came from", async () => {
    const trace = await traced([CART]);
    const error = await failWith(trace, new Error("boom"));
    expect(traceOf(error)).toBe(trace);
    expect(traceOf(new Error("other"))).toBeUndefined();
  });
});

describe("buildErrorReport", () => {
  it("carries the page that did not parse and not the cart", async () => {
    const trace = await traced([CART, "https://allegro.pl/oferta/1", "https://allegro.pl/oferta/2"]);
    const error = await failWith(trace, new AllegroFormatError("$.offer.price", "expected an amount", "https://allegro.pl/oferta/1"));
    const report = buildErrorReport(error, { ...DEFAULT_SETTINGS, pinnedOffers: ["111", "222"] }, context);
    expect(report.pages).toEqual([{ url: "https://allegro.pl/oferta/1", html: "<html>https://allegro.pl/oferta/1</html>" }]);
    expect(report.cartData).toBeNull();
    expect(report.error).toMatchObject({
      name: "AllegroFormatError",
      fields: { path: "$.offer.price", detail: "expected an amount", source: "https://allegro.pl/oferta/1" },
    });
    expect(report.settings.pinnedOffers).toBe(2);
    expect(report.error.fields).not.toHaveProperty("name");
    expect(report.requests).toHaveLength(3);
    expect(report).toMatchObject({ extensionVersion: "1.2.3", createdAt: "2026-12-18T10:20:30.456Z", language: "pl" });
  });

  it("carries only the cart's data block, without the account id, when the cart did not parse", async () => {
    const trace = await traced([CART]);
    const error = await failWith(trace, new AllegroFormatError("$.cartData.cart.groups[0]", "unselected cart items are not supported yet"));
    const report = buildErrorReport(error, DEFAULT_SETTINGS, context);
    expect(report.cartData).toContain('"offerId":"111"');
    expect(report.cartData).not.toContain(OWNER);
    expect(JSON.stringify(report)).not.toContain("Kowalski");
    expect(report.pages).toEqual([]);
  });

  it("carries the cart data and the pages read so far for other failures", async () => {
    const trace = await traced([CART, "https://allegro.pl/oferta/1"]);
    const cause = new TypeError("x is undefined");
    const error = await failWith(trace, Object.assign(new Error("Allegro charges more", { cause }), { name: "DeliveryRuleError", sellerLogin: "sklep_a" }));
    const report = buildErrorReport(error, DEFAULT_SETTINGS, context);
    expect(report.cartData).not.toBeNull();
    expect(report.pages.map((p) => p.url)).toEqual(["https://allegro.pl/oferta/1"]);
    expect(report.error).toMatchObject({ name: "DeliveryRuleError", fields: { sellerLogin: "sklep_a" }, cause: { name: "TypeError" } });
    expect(JSON.stringify(report)).not.toContain(OWNER);
  });

  it("still reports an error from outside a run", () => {
    const report = buildErrorReport("weird", DEFAULT_SETTINGS, context);
    expect(report).toMatchObject({ error: { name: "string", message: "weird" }, requests: [], pages: [], cartData: null, comment: "" });
  });

  it("keeps the user's comment, trimmed and within the server's limit", () => {
    expect(buildErrorReport("x", DEFAULT_SETTINGS, context, "  clicked twice \n").comment).toBe("clicked twice");
    expect(buildErrorReport("x", DEFAULT_SETTINGS, context, "a".repeat(3000)).comment).toHaveLength(2000);
  });
});

describe("sendErrorReport", () => {
  const report = buildErrorReport(new Error("boom"), DEFAULT_SETTINGS, context, "hi");

  it("posts the report gzipped, without cookies", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 201 }));
    await sendErrorReport(report, fetch);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(REPORT_URL);
    expect(init).toMatchObject({ method: "POST", credentials: "omit", headers: { "Content-Type": "application/gzip" } });
    expect(JSON.parse(gunzipSync(Buffer.from(init.body as ArrayBuffer)).toString("utf8"))).toEqual(report);
  });

  it("fails unless the server kept the report", async () => {
    await expect(sendErrorReport(report, async () => new Response("{}", { status: 429 }))).rejects.toThrow("429");
  });
});
