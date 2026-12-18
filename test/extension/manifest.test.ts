import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../src/extension/${path}`, import.meta.url), "utf8"));
const LOCALES = ["pl", "en", "uk"];

describe("manifest", () => {
  it("asks only for the permissions the user agreed to", () => {
    // Widening these needs the user's explicit consent (AGENTS.md).
    const manifest = read("manifest.json");
    expect(manifest.permissions).toEqual(["storage", "sidePanel"]);
    expect(manifest.host_permissions).toEqual(["https://allegro.pl/*"]);
    expect(manifest.optional_permissions).toBeUndefined();
    // Only on the cart page: it performs the panel's requests from there.
    expect(manifest.content_scripts).toEqual([{ matches: ["https://allegro.pl/koszyk*"], js: ["content.js"], run_at: "document_idle" }]);
  });

  it("lets the panel connect only to itself and the error report server", async () => {
    const { REPORT_URL } = await import("../../src/extension/error-report.js");
    const csp: string = read("manifest.json").content_security_policy.extension_pages;
    expect(csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"))).toBe(`connect-src 'self' ${new URL(REPORT_URL).origin}`);
  });

  it("ships every icon it names, at the size it names", () => {
    const manifest = read("manifest.json");
    // Listed separately: the two may name different files for the same size.
    const named = [...Object.entries(manifest.icons), ...Object.entries(manifest.action.default_icon)] as [string, string][];
    // The store requires a 128 px icon.
    expect(Object.keys(manifest.icons)).toContain("128");
    for (const [size, path] of named) {
      const png = readFileSync(new URL(`../../src/extension/${path}`, import.meta.url));
      // PNG IHDR: width and height are big-endian at bytes 16 and 20.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], path).toEqual([Number(size), Number(size)]);
    }
  });

  it("names every message it uses in every locale", () => {
    const used = [...JSON.stringify(read("manifest.json")).matchAll(/__MSG_(\w+)__/g)].map((m) => m[1]!);
    for (const locale of LOCALES) for (const key of used) expect(read(`_locales/${locale}/messages.json`)).toHaveProperty(key);
  });
});

describe("locales", () => {
  it("fill placeholders in the same order everywhere", () => {
    const placeholders = (locale: string) =>
      Object.fromEntries(Object.entries(read(`_locales/${locale}/messages.json`)).map(([k, v]) => [k, (v as { placeholders?: unknown }).placeholders ?? null]));
    for (const locale of LOCALES) expect(placeholders(locale), locale).toEqual(placeholders("pl"));
  });

  it("have the same keys, none empty", () => {
    const keys = (locale: string) => Object.keys(read(`_locales/${locale}/messages.json`)).sort();
    for (const locale of LOCALES) {
      expect(keys(locale), locale).toEqual(keys("pl"));
      for (const [key, value] of Object.entries(read(`_locales/${locale}/messages.json`))) {
        expect((value as { message: string }).message.trim(), `${locale}.${key}`).not.toBe("");
      }
    }
  });
});
