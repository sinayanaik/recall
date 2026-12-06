// A Markdown export as a folder: the .md file, and every picture it shows
// beside it in assets/, with the links rewritten to point there.
//
//   Biology - notes/
//     Biology - notes.md
//     assets/
//       0001-spindle.webp
//       0002-page-3-crop.jpg
//
// A single .md used to leave every picture behind as a link — and in this app
// a picture's link is almost never something another program can open: the
// images bucket is private (its canonical URL is an identifier, not an
// address), a picture pasted offline is a `recall-img:` token that means
// something on this device only, and a crop of a PDF page is a `pdfref:` marker
// that only this app knows how to draw. Opened anywhere else, the notes had
// holes where their pictures were.
//
// This half is pure — no DOM, no network, no IndexedDB — so tools/export-check
// can drive it in plain Node: which links count as pictures, what each file is
// called, how the text is rewritten, what goes in the zip. Fetching the bytes
// and rendering the crops is src/export/markdown-assets.js.

// Every image reference in a piece of text: markdown `![alt](url)` (optional
// `<...>` wrapping and a trailing "title") and raw `<img src=…>`, which the
// notes renderer accepts just as readily. The backup (src/backup/backup.js)
// re-exports this under the same name; it lives here so the export can use it
// without loading the backup.
export const BACKUP_IMAGE_REF_RE = new RegExp(
  "!\\[[^\\]]*\\]\\(\\s*<?([^)\\s<>\"']+)"
  + "|<img\\b[^>]*?\\bsrc\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))",
  "gi"
);

// A `<img src="…&amp;x=1">` in stored HTML holds entity-escaped text; the fetch
// (and the later find-and-replace) both need the real url.
export function decodeImageRefEntities(ref) {
  return String(ref).replace(/&amp;/gi, "&").trim();
}

// The two markers a picture's link can be instead of an address. Spelled here
// rather than imported, because the modules that own them (src/images/
// outbox.js, src/documents/pdf-region-embed.js) cannot be loaded outside a
// browser. tools/export-check.mjs reads both files and fails if they drift.
export const MARKDOWN_LOCAL_IMAGE_SCHEME = "recall-img:";
export const MARKDOWN_PDFREF_SCHEME = "pdfref:";

// The folder the pictures go in, beside the .md.
export const MARKDOWN_ASSET_DIR = "assets";

export const MARKDOWN_ASSET_EXT_BY_TYPE = {
  "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png",
  "image/gif": "gif", "image/svg+xml": "svg", "image/avif": "avif", "image/bmp": "bmp"
};

function matchRef(match) {
  return match[1] || match[2] || match[3] || match[4] || "";
}

// Every picture link in `text` that `keep` accepts, decoded, each once, in the
// order they first appear — so the files are numbered in reading order.
export function markdownAssetRefs(text, { keep = () => true } = {}) {
  const seen = new Set();
  const out = [];
  for (const match of String(text || "").matchAll(BACKUP_IMAGE_REF_RE)) {
    const ref = decodeImageRefEntities(matchRef(match));
    if (!ref || seen.has(ref) || !keep(ref)) continue;
    seen.add(ref);
    out.push(ref);
  }
  return out;
}

// Point every picture in `map` ({ ref: "assets/0001-x.png" }) at its file.
// Only inside a picture's own link: a plain `[see the figure](same-url)` is a
// link the reader wrote and stays one. Inside `<img src>` the address may be
// entity-escaped, so the decoded form is what is looked up.
export function rewriteMarkdownAssetRefs(text, map) {
  const source = String(text ?? "");
  if (!map || !Object.keys(map).length) return source;
  return source.replace(BACKUP_IMAGE_REF_RE, (whole, ...groups) => {
    const raw = groups[0] || groups[1] || groups[2] || groups[3] || "";
    if (!raw) return whole;
    const local = map[decodeImageRefEntities(raw)];
    if (!local) return whole;
    // The captured text sits at the end of the match for the markdown form and
    // for every <img> form, so the last occurrence is the one to swap.
    const at = whole.lastIndexOf(raw);
    if (at < 0) return whole;
    return whole.slice(0, at) + local + whole.slice(at + raw.length);
  });
}

// A file name a Markdown link can hold as it is, in any viewer: letters,
// digits, dot, dash and underscore. A space would need `<…>` or `%20`, which
// not every viewer reads.
export function markdownSafeSegment(value, fallback = "picture") {
  const cleaned = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60)
    .replace(/[-.]+$/g, "");
  return cleaned || fallback;
}

function refStem(ref) {
  if (ref.startsWith(MARKDOWN_PDFREF_SCHEME)) {
    const body = ref.slice(MARKDOWN_PDFREF_SCHEME.length);
    const page = Number.parseInt(body, 10);
    const pageName = Number.isInteger(page) && page > 0 ? `page-${page}` : "page";
    const canvas = body.split(":")[2] === "canvas";
    return canvas ? `canvas-${pageName}` : `${pageName}-crop`;
  }
  if (ref.startsWith(MARKDOWN_LOCAL_IMAGE_SCHEME) || /^data:/i.test(ref)) return "picture";
  let last = ref.split("?")[0].split("#")[0].split("/").pop() || "";
  try { last = decodeURIComponent(last); } catch { /* keep it as written */ }
  return last.replace(/\.[^.]+$/, "");
}

// `0001-spindle.webp`: numbered in reading order, so the folder lists in the
// order the pictures appear, with the original name kept where there is one.
// `used` is the set of names already given in this export.
export function markdownAssetName(ref, type, index, used = new Set()) {
  const value = String(ref || "");
  const stem = markdownSafeSegment(refStem(value), "picture");
  const fromUrl = /^https?:/i.test(value) ? /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(value)?.[1] : "";
  const ext = MARKDOWN_ASSET_EXT_BY_TYPE[String(type || "").split(";")[0].trim().toLowerCase()]
    || (fromUrl ? fromUrl.toLowerCase() : "")
    || "img";
  const number = String(index + 1).padStart(4, "0");
  let name = `${number}-${stem}.${ext}`;
  let n = 2;
  while (used.has(name)) name = `${number}-${stem}-${n++}.${ext}`;
  used.add(name);
  return name;
}

function encodeUtf8(text) {
  return new TextEncoder().encode(text);
}

// What goes in the zip, in order: the .md, the assets/ folder itself (always,
// so the layout is the same whether or not there were pictures, and unzipping
// makes the folder even when it is empty), then every picture.
//
// `baseName` names both the folder and the .md in it. `assets` is
// [{ name, data: Uint8Array }].
export function markdownBundleEntries(baseName, markdown, assets = []) {
  const base = String(baseName || "").trim() || "recall";
  const entries = [
    { name: `${base}/${base}.md`, data: encodeUtf8(String(markdown ?? "")) },
    { name: `${base}/${MARKDOWN_ASSET_DIR}/`, data: new Uint8Array(0) }
  ];
  for (const asset of assets) {
    entries.push({ name: `${base}/${MARKDOWN_ASSET_DIR}/${asset.name}`, data: asset.data });
  }
  return entries;
}
