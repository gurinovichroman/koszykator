import { defineConfig } from "vitest/config";

export default defineConfig({
  // Tests that load HiGHS (WASM) or solve many instances run several seconds under parallel load.
  test: { testTimeout: 20_000 },
});
