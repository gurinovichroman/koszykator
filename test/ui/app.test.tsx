// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentCart, Plan, Seller } from "../../src/domain/types.js";
import { AllegroFormatError } from "../../src/adapter/allegro/json.js";
import { BlockedError } from "../../src/net/queue.js";
import { InfeasibleError } from "../../src/optimizer/index.js";
import { NoOffersError, type OptimizeResult, type Progress } from "../../src/pipeline/optimize.js";
import { DEFAULT_SETTINGS } from "../../src/settings/settings.js";
import { App, type AppDeps } from "../../src/ui/app.js";
import { fakeChrome } from "./fake-chrome.js";

const cart: CurrentCart = {
  hasSmart: true,
  lines: [
    { offerId: "111", offerUrl: "https://allegro.pl/oferta/a-111", name: "Pasta A", qty: 1, unitPrice: 1500, sellerId: "1", sellerLogin: "sklep_a", isSmart: true },
    { offerId: "222", offerUrl: "https://allegro.pl/oferta/b-222", name: "Pasta B", qty: 1, unitPrice: 1500, sellerId: "2", sellerLogin: "sklep_b", isSmart: true },
  ],
  parcels: [
    { sellerId: "1", offerIds: ["111"], goods: 1500, delivery: 1000, smart: { threshold: 4500, reached: false } },
    { sellerId: "2", offerIds: ["222"], goods: 1500, delivery: 1000, smart: { threshold: 4500, reached: false } },
  ],
  goods: 3000,
  delivery: 2000,
  total: 5000,
};

function plan(total: number, offerIds: [string, string], smartReached: boolean): Plan {
  return {
    assignments: offerIds.map((offerId, itemIndex) => ({ itemIndex, offerId, method: "pickup" as const })),
    shipments: [
      {
        sellerId: "1",
        smart: true,
        method: "pickup",
        itemIndices: [0, 1],
        goods: total - (smartReached ? 0 : 1049),
        delivery: smartReached ? 0 : 1049,
        smartReached,
        sellerFreeReached: false,
        missingToSmart: smartReached ? 0 : 1300,
      },
    ],
    goods: total - (smartReached ? 0 : 1049),
    delivery: smartReached ? 0 : 1049,
    total,
  };
}

const sellers = new Map<string, Seller>([
  ["1", { sellerId: "1", login: "sklep_a", ratingPercent: 99.5, isSuperSeller: true, deliveryCombineRule: "unknown", freeDeliveryFrom: null }],
]);

const result: OptimizeResult = {
  cart,
  variants: [
    { kind: "cheapest", provenOptimal: true, plan: plan(3200, ["111", "333"], false) },
    { kind: "balanced", provenOptimal: true, plan: plan(4600, ["111", "444"], true) },
  ],
  sellers,
  cartIssues: new Map(),
  unitPrices: new Map([["111", 1500], ["333", 1400], ["444", 1600]]),
};

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("chrome", fakeChrome("pl"));
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  vi.unstubAllGlobals();
});

/** The app with a controllable optimization run; the cart reads as `cart` unless `readCart` says otherwise. */
async function mount(readCart: () => Promise<CurrentCart> = async () => cart) {
  let finish!: (r: OptimizeResult) => void;
  let fail!: (e: unknown) => void;
  let report!: (p: Progress) => void;
  const stop = vi.fn();
  const deps: AppDeps = {
    loadSettings: async () => DEFAULT_SETTINGS,
    saveSettings: vi.fn(async () => {}),
    readCart: vi.fn(readCart),
    openTabs: vi.fn(),
    reportError: vi.fn(async () => {}),
    start: vi.fn((_, onProgress) => {
      report = onProgress;
      return { done: new Promise<OptimizeResult>((res, rej) => ((finish = res), (fail = rej))), stop };
    }),
  };
  await act(async () => render(<App deps={deps} />, root));
  const click = async (text: string) => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
    if (!button) throw new Error(`No button "${text}" in: ${root.textContent}`);
    await act(async () => button.click());
  };
  return {
    deps,
    stop,
    click,
    progress: (p: Progress) => act(() => report(p)),
    finish: (r: OptimizeResult) => act(async () => finish(r)),
    fail: (e: unknown) => act(async () => fail(e)),
  };
}

