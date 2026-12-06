// Lets Node import what the browser imports by bare name — "@codemirror/state",
// "@lezer/markdown" — by reading the same import map index.html gives the page
// (written by tools/vendor-sync.mjs). A check that loads Live editing's modules
// then runs against exactly the vendored files the app ships, not a copy
// installed for the purpose.
//
//   import { registerAppImportMap } from "./import-map-hook.mjs";
//   registerAppImportMap();
//   const lezer = await import("@lezer/markdown");

import { readFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function appImportMap() {
  const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
  const found = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  if (!found) throw new Error("index.html has no import map");
  const imports = JSON.parse(found[1]).imports || {};
  const resolved = {};
  for (const [name, target] of Object.entries(imports)) {
    resolved[name] = pathToFileURL(path.join(ROOT, target)).href;
  }
  return resolved;
}

const HOOK_SOURCE = `
let table = {};
export async function initialize(data) { table = data; }
export async function resolve(specifier, context, nextResolve) {
  if (Object.prototype.hasOwnProperty.call(table, specifier)) {
    return { url: table[specifier], format: "module", shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
`;

let registered = false;

export function registerAppImportMap() {
  if (registered) return;
  registered = true;
  register(`data:text/javascript,${encodeURIComponent(HOOK_SOURCE)}`, { data: appImportMap() });
}
