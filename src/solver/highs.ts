import highsLoader from "highs";
import type { Solver } from "../optimizer/index.js";

/**
 * HiGHS from the given WebAssembly binary, fetched from nowhere.
 * highs 1.16 documents `wasmBinary` but its build never reads it, so the
 * binary goes in through Emscripten's instantiateWasm hook instead.
 */
export async function loadHighs(wasm: BufferSource): Promise<Solver> {
  // The loader never settles if instantiation fails, so the failure is raced against it.
  let failInstantiation: (reason: unknown) => void = () => {};
  const instantiationFailed = new Promise<never>((_, reject) => (failInstantiation = reject));
  const instantiateWasm = (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance) => void) => {
    WebAssembly.instantiate(wasm, imports).then((r) => receive(r.instance), failInstantiation);
    return {};
  };
  return Promise.race([highsLoader({ instantiateWasm } as Parameters<typeof highsLoader>[0]), instantiationFailed]);
}
