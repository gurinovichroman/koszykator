// Builds the unpacked extension into dist/extension (chrome://extensions → "Load unpacked").
import { build } from "esbuild";
import { cp, rm } from "node:fs/promises";
import { createRequire } from "node:module";

const src = "src/extension";
const out = "dist/extension";
const common = {
  bundle: true,
  target: "chrome120",
  jsx: "automatic",
  jsxImportSource: "preact",
  // HiGHS reaches for Node built-ins only when it runs under Node.
  external: ["node:*"],
  outdir: out,
  logLevel: "info",
};

await rm(out, { recursive: true, force: true });
await build({ ...common, format: "esm", entryPoints: { background: `${src}/background.ts`, sidepanel: `${src}/sidepanel.tsx` } });
// Content scripts are classic scripts, not modules.
await build({ ...common, format: "iife", entryPoints: { content: `${src}/content.ts` } });
for (const file of ["manifest.json", "sidepanel.html", "sidepanel.css"]) await cp(`${src}/${file}`, `${out}/${file}`);
await cp(`${src}/_locales`, `${out}/_locales`, { recursive: true });
await cp(`${src}/icons`, `${out}/icons`, { recursive: true });
// The solver binary ships with the extension: nothing is loaded from outside.
await cp(createRequire(import.meta.url).resolve("highs/runtime"), `${out}/highs.wasm`);
