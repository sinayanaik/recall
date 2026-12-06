// Download the boot-critical third-party libraries into vendor/, and verify
// that what is on disk is what we asked for.
//
//   node tools/vendor-sync.mjs            # download anything missing
//   node tools/vendor-sync.mjs --force    # re-download everything
//   node tools/vendor-sync.mjs --check    # verify hashes only, no network
//
// Why these files are in the repo at all.
//
// index.html used to load all of them from cdn.jsdelivr.net as PARSER-BLOCKING
// <script> tags plus two render-blocking <link>s. That put a third-party origin
// on the critical path of every single launch: nothing in this app paints
// before JavaScript runs (the shell and all three boot overlays ship `hidden`),
// and src/main.js cannot execute until every one of those tags has resolved. A
// CDN that merely HANGS — a captive portal, a filtering proxy, a dead cell —
// therefore produced a blank screen for as long as it hung, which is what "the
// app is not offline friendly" actually meant.
//
// The service worker did precache them, but into CACHE_NAME, which is the
// commit sha: every release threw all 82 of them away, and skipWaiting() ran
// BEFORE the re-download. So each deploy handed every install a worker whose
// third-party cache was empty, and the next offline launch had nothing.
//
// Same-origin files in vendor/ are precached with the app shell instead, in the
// same all-or-nothing bracket as the HTML, and their version lives in the PATH
// so the URL never changes between releases and the bytes are never re-fetched.
//
// The heavy on-demand libraries (mermaid, jszip, nomnoml, turndown) stay on the
// CDN — see LIB_URLS in src/core/lib-loader.js and CDN_ASSETS in sw.js. They
// are not on the boot path, and sw.js now keeps them in a cache that survives a
// release.

import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = path.join(ROOT, "vendor");
const LOCK = path.join(VENDOR, "lock.json");
const CDN = "https://cdn.jsdelivr.net/npm/";

const KATEX_FONTS = [
  "KaTeX_AMS-Regular", "KaTeX_Caligraphic-Bold", "KaTeX_Caligraphic-Regular",
  "KaTeX_Fraktur-Bold", "KaTeX_Fraktur-Regular", "KaTeX_Main-Bold",
  "KaTeX_Main-BoldItalic", "KaTeX_Main-Italic", "KaTeX_Main-Regular",
  "KaTeX_Math-BoldItalic", "KaTeX_Math-Italic", "KaTeX_SansSerif-Bold",
  "KaTeX_SansSerif-Italic", "KaTeX_SansSerif-Regular", "KaTeX_Script-Regular",
  "KaTeX_Size1-Regular", "KaTeX_Size2-Regular", "KaTeX_Size3-Regular",
  "KaTeX_Size4-Regular", "KaTeX_Typewriter-Regular"
];

// The grammars the Prism autoloader may ask for. Kept identical to the list
// sw.js used to precache from the CDN — anything outside it still works online
// and degrades to an unhighlighted code block offline.
const PRISM_LANGS = [
  "clike", "markup", "markup-templating", "css", "css-extras",
  "javascript", "typescript", "jsx", "tsx", "json", "yaml",
  "bash", "c", "cpp", "csharp", "java", "go", "rust", "ruby", "php", "sql",
  "python", "markdown", "latex", "kotlin", "swift", "coffeescript", "fsharp",
  "r", "matlab", "perl", "lua", "dart", "scala", "haskell", "docker", "git",
  "ini", "toml", "graphql", "regex", "diff", "powershell", "makefile",
  "nginx", "http"
];

// CodeMirror 6 and what it imports: [package, version, file in the package].
export const CODEMIRROR_FILES = [
  ["@codemirror/state", "6.7.6", "dist/index.js"],
  ["@codemirror/view", "6.44.2", "dist/index.js"],
  ["@codemirror/commands", "6.11.2", "dist/index.js"],
  ["@codemirror/language", "6.13.1", "dist/index.js"],
  ["@codemirror/streamparser", "6.0.0", "dist/index.js"],
  ["@codemirror/search", "6.7.3", "dist/index.js"],
  ["@lezer/common", "1.5.7", "dist/index.js"],
  ["@lezer/highlight", "1.2.5", "dist/index.js"],
  ["@lezer/markdown", "1.8.3", "dist/index.js"],
  ["style-mod", "4.1.5", "src/style-mod.js"],
  ["w3c-keyname", "2.2.8", "index.js"],
  ["crelt", "1.0.7", "index.js"],
  ["@marijn/find-cluster-break", "1.0.4", "src/index.js"]
];

