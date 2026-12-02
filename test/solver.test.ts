import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { loadHighs } from "../src/solver/highs.js";

const wasm = readFileSync(createRequire(import.meta.url).resolve("highs/runtime"));

describe("loadHighs", () => {
  it("starts HiGHS from the given binary", async () => {
    const highs = await loadHighs(wasm);
    expect(highs.solve("Minimize\n obj: x + y\nSubject To\n c: x + y >= 1\nBinary\n x y\nEnd", {}).ObjectiveValue).toBe(1);
  });

  it("fails instead of hanging when the binary is broken", async () => {
    await expect(loadHighs(new Uint8Array([0, 1, 2, 3]))).rejects.toThrow();
  });
});
