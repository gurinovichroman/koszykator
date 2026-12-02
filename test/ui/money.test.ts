import { describe, expect, it } from "vitest";
import { formatZloty, parseZloty } from "../../src/ui/money.js";

describe("parseZloty", () => {
  it.each([
    ["45", 4500],
    ["45,5", 4550],
    ["45.50", 4550],
    [" 65,00 zł ", 6500],
    ["0", 0],
  ])("reads %j as %i grosze", (text, grosze) => {
    expect(parseZloty(text)).toBe(grosze);
  });

  it.each(["", "abc", "-5", "45,505", "4 500", "1e3"])("rejects %j", (text) => {
    expect(parseZloty(text)).toBeNull();
  });
});

describe("formatZloty", () => {
  it("writes grosze the Polish way", () => {
    expect(formatZloty(4550)).toBe("45,50");
    expect(formatZloty(5)).toBe("0,05");
  });
});

describe("formatZloty negatives", () => {
  it("keeps the sign in front of the whole amount", () => {
    expect(formatZloty(-50)).toBe("-0,50");
    expect(formatZloty(-250)).toBe("-2,50");
  });
});