// "@codemirror/state", "6.7.6", "dist/index.js" →
// "vendor/codemirror/codemirror-state-6.7.6/index.js". One flat directory per
// package and version, like the libraries above.
export function codemirrorVendorPath(pkg, version, file) {
  const name = pkg.replace(/^@/, "").replace("/", "-");
  return `vendor/codemirror/${name}-${version}/${path.posix.basename(file)}`;
}

// The import map index.html carries for them: package name → where it is.
export function codemirrorImportMap() {
  return Object.fromEntries(CODEMIRROR_FILES.map(([pkg, version, file]) => [pkg, `./${codemirrorVendorPath(pkg, version, file)}`]));
}

// local path (relative to the repo root) -> URL it came from.
//
// The version is in the DIRECTORY NAME, deliberately. That makes every URL
// immutable, which is what lets sw.js keep these in a cache that survives a
// release and never re-download them — and it means a version bump is a new
// path that cannot be answered by a stale cache entry.
export const VENDOR_FILES = {
  "vendor/dompurify-3.1.6/purify.min.js": `${CDN}dompurify@3.1.6/dist/purify.min.js`,
  "vendor/marked-14.1.2/marked.min.js": `${CDN}marked@14.1.2/marked.min.js`,

  "vendor/katex-0.16.11/katex.min.js": `${CDN}katex@0.16.11/dist/katex.min.js`,
  "vendor/katex-0.16.11/auto-render.min.js": `${CDN}katex@0.16.11/dist/contrib/auto-render.min.js`,
  // katex.min.css asks for url(fonts/KaTeX_*.woff2) RELATIVE to itself, so the
  // stylesheet and the fonts/ directory have to stay siblings. Renaming either
  // silently loses every glyph.
  "vendor/katex-0.16.11/katex.min.css": `${CDN}katex@0.16.11/dist/katex.min.css`,
  ...Object.fromEntries(KATEX_FONTS.map((f) => [
    `vendor/katex-0.16.11/fonts/${f}.woff2`,
    `${CDN}katex@0.16.11/dist/fonts/${f}.woff2`
  ])),

  "vendor/prismjs-1.30.0/prism-core.min.js": `${CDN}prismjs@1.30.0/components/prism-core.min.js`,
  "vendor/prismjs-1.30.0/prism-autoloader.min.js": `${CDN}prismjs@1.30.0/plugins/autoloader/prism-autoloader.min.js`,
  "vendor/prismjs-1.30.0/prism-tomorrow.min.css": `${CDN}prismjs@1.30.0/themes/prism-tomorrow.min.css`,
  // The autoloader resolves grammars against languages_path (set in
  // src/main.js), so these MUST keep prism's own file names.
  ...Object.fromEntries(PRISM_LANGS.map((l) => [
    `vendor/prismjs-1.30.0/components/prism-${l}.min.js`,
    `${CDN}prismjs@1.30.0/components/prism-${l}.min.js`
  ])),

  // Pinned, and the pin matters: this file is served cache-first and never
  // revalidated, so an unpinned "@2" would freeze whatever jsDelivr happened to
  // resolve on the day each user's cache was populated. Bump it here and the
  // path changes with it.
  "vendor/supabase-js-2.112.2/supabase.min.js": `${CDN}@supabase/supabase-js@2.112.2`,

  // CodeMirror 6, for Live editing (src/notes/live/). Not on the boot path: the
  // editor imports it the first time Live editing opens. Plain ES modules that
  // import each other by package name, which the import map in index.html
  // resolves to these paths — so each keeps its package's own file name and
  // nothing is bundled or rewritten. From the npm registry's tarballs
  // (npm:package@version/path-in-package) rather than the CDN: the same bytes
  // npm itself installs. @codemirror/lang-markdown is left out on purpose — it
  // pulls in lang-html, lang-css and lang-javascript for HTML inside Markdown,
  // and src/notes/live/live-language.js builds the Markdown language on
  // @lezer/markdown directly.
  ...Object.fromEntries(CODEMIRROR_FILES.map(([pkg, version, file]) => [
    codemirrorVendorPath(pkg, version, file),
    `npm:${pkg}@${version}/${file}`
  ]))
};

