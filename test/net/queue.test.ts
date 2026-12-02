import { describe, expect, it } from "vitest";
import { detectAllegroBlock } from "../../src/adapter/allegro/blocking.js";
import {
  BlockedError,
  BudgetExhaustedError,
  ForbiddenHostError,
  RequestQueue,
  type FetchFn,
} from "../../src/net/queue.js";

function harness(responses: Record<string, { status?: number; body?: string }> = {}, budget = 10) {
  let clock = 0;
  const starts: number[] = [];
  const requested: string[] = [];
  const fetch: FetchFn = async (url) => {
    starts.push(clock);
    requested.push(url);
    const r = responses[url] ?? {};
    return new Response(r.body ?? "<html></html>", { status: r.status ?? 200 });
  };
  const queue = new RequestQueue({
    minIntervalMs: 500,
    budget,
    fetch,
    detectBlock: detectAllegroBlock,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  return { queue, starts, requested };
}

describe("RequestQueue", () => {
  it("spaces requests by the minimum interval even when enqueued at once", async () => {
    const { queue, starts } = harness();
    await Promise.all([1, 2, 3].map((n) => queue.get(`https://allegro.pl/oferta/${n}`)));
    expect(starts).toEqual([0, 500, 1000]);
  });

  it("refuses any host other than allegro.pl", async () => {
    const { queue, requested } = harness();
    await expect(queue.get("https://evil.example/allegro.pl")).rejects.toBeInstanceOf(ForbiddenHostError);
    await expect(queue.get("https://allegro.pl.evil.example/")).rejects.toBeInstanceOf(ForbiddenHostError);
    await expect(queue.get("http://allegro.pl/")).rejects.toBeInstanceOf(ForbiddenHostError);
    await expect(queue.get("https://edge.allegro.pl/x")).resolves.toMatchObject({ status: 200 });
    expect(requested).toEqual(["https://edge.allegro.pl/x"]);
  });

  it("stops for good after a 403 and rejects everything still queued", async () => {
    const { queue, requested } = harness({ "https://allegro.pl/b": { status: 403 } });
    const results = await Promise.allSettled(
      ["a", "b", "c"].map((p) => queue.get(`https://allegro.pl/${p}`)),
    );
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "rejected"]);
    expect((results[2] as PromiseRejectedResult).reason).toBeInstanceOf(BlockedError);
    await expect(queue.get("https://allegro.pl/d")).rejects.toBeInstanceOf(BlockedError);
    expect(requested).toEqual(["https://allegro.pl/a", "https://allegro.pl/b"]);
  });

  it("stops on a captcha page served with status 200", async () => {
    const { queue } = harness({
      "https://allegro.pl/a": { body: '<script src="https://geo.captcha-delivery.com/captcha/"></script>' },
    });
    await expect(queue.get("https://allegro.pl/a")).rejects.toMatchObject({ reason: "captcha:captcha-delivery.com" });
    expect(queue.blocked).not.toBeNull();
  });

  it("enforces the request budget", async () => {
    const { queue } = harness({}, 2);
    await queue.get("https://allegro.pl/1");
    await queue.get("https://allegro.pl/2");
    await expect(queue.get("https://allegro.pl/3")).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(queue.requestsUsed).toBe(2);
  });
});