describe("App", () => {
  it("runs the optimization with the current settings and shows progress", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    expect(app.deps.start).toHaveBeenCalledWith(DEFAULT_SETTINGS, expect.any(Function));
    expect(root.textContent).toContain("Czytam koszyk");
    app.progress({ stage: "offers", requests: 5 });
    expect(root.textContent).toContain("Szukam innych ofert");
    expect(root.textContent).toContain("Zapytania do Allegro: 5");
  });

  it("says when a seller has no ratings yet", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish({ ...result, sellers: new Map([["1", { ...sellers.get("1")!, ratingPercent: null }]]) });
    expect(root.textContent).toContain("brak ocen");
    expect(root.textContent).not.toContain("% pozytywnych");
  });

  it("says why a replaced cart offer could not stay", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish({
      ...result,
      cartIssues: new Map([
        [0, [{ kind: "rating", percent: 92.5, min: 95 }]],
        [1, [{ kind: "delivery", methods: ["courier"] }, { kind: "stock", stock: 0 }, { kind: "late", by: "2026-12-21" }]],
      ]),
    });
    // Pasta A stays, so its issue is not shown.
    expect([...root.querySelectorAll(".item-why")].map((e) => e.textContent)).toEqual([
      "W koszyku od sklep_b: dostawa tylko: Kurier, a ta jest wyłączona w ustawieniach; dostępne tylko 0 szt.; " +
        "żadna dozwolona dostawa nie dotrze do pon., 21 gru",
    ]);
  });

  it("compares the result with the current cart (F9) and lists the parcels", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish(result);
    expect(root.querySelector(".was-now")!.textContent).toContain("Było 50,00 zł → jest 32,00 zł");
    expect(root.querySelector(".saving")!.textContent).toBe("Oszczędzasz18,00 zł");
    expect(root.textContent).toContain("1 przesyłka zamiast 2");
    expect(root.textContent).toContain("sklep_a");
    expect(root.textContent).toContain("99,5 % pozytywnych");
    expect(root.textContent).toContain("Do Smart! brakuje 13,00 zł: dobierz coś u tego sprzedawcy, a dostawa 10,49 zł będzie darmowa.");
    expect(root.querySelectorAll(".tag")).toHaveLength(1); // only Pasta B is replaced
    expect(root.querySelector(".changes")!.textContent).toContain("1 × Pasta Bsklep_b 15,00 zł → sklep_a 14,00 zł");
    expect(root.textContent).not.toContain("Bez zmian");
    expect([...root.querySelectorAll(".seller a")].map((a) => a.getAttribute("href"))).toEqual([
      "https://allegro.pl/oferta/111",
      "https://allegro.pl/oferta/333",
      "https://allegro.pl/uzytkownik/sklep_a",
    ]);
  });

  it("lists a swap within one seller and folds the sellers whose parcels stay", async () => {
    const swap: Plan = {
      assignments: [
        { itemIndex: 0, offerId: "111", method: "pickup" },
        { itemIndex: 1, offerId: "555", method: "pickup" },
      ],
      shipments: [
        { sellerId: "1", smart: true, method: "pickup", itemIndices: [0], goods: 1500, delivery: 1000, smartReached: false, sellerFreeReached: false, missingToSmart: 3000 },
        { sellerId: "2", smart: true, method: "pickup", itemIndices: [1], goods: 1200, delivery: 1000, smartReached: false, sellerFreeReached: false, missingToSmart: 3300 },
      ],
      goods: 2700,
      delivery: 2000,
      total: 4700,
    };
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish({ ...result, variants: [{ kind: "cheapest", provenOptimal: true, plan: swap }],
      sellers: new Map([...sellers, ["2", { ...sellers.get("1")!, sellerId: "2", login: "sklep_b" }]]),
      unitPrices: new Map([["111", 1500], ["555", 1200]]) });
    expect(root.textContent).not.toContain("zamiast"); // two parcels before and after
    const changes = root.querySelector(".changes")!.textContent;
    expect(changes).toContain("sklep_b 15,00 zł → sklep_b 12,00 zł");
    expect(changes).toContain("inna oferta tego samego sprzedawcy");
    expect(changes).not.toContain("Pasta A");
    const unchanged = root.querySelector("details.unchanged")!;
    expect(unchanged.querySelector("summary")!.textContent).toBe("Bez zmian: sklep_a");
    expect([...unchanged.querySelectorAll(".seller-head strong")].map((e) => e.textContent)).toEqual(["sklep_a"]);
    expect([...root.querySelectorAll(".screen-body > .seller .seller-head strong")].map((e) => e.textContent)).toEqual(["sklep_b"]);
  });

  it("switches between variants", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish(result);
    await app.click("Równowaga");
    expect(root.textContent).toContain("jest 46,00 zł");
    expect(root.querySelector(".seller .free")!.textContent).toBe("0 zł — Smart!");
    expect(root.textContent).not.toContain("dobierz coś");
  });

  it("says so when the cart is already optimal", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish({ ...result, variants: [{ kind: "cheapest", provenOptimal: true, plan: plan(5000, ["111", "222"], false) }] });
    expect(root.textContent).toContain("Twój koszyk jest już optymalny");
    expect(root.textContent).not.toContain("nie spełniają ustawień");
  });

  it("does not call the cart optimal when its offers break the settings and the plan costs more", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish({ ...result, variants: [{ kind: "cheapest", provenOptimal: true, plan: plan(5200, ["111", "333"], false) }] });
    expect(root.textContent).not.toContain("optymalny");
    expect(root.querySelector(".was-now")!.textContent).toContain("Było 50,00 zł → jest 52,00 zł");
    expect(root.textContent).toContain("Ten wariant kosztuje o 2,00 zł więcej");
    expect(root.textContent).toContain("Niektóre oferty z Twojego koszyka nie spełniają ustawień");
    expect(root.textContent).toContain("Dodaj");
  });

  it("explains a swap at the same price by the settings", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.finish({ ...result, variants: [{ kind: "cheapest", provenOptimal: true, plan: plan(5000, ["111", "333"], false) }] });
    expect(root.textContent).not.toContain("optymalny");
    expect(root.textContent).not.toContain("więcej niż obecny koszyk");
    expect(root.textContent).toContain("Niektóre oferty z Twojego koszyka nie spełniają ustawień");
  });

  it("stops on request and goes back to the settings", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.click("Zatrzymaj");
    expect(app.stop).toHaveBeenCalled();
    await app.fail(Object.assign(new Error("Stopped by the user"), { name: "StoppedError" }));
    expect(root.textContent).toContain("Zatrzymano");
    expect(root.textContent).toContain("Optymalizuj koszyk");
  });

  describe("cart lines (F2)", () => {
    const checkbox = (name: string) => {
      const li = [...root.querySelectorAll(".lines li")].find((l) => l.textContent?.includes(name));
      if (!li) throw new Error(`No line "${name}" in: ${root.textContent}`);
      return li.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    };

    it("lists the cart, any seller by default", async () => {
      await mount();
      expect(root.textContent).toContain("Koszyk");
      expect(root.textContent).toContain("1 × 15,00 zł · sklep_a");
      expect(checkbox("Pasta A").checked).toBe(false);
      expect(checkbox("Pasta B").checked).toBe(false);
    });

    it("pins an offer, saves it and optimizes with it", async () => {
      const app = await mount();
      await act(async () => checkbox("Pasta B").click());
      const pinned = { ...DEFAULT_SETTINGS, pinnedOffers: ["222"] };
      expect(app.deps.saveSettings).toHaveBeenLastCalledWith(pinned);
      expect(checkbox("Pasta B").checked).toBe(true);
      await app.click("Optymalizuj koszyk");
      expect(app.deps.start).toHaveBeenCalledWith(pinned, expect.any(Function));
    });

    it("says when the cart is empty", async () => {
      await mount(async () => ({ ...cart, lines: [], parcels: [], goods: 0, delivery: 0, total: 0 }));
      expect(root.textContent).toContain("Koszyk jest pusty");
    });

    it("confirms that a pin was saved", async () => {
      await mount();
      await act(async () => checkbox("Pasta A").click());
      expect(root.querySelector("[role=status]")!.textContent).toContain("Zapisano");
    });

    it("waits for the cart before optimizing", async () => {
      let resolve!: (c: CurrentCart) => void;
      await mount(() => new Promise((r) => (resolve = r)));
      const optimize = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Optymalizuj koszyk"))!;
      expect(optimize.disabled).toBe(true);
      await act(async () => resolve(cart));
      expect(optimize.disabled).toBe(false);
    });

    it("says why the cart is missing and reads it again on request", async () => {
      const readCart = vi.fn<() => Promise<CurrentCart>>().mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotOnCartError" }));
      readCart.mockResolvedValue(cart);
      const app = await mount(readCart);
      expect(root.textContent).toContain("Otwórz swój koszyk na allegro.pl");
      await app.click("Odśwież koszyk");
      expect(root.textContent).toContain("Pasta A");
    });
  });

  describe("applying a variant (F10)", () => {
    const visibleSteps = () => [...root.querySelectorAll<HTMLElement>("div:not([hidden]) > .apply .steps li")];
    const appliedCart: CurrentCart = {
      ...cart,
      lines: [cart.lines[0]!, { ...cart.lines[1]!, offerId: "333", sellerId: "1", sellerLogin: "sklep_a" }],
      total: 3200,
    };

    it("lists the steps and opens the new offers", async () => {
      const app = await mount();
      await app.click("Optymalizuj koszyk");
      await app.finish(result);
      expect(visibleSteps().map((li) => li.querySelector("span")!.textContent)).toEqual([
        "Dodaj Pasta B od sklep_a, 1 szt.",
        "Usuń z koszyka Pasta B od sklep_b",
      ]);
      await app.click("Otwórz nowe oferty");
      expect(app.deps.openTabs).toHaveBeenCalledWith(["https://allegro.pl/oferta/333"]);
    });

    it("ticks the steps the real cart shows done and confirms Allegro's total", async () => {
      const app = await mount(vi.fn<() => Promise<CurrentCart>>().mockResolvedValueOnce(cart).mockResolvedValue(appliedCart));
      await app.click("Optymalizuj koszyk");
      await app.finish(result);
      await app.click("Sprawdź koszyk");
      expect(visibleSteps().map((li) => li.querySelector("input")!.checked)).toEqual([true, true]);
      expect(root.textContent).toContain("Gotowe: koszyk zgadza się z planem. Allegro liczy 32,00 zł.");
    });

    it("says how many steps are left", async () => {
      const halfway = { ...cart, lines: [...cart.lines, appliedCart.lines[1]!], total: 6000 };
      const app = await mount(vi.fn<() => Promise<CurrentCart>>().mockResolvedValueOnce(cart).mockResolvedValue(halfway));
      await app.click("Optymalizuj koszyk");
      await app.finish(result);
      await app.click("Sprawdź koszyk");
      expect(visibleSteps().map((li) => li.querySelector("input")!.checked)).toEqual([true, false]);
      expect(root.textContent).toContain("Zostało kroków: 1.");
    });

    it("warns when Allegro charges more than the plan", async () => {
      const app = await mount(vi.fn<() => Promise<CurrentCart>>().mockResolvedValueOnce(cart).mockResolvedValue({ ...appliedCart, total: 4249 }));
      await app.click("Optymalizuj koszyk");
      await app.finish(result);
      await app.click("Sprawdź koszyk");
      expect(root.textContent).toContain("Oferty się zgadzają, ale Allegro liczy 42,49 zł zamiast 32,00 zł.");
    });

    it("rereads the cart when going back to the settings", async () => {
      const app = await mount();
      await app.click("Optymalizuj koszyk");
      await app.finish(result);
      await app.click("Wróć do ustawień");
      expect(app.deps.readCart).toHaveBeenCalledTimes(2);
    });
  });

  it("stops with an explanation when Allegro prices the cart's delivery differently", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.fail(Object.assign(new Error("Allegro charges 2098"), { name: "DeliveryRuleError" }));
    expect(root.textContent).toContain("Allegro liczy dostawę w Twoim koszyku inaczej");
  });

  it("hints at the filters, not an error, when an item has no matching offers", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.fail(new NoOffersError("Pasta B"));
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(root.querySelector(".notice.info")!.textContent).toBe("Dla „Pasta B” nie ma ofert spełniających ustawienia. Złagodź filtry i spróbuj ponownie.");
    expect(root.textContent).toContain("Nie zamieniaj");
    expect(root.textContent).toContain("Optymalizuj koszyk");
  });

  it("hints at the filters without a name when no single item is to blame", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.fail(new InfeasibleError());
    expect(root.querySelector(".notice.info")!.textContent).toContain("Dla jednej z pozycji nie ma ofert");
  });

  it("marks a stop by Allegro as important", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.fail(new BlockedError("https://allegro.pl/koszyk", "captcha"));
    expect(root.querySelector("[role=alert]")!.textContent).toContain("Allegro wstrzymało zapytania");
    expect(root.querySelector(".error-icon.important")).not.toBeNull();
  });

  it("sends an error report with the user's comment when Allegro's format changed", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    const error = new AllegroFormatError("$.price", "expected an amount", "https://allegro.pl/oferta/1");
    await app.fail(error);
    await app.click("Zgłoś błąd");
    expect(root.textContent).toContain("Przechowujemy go 90 dni");
    const comment = root.querySelector<HTMLTextAreaElement>(".report textarea")!;
    await act(async () => {
      comment.value = "Kliknąłem dwa razy";
      comment.dispatchEvent(new Event("input"));
    });
    await app.click("Wyślij raport");
    expect(app.deps.reportError).toHaveBeenCalledWith(error, DEFAULT_SETTINGS, "Kliknąłem dwa razy");
    expect(root.textContent).toContain("Raport dotarł do autora");
  });

  it("lets the user try again when the report does not get through", async () => {
    const app = await mount();
    vi.mocked(app.deps.reportError).mockRejectedValueOnce(new Error("offline"));
    await app.click("Optymalizuj koszyk");
    await app.fail(new Error("bug"));
    await app.click("Zgłoś błąd");
    await app.click("Wyślij raport");
    expect(root.textContent).toContain("Nie udało się wysłać raportu");
    await app.click("Wyślij raport");
    expect(app.deps.reportError).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("Raport dotarł do autora");
  });

  it("offers no report when Allegro stopped us", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.fail(new BlockedError("https://allegro.pl/koszyk", "captcha"));
    expect(root.textContent).not.toContain("Zgłoś błąd");
  });

  it("offers an error report when the cart does not read", async () => {
    const error = new AllegroFormatError("$.cartData", "unselected cart items are not supported yet");
    const app = await mount(async () => {
      throw error;
    });
    await app.click("Zgłoś błąd");
    await app.click("Wyślij raport");
    expect(app.deps.reportError).toHaveBeenCalledWith(error, DEFAULT_SETTINGS, "");
  });

  it("asks to open the cart when the tab is not the cart", async () => {
    const app = await mount();
    await app.click("Optymalizuj koszyk");
    await app.fail(Object.assign(new Error("not the cart"), { name: "NotOnCartError" }));
    expect(root.textContent).toContain("Otwórz swój koszyk na allegro.pl");
    await app.click("Wróć do ustawień");
    expect(root.textContent).toContain("Nie zamieniaj");
  });
});