// The eight that index.html loads up front. Split out because the deploy job
// checks these are actually referenced from the HTML, while the fonts and the
// autoloaded grammars are subresources nothing links directly.
export const VENDOR_BOOT_FILES = [
  "vendor/dompurify-3.1.6/purify.min.js",
  "vendor/marked-14.1.2/marked.min.js",
  "vendor/prismjs-1.30.0/prism-core.min.js",
  "vendor/prismjs-1.30.0/components/prism-python.min.js",
  "vendor/prismjs-1.30.0/prism-autoloader.min.js",
  "vendor/katex-0.16.11/katex.min.js",
  "vendor/katex-0.16.11/auto-render.min.js",
  "vendor/supabase-js-2.112.2/supabase.min.js",
  "vendor/katex-0.16.11/katex.min.css",
  "vendor/prismjs-1.30.0/prism-tomorrow.min.css"
];

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function readLock() {
  try {
    return JSON.parse(readFileSync(LOCK, "utf8"));
  } catch {
    return {};
  }
}

async function download(url) {
  if (url.startsWith("npm:")) return downloadFromNpm(url.slice(4));
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// "@scope/name@1.2.3/dist/index.js" → that one file out of the package's
// tarball on the npm registry. A tarball is a gzipped tar: 512-byte headers,
// each followed by its file's bytes padded to 512.
async function downloadFromNpm(spec) {
  const match = /^((?:@[^/]+\/)?[^@/]+)@([^/]+)\/(.+)$/.exec(spec);
  if (!match) throw new Error(`npm:${spec} is not package@version/path`);
  const [, pkg, version, file] = match;
  const base = pkg.split("/").pop();
  const url = `https://registry.npmjs.org/${pkg}/-/${base}-${version}.tgz`;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  const tar = gunzipSync(Buffer.from(await res.arrayBuffer()));
  const want = `package/${file}`;
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const field = (from, len) => header.subarray(from, from + len).toString("utf8").replace(/\0.*$/s, "");
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join("/");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    if (name === want) return Buffer.from(tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${url} has no ${want}`);
}

async function main() {
  const CHECK = process.argv.includes("--check");
  const FORCE = process.argv.includes("--force");
  const lock = readLock();
  const problems = [];
  const nextLock = {};
  let fetched = 0;

  for (const [rel, url] of Object.entries(VENDOR_FILES)) {
    const full = path.join(ROOT, rel);
    const have = existsSync(full) ? readFileSync(full) : null;

    if (CHECK) {
      if (!have) { problems.push(`${rel} is missing — run: node tools/vendor-sync.mjs`); continue; }
      if (!lock[rel]) { problems.push(`${rel} is not in vendor/lock.json`); continue; }
      if (lock[rel].sha256 !== sha256(have)) problems.push(`${rel} does not match its recorded hash`);
      if (lock[rel].url !== url) problems.push(`${rel} was fetched from ${lock[rel].url}, manifest now says ${url}`);
      continue;
    }

    if (have && !FORCE && lock[rel]?.sha256 === sha256(have) && lock[rel]?.url === url) {
      nextLock[rel] = lock[rel];
      continue;
    }
    const body = await download(url);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, body);
    nextLock[rel] = { url, sha256: sha256(body), bytes: body.length };
    fetched++;
    process.stdout.write(`  fetched ${rel} (${Math.round(body.length / 1024)}KB)\n`);
  }

  if (CHECK) {
    const mapProblem = importMapProblem();
    if (mapProblem) problems.push(mapProblem);
    // A file in vendor/ that the manifest no longer names is dead weight the
    // service worker would still be precaching.
    for (const rel of Object.keys(lock)) {
      if (!VENDOR_FILES[rel]) problems.push(`${rel} is in lock.json but not in the manifest — delete it`);
    }
    // Two assertions per vendored file (present-and-hashed, fetched-from-the-
    // manifest-URL) plus one per lock entry the manifest no longer names.
    const asserted = Object.keys(VENDOR_FILES).length * 2 + Object.keys(lock).length + 1;
    if (problems.length) {
      console.error("vendor-sync: FAIL");
      for (const p of problems) console.error(`  ${p}`);
      console.log(`CHECK: ${asserted} checks · ${problems.length} failed`);
      process.exit(1);
    }
    const total = Object.values(lock).reduce((n, e) => n + (e.bytes || 0), 0);
    console.log(`vendor-sync: ${Object.keys(VENDOR_FILES).length} files · ${Math.round(total / 1024)}KB · OK`);
    console.log(`CHECK: ${asserted} checks · 0 failed`);
    return;
  }

  // Drop anything the manifest dropped, so a version bump doesn't leave the old
  // directory behind to be precached forever.
  for (const rel of Object.keys(lock)) {
    if (VENDOR_FILES[rel]) continue;
    const full = path.join(ROOT, rel);
    if (existsSync(full)) { rmSync(full); process.stdout.write(`  removed ${rel}\n`); }
  }

  const ordered = Object.fromEntries(Object.keys(VENDOR_FILES).map((rel) => [rel, nextLock[rel]]));
  writeFileSync(LOCK, `${JSON.stringify(ordered, null, 2)}\n`);
  syncVendorAssets(Object.keys(ordered));
  syncImportMap();
  const total = Object.values(ordered).reduce((n, e) => n + (e.bytes || 0), 0);
  console.log(`vendor-sync: ${Object.keys(ordered).length} files · ${Math.round(total / 1024)}KB · ${fetched} fetched`);
}

// index.html's import map, as codemirrorImportMap() says it should be.
const IMPORT_MAP_START = "<!-- codemirror-importmap:start";
const IMPORT_MAP_END = "<!-- codemirror-importmap:end -->";

function importMapBlock(html) {
  const a = html.indexOf(IMPORT_MAP_START);
  const b = html.indexOf(IMPORT_MAP_END);
  if (a === -1 || b === -1) return null;
  const open = html.indexOf('<script type="importmap">', a);
  const close = html.indexOf("</script>", open);
  if (open === -1 || close === -1 || close > b) return null;
  return { from: open + '<script type="importmap">'.length, to: close };
}

export function importMapText() {
  return `\n${JSON.stringify({ imports: codemirrorImportMap() }, null, 2)}\n    `;
}

function syncImportMap() {
  const htmlPath = path.join(ROOT, "index.html");
  const html = readFileSync(htmlPath, "utf8");
  const block = importMapBlock(html);
  if (!block) {
    console.error("  ! index.html has no codemirror-importmap block");
    return;
  }
  const next = html.slice(0, block.from) + importMapText() + html.slice(block.to);
  if (next !== html) writeFileSync(htmlPath, next);
}

function importMapProblem() {
  const html = readFileSync(path.join(ROOT, "index.html"), "utf8");
  const block = importMapBlock(html);
  if (!block) return "index.html has no codemirror-importmap block";
  if (html.slice(block.from, block.to) !== importMapText()) return "index.html's import map is not what CODEMIRROR_FILES says — run: node tools/vendor-sync.mjs";
  if (html.indexOf('type="module"') !== -1 && html.indexOf('type="module"') < block.from) return "a module script comes before the import map in index.html";
  if (html.indexOf('rel="modulepreload"') !== -1 && html.indexOf('rel="modulepreload"') < block.from) return "a modulepreload comes before the import map in index.html";
  return null;
}

// Rewrite sw.js's VENDOR_ASSETS from what is actually on disk.
//
// Generated rather than hand-kept for the reason every list in this repo is: a
// file added here and forgotten there is invisible online — the network answers
// — and shows up only on someone's first offline launch, which is the one
// occasion the precache exists for. tools/precache-check.mjs enforces the same
// thing statically, so a hand-edit cannot survive a check run either.
function syncVendorAssets(files) {
  const swPath = path.join(ROOT, "sw.js");
  const sw = readFileSync(swPath, "utf8");
  const start = "// vendor-assets:start";
  const end = "// vendor-assets:end";
  const a = sw.indexOf(start);
  const b = sw.indexOf(end);
  if (a === -1 || b === -1) {
    console.error("  ! sw.js has no vendor-assets block");
    return;
  }
  const body = `const VENDOR_ASSETS = [\n${
    [...files].sort().map((rel) => `  "./${rel}",`).join("\n").replace(/,$/, "")
  }\n];\n`;
  const next = `${sw.slice(0, a + start.length)}\n${body}${sw.slice(b)}`;
  if (next !== sw) writeFileSync(swPath, next);
}

main().catch((error) => {
  console.error("vendor-sync failed:", error.message);
  process.exit(1);
});
