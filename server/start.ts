// Entry point: reads the environment, listens, and sweeps old reports hourly.

import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { createHandler } from "./app.ts";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

const config = {
  dataDir: process.env.DATA_DIR ?? "/data",
  githubToken: process.env.GITHUB_TOKEN ?? "",
  githubRepo: process.env.GITHUB_REPO ?? "gurinovichroman/koszykator-dev",
  publicUrl: (process.env.PUBLIC_URL ?? "https://koszykator.apposters.com/app").replace(/\/$/, ""),
  linkSecret: env("LINK_SECRET"),
};
await mkdir(config.dataDir, { recursive: true });
if (!config.githubToken) console.log("GITHUB_TOKEN is not set: reports are kept, issues wait for it");

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const { handle, sweep } = createHandler(config, { fetch, now: () => new Date(), log });

const runSweep = () => sweep().catch((e: unknown) => log(`sweep failed: ${String(e)}`));
void runSweep();
setInterval(runSweep, 3600_000);

const port = Number(process.env.PORT ?? 8080);
createServer((req, res) => void handle(req, res)).listen(port, () => log(`listening on ${port}`));
