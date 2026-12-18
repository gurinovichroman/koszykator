import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseLogins, readSettings } from "../../src/settings/settings.js";

const TODAY = "2026-12-18";

describe("readSettings", () => {
  it("gives the defaults when nothing is stored", () => {
    expect(readSettings(undefined, TODAY)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings("garbage", TODAY)).toEqual(DEFAULT_SETTINGS);
  });

  it("offers both delivery methods by default", () => {
    expect(DEFAULT_SETTINGS.methods).toEqual(["pickup", "courier"]);
  });

  it("keeps valid stored values", () => {
    const stored = {
      methods: ["courier", "pickup"],
      smartThreshold: { pickup: 5000, courier: 7000 },
      hasSmart: false,
      conditions: ["used"],
      minSellerRating: 98.5,
      includeUnratedSellers: false,
      onlySmart: true,
      deliverBy: "2026-12-21",
      blockedSellers: ["Bad_Shop"],
      pinnedOffers: ["18670518388"],
    };
    expect(readSettings(stored, TODAY)).toEqual({ ...stored, methods: ["pickup", "courier"] });
  });

  it("falls back field by field on invalid values", () => {
    const s = readSettings({
      deliverBy: "2026-02-30",
      methods: [],
      smartThreshold: { pickup: -1, courier: 12.5 },
      hasSmart: "yes",
      conditions: ["broken"],
      minSellerRating: 101,
      includeUnratedSellers: "no",
      onlySmart: 1,
      blockedSellers: "Bad_Shop",
      pinnedOffers: "18670518388",
    }, TODAY);
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps only offer ids among pinned offers, once each", () => {
    expect(readSettings({ pinnedOffers: ["111", 222, "x", "111", "333"] }, TODAY).pinnedOffers).toEqual(["111", "333"]);
  });

  it("drops a delivery date that can no longer be met", () => {
    expect(readSettings({ deliverBy: "2026-12-19" }, TODAY).deliverBy).toBe("2026-12-19");
    expect(readSettings({ deliverBy: TODAY }, TODAY).deliverBy).toBeNull();
    expect(readSettings({ deliverBy: "2026-12-01" }, TODAY).deliverBy).toBeNull();
  });
});

describe("parseLogins", () => {
  it("splits by lines and commas, trims, drops blanks and case-insensitive repeats", () => {
    expect(parseLogins(" a_shop ,\nB-Store\n\nA_SHOP, c ")).toEqual(["a_shop", "B-Store", "c"]);
  });
});
