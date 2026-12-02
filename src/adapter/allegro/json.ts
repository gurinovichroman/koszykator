// Strict reading of Allegro's embedded JSON. Any surprise throws
// AllegroFormatError with the JSON path: a wrong price is worse than an error.

import type { Condition, Grosze } from "../../domain/types.js";

/** Values of the offer parameter "Stan" that map to our conditions; others (e.g. refurbished) are not classified. */
const CONDITION_LABELS: ReadonlyMap<string, Condition> = new Map([
  ["Nowy", "new"],
  ["Używany", "used"],
]);

/** null for any other label; a Map, so a label like "constructor" cannot hit an Object.prototype member. */
export function conditionFromLabel(label: string): Condition | null {
  return CONDITION_LABELS.get(label) ?? null;
}

export class AllegroFormatError extends Error {
  constructor(
    readonly path: string,
    readonly detail: string,
    /** The page the data came from; without it a report cannot say which page to snapshot. */
    readonly source?: string,
  ) {
    super(`Unexpected Allegro data${source ? ` in ${source}` : ""} at ${path}: ${detail}`);
    this.name = "AllegroFormatError";
  }
}

/** Runs `read`, naming `source` in any AllegroFormatError it throws. */
export function readFrom<T>(source: string, read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof AllegroFormatError && !e.source) {
      throw Object.assign(new AllegroFormatError(e.path, e.detail, source), { cause: e });
    }
    throw e;
  }
}

const SCRIPT_JSON = /<script\b[^>]*\btype="application\/json"[^>]*>([\s\S]*?)<\/script>/g;

/** The one embedded JSON block whose root object has `rootKey`. */
export function findJsonBlock(html: string, rootKey: string): Node {
  const found = jsonBlocks(html, rootKey);
  if (found.length !== 1) {
    throw new AllegroFormatError("$", `expected one JSON block with "${rootKey}", found ${found.length}`);
  }
  return new Node(found[0]!.value, "$");
}

/** Every embedded JSON block whose root object has `rootKey`, with its <script> tag as written. */
export function jsonBlocks(html: string, rootKey: string): { tag: string; value: unknown }[] {
  const needle = `"${rootKey}"`;
  const found: { tag: string; value: unknown }[] = [];
  for (const m of html.matchAll(SCRIPT_JSON)) {
    const text = m[1]!;
    if (!text.includes(needle)) continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    if (isRecord(value) && rootKey in value) found.push({ tag: m[0], value });
  }
  return found;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const AMOUNT = /^(\d+)\.(\d{2})$/;

export class Node {
  constructor(
    readonly value: unknown,
    readonly path: string,
  ) {}

  get(key: string): Node {
    if (!isRecord(this.value)) this.fail("expected an object");
    if (!(key in this.value)) throw new AllegroFormatError(`${this.path}.${key}`, "missing");
    return new Node(this.value[key], `${this.path}.${key}`);
  }

  items(): Node[] {
    if (!Array.isArray(this.value)) this.fail("expected an array");
    return this.value.map((v, i) => new Node(v, `${this.path}[${i}]`));
  }

  entries(): [string, Node][] {
    if (!isRecord(this.value)) this.fail("expected an object");
    return Object.entries(this.value).map(([k, v]) => [k, new Node(v, `${this.path}.${k}`)]);
  }

  str(): string {
    if (typeof this.value !== "string" || this.value === "") this.fail("expected a non-empty string");
    return this.value;
  }

  bool(): boolean {
    if (typeof this.value !== "boolean") this.fail("expected a boolean");
    return this.value;
  }

  positiveInt(): number {
    if (!Number.isSafeInteger(this.value) || (this.value as number) < 1) this.fail("expected a positive integer");
    return this.value as number;
  }

  percent(): number {
    const v = this.value;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) this.fail("expected a percentage");
    return v;
  }

  /** `{ amount: "15.49", currency: "PLN" }` → 1549. */
  money(): Grosze {
    if (this.get("currency").str() !== "PLN") this.get("currency").fail("expected PLN");
    const amount = this.get("amount");
    const m = AMOUNT.exec(amount.str());
    if (!m) return amount.fail('expected "zł.gr"');
    return Number(m[1]) * 100 + Number(m[2]);
  }

  fail(detail: string): never {
    throw new AllegroFormatError(this.path, `${detail}, got ${JSON.stringify(this.value)?.slice(0, 60)}`);
  }
}
