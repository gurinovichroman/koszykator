import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseLogins, readSettings } from "../../src/settings/settings.js";

describe("readSettings", () => {
  it("gives the defaults when nothing is stored", () => {
    expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings("garbage")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid stored values", () => {
    const stored = {
      methods: ["courier", "pickup"],
      smartThreshold: { pickup: 5000, courier: 7000 },
      hasSmart: false,
      conditions: ["used"],
      minSellerRating: 98.5,
      onlySmart: true,
      blockedSellers: ["Bad_Shop"],
      pinnedOffers: ["18670518388"],
    };
    expect(readSettings(stored)).toEqual({ ...stored, methods: ["pickup", "courier"] });
  });

  it("falls back field by field on invalid values", () => {
    const s = readSettings({
      methods: [],
      smartThreshold: { pickup: -1, courier: 12.5 },
      hasSmart: "yes",
      conditions: ["broken"],
      minSellerRating: 101,
      onlySmart: 1,
      blockedSellers: "Bad_Shop",
      pinnedOffers: "18670518388",
    });
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps only offer ids among pinned offers, once each", () => {
    expect(readSettings({ pinnedOffers: ["111", 222, "x", "111", "333"] }).pinnedOffers).toEqual(["111", "333"]);
  });
});

describe("parseLogins", () => {
  it("splits by lines and commas, trims, drops blanks and case-insensitive repeats", () => {
    expect(parseLogins(" a_shop ,\nB-Store\n\nA_SHOP, c ")).toEqual(["a_shop", "B-Store", "c"]);
  });
});
