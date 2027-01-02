// The placeholder below is replaced with the deploying commit's short SHA by
// .github/workflows/deploy.yml at publish time. It is never typed.
//
// It used to be a hand-edited YYYYMMDD-NN string in four files that all had to
// agree, and twice they did not: commit d7a92e2 shipped 177 lines of
// app.js/index.html/styles.css changes with the stamp left at 20260807-02 and
// this file untouched, so CACHE_NAME never changed, no new worker installed,
// and every existing install kept being served the previous bundle cache-first.
// A CI check policed that, but a check that fires after you already typed the
// wrong thing is a worse answer than not typing it: the commit SHA changes on
// every commit by construction, so a release can no longer forget to bump.
const CACHE_NAME = "recall-__BUILD__";

// The release stamp, derived from CACHE_NAME rather than repeated, so APP_SHELL
// below cannot disagree with it.
const STAMP = CACHE_NAME.slice("recall-".length);

// How long a same-origin request may stall before the cached copy is served
// instead. The failure this exists for is NOT being offline — that fails fast
// and always fell back correctly. It's a network that is up but answers
// nothing: a dead cell, a captive portal, hotel wifi. There, `fetch` neither
// resolves nor rejects for tens of seconds, and a network-first handler with no
// timeout hangs the whole app on a launch it could have served from cache in
// 200ms. Measured against a server that accepts and never answers, with all 91
// assets already precached: the app never painted at all (still waiting past
// 140s); with this, it is fully loaded in 2.7s. The network response still
// lands — it just updates the cache in the background instead of holding the
// page hostage. Navigations no longer wait on it at all when a shell is cached
// (see sameOriginNetworkFirst); this is for the other unstamped requests.
const NETWORK_TIMEOUT_MS = 2500;

// A versioned asset (app.js?v=…, styles.css?v=…) that misses the cache gets a
// much longer budget than the HTML does, because the two failures are not
// comparable. Falling back on the HTML costs one launch of freshness; falling
// back on app.js means there is no correct copy to serve at all — the only
// other option is the PREVIOUS release's bundle under the new URL, which runs
// old code inside new markup. 2.5s was routinely exceeded by a 1.4MB app.js on
// mobile data while being unreachable on the developer's wifi, which is exactly
// why this only ever broke for other people.
const ASSET_NETWORK_TIMEOUT_MS = 15000;

// Resolve `null` instead of waiting forever.
//
// Every "the app hung with a blank page" report in this repo traces back to a
// fetch with no ceiling on it. `fetch` does not have one of its own: offline
// fails fast, but a connection that is accepted and then never answered leaves
// the promise pending for as long as the browser feels like it, and a
// respondWith() waiting on that is a request the page can never finish.
//
// Deliberately resolves rather than rejects, and deliberately lets the
// underlying request keep running: the caller decides what a null means (a
// cached copy, a Response.error()), and a late arrival can still populate the
// cache for next time.
function withNetworkTimeout(promise, ms) {
  return Promise.race([
    promise.catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ms))
  ]);
}

// Uploaded images live in the user's own Supabase Storage bucket, on a
// different origin from both the app and the CDN — so nothing here used to
// intercept them and EVERY image in EVERY deck was a broken icon offline.
// They get their own cache, deliberately NOT versioned with CACHE_NAME: an app
// update must not throw away a library's worth of images that would then have
// to be re-downloaded (and are unavailable offline until they are). The
// activate sweep below spares it by name for the same reason.
const IMAGE_CACHE_NAME = "recall-images-v1";

// The vendored third-party libraries (see vendor/ and tools/vendor-sync.mjs).
//
// NOT versioned with CACHE_NAME, and that is the entire point. Every one of
// these URLs carries its library's version in the PATH, so the bytes behind a
// URL never change — and a cache keyed to the commit sha would therefore throw
// away ~920KB of files that are still perfectly correct on every single deploy,
// then have to fetch them all again. That is precisely what used to happen to
// the CDN copies of these libraries, and it is why a release left every install
// unable to launch offline until it had been online again.
//
// Spared by name in the activate sweep, exactly as the image cache is.
const VENDOR_CACHE_NAME = "recall-vendor-v1";

// The libraries that are still fetched from cdn.jsdelivr.net — mermaid, jszip,
// nomnoml+graphre, turndown+its plugin, and their friends. Same reasoning:
// their URLs are version-pinned and immutable, so a release has no business
// invalidating them. mermaid alone is 3.3MB, and re-downloading it on every
// deploy is how a device that was updated on wifi still had no diagrams on the
// train afterwards.
const CDN_CACHE_NAME = "recall-cdn-v1";

// The dictionary (dictionary/en-2/, src/dictionary/lookup.js). The PAGE fills
// this one, in the background and as words are looked up;
// the worker only has to leave it alone — across a release, and when one of its
// files is fetched (the fetch handler below steps aside for dictionary/). Named
// by the dictionary's own edition, so a new edition is a new cache and the old
// one goes in the next sweep.
const DICTIONARY_CACHE_NAME = "recall-dictionary-en-2";
// The Hindi beside it (dictionary/hi-3/, src/dictionary/hindi.js), kept the same way.
const HINDI_CACHE_NAME = "recall-dictionary-hi-3";

// A .recall file shared to the installed app from the system share sheet
// (manifest.webmanifest → share_target). The share arrives as a POST, which a
// static site cannot answer — so the worker answers it: the file is parked
// here, the page is sent to `./?share-target=1`, and src/pwa/incoming-files.js
// takes it from here and deletes it. Spared on activate like the caches below,
// because a share that lands in the moment an update activates must not be
// thrown away with the old release.
const SHARE_TARGET_CACHE_NAME = "recall-share-target-v1";

const SHARE_TARGET_PREFIX = "./__share-target/";

// Objects are written at immutable, randomly-named paths (see
// uploadImageToSupabase), so a cache hit is always correct and there is no
// revalidation to do. Keep a ceiling anyway — an image-heavy EPUB import is
// hundreds of uploads and this would otherwise grow without limit.
//
// The trim below drops the oldest keys in the cache's own iteration order.
// Both the fetch handler and the cache-images warm loop re-put() an entry on
// every hit, which moves it to the end of that order — so "oldest" tracks last
// USE, not last insert. Without that touch, a ceiling below the size of the
// library was actively harmful: warming deck B evicted deck A's images,
// opening A re-warmed and evicted B, and no deck was ever warm.
//
// The touch fixes WHICH images get evicted; the ceiling decides whether any
// need to be. A ceiling below the library's image count still guarantees churn
// however good the eviction order is, and every eviction is a full re-download
// the next time that image is viewed, warmed by a sync, or packed into a
// backup — which is what a runaway egress bill actually looks like.
//
// 1500 was chosen against an assumed 200-400KB per image. Measured against a
// real library instead (a 3300-image backup archive at 208MB) the average is
// nearer 60KB, because the default 1600px WebP level (src/images/compress.js)
// compresses far better than that guess: the old ceiling was reserving ~500MB
// of headroom to store ~90MB.
// At this ceiling the same library fits entirely, so a device re-downloads each
// image once, ever, rather than continuously.
const IMAGE_CACHE_LIMIT = 6000;

// A count is only a proxy for bytes, and a library of large photographs would
// hit a real quota long before 6000 of them. The origin's own storage is the
// authority, so the trim also stops when the image cache has pushed total usage
// past this share of the quota — deck data lives in the same bucket (IndexedDB)
// and must never be the thing squeezed out to hold pictures.
const IMAGE_CACHE_MAX_QUOTA_FRACTION = 0.6;

// How much of the cache to drop when the quota guard trips. Deliberately a
// slice rather than a computed exact figure: usage covers IndexedDB and the app
// shell too, so there is no honest per-image average to divide by. Trimming
// repeatedly by a fixed fraction converges without needing one.
const IMAGE_CACHE_QUOTA_TRIM_FRACTION = 0.1;

// trimImageCache materialises every key in the cache, so calling it after each
// individual put is O(n) work per image on the one thread every image request
// is routed through. Batch it.
const IMAGE_TRIM_INTERVAL = 50;
let imagePutsSinceTrim = 0;

// How many warm fetches run at once. Serial warming held the connection pool
// while the user was looking at a note whose images needed those same
// connections; unbounded parallelism would be just as bad the other way.
const IMAGE_WARM_CONCURRENCY = 5;

// Both bucket URL shapes count as ours. `/object/public/` is the canonical
// identifier that lives in the markdown; `/object/sign/` is what the page
// actually fetches now that the buckets are private (see
// src/cloud/storage-urls.js). Recognising only the first would send every real
// image request straight past this worker to the network — which is to say,
// offline reading would have stopped working the day the buckets were locked.
function isSupabaseImageUrl(url) {
  return url.hostname.endsWith(".supabase.co")
    && (url.pathname.includes("/storage/v1/object/public/")
      || url.pathname.includes("/storage/v1/object/sign/"));
}

// ...and a figure the page is loading out of the reader's OWN bucket (see
// src/cloud/s3-images.js). Recognised by its shape alone, deliberately: this
// worker is stopped and restarted whenever the browser likes, and anything the
// page told it would be gone by the next request. A bucket image is a
// path-style presigned GET whose key starts `recall-images/<host>/`, and the
// host in the key is the host of the figure's canonical identifier — which is
// what lets imageCacheKey below rebuild that identifier with nothing stored.
const BUCKET_IMAGE_PATH_RE = /^\/[^/]+\/recall-images\/([^/]+)\/(.+)$/;

function bucketImageParts(url) {
  if (!url.searchParams.has("X-Amz-Signature")) return null;
  const match = BUCKET_IMAGE_PATH_RE.exec(url.pathname);
  if (!match) return null;
  let path;
  try {
    // The signer encodes each segment (s3UriEncode); the canonical identifier
    // is encodeURI over the raw path (supabase-js getPublicUrl). Decoded here,
    // re-encoded below, so the two spellings meet on one string.
    path = match[2].split("/").map((segment) => decodeURIComponent(segment)).join("/");
  } catch (_) {
    return null;
  }
  return { host: match[1], path };
}

function isBucketImageUrl(url) {
  return Boolean(bucketImageParts(url));
}

// ONE cache entry per image, whatever signature happens to be on the request.
//
// A signed URL carries a `?token=…` JWT and re-signing mints a different one, so
// caching by the request URL verbatim would store a fresh copy of every image
// every time its signature was refreshed — an unbounded cache of duplicates, and
// a guaranteed miss on the canonical URL the app falls back to when it cannot
// sign at all (offline, or signed out). Both shapes are normalised to the
// canonical `/object/public/…` form with no query, which is also exactly what
// cacheUploadedImageOffline writes under and what the warm-on-pull message
// sends. That is what keeps the offline fallback in the page-side resolver
// honest: it hands the <img> a URL this cache can already answer.
function imageCacheKey(rawUrl) {
  try {
    const url = new URL(rawUrl);
    // A figure from the reader's bucket is filed under the SAME entry as the
    // Supabase copy of it: the canonical identifier, rebuilt from the key.
    // One entry per figure whichever storage it came from — which is what lets
    // a figure cached before it moved still show offline after, and what the
    // page's offline fallback (the canonical URL) finds.
    const bucket = bucketImageParts(url);
    if (bucket) return `https://${bucket.host}/storage/v1/object/public/images/${encodeURI(bucket.path)}`;
    url.search = "";
    url.hash = "";
    url.pathname = url.pathname.replace("/storage/v1/object/sign/", "/storage/v1/object/public/");
    return url.toString();
  } catch (_) {
    return rawUrl;
  }
}

// True when the origin is using more of its quota than images are allowed to
// account for. Best-effort: a browser that doesn't implement estimate(), or
// reports no quota, simply leaves the count ceiling in charge rather than
// trimming on a guess.
async function imageCacheOverQuota() {
  try {
    if (!navigator.storage?.estimate) return false;
    const { usage, quota } = await navigator.storage.estimate();
    if (!usage || !quota) return false;
    return usage > quota * IMAGE_CACHE_MAX_QUOTA_FRACTION;
  } catch (_) {
    return false;
  }
}

async function trimImageCache() {
  imagePutsSinceTrim = 0;
  const cache = await caches.open(IMAGE_CACHE_NAME);
  let keys = await cache.keys();
  if (keys.length > IMAGE_CACHE_LIMIT) {
    const excess = keys.slice(0, keys.length - IMAGE_CACHE_LIMIT);
    await Promise.all(excess.map((key) => cache.delete(key)));
    keys = keys.slice(excess.length);
  }
  // Checked after the count trim, so the cheap ceiling does the ordinary work
  // and estimate() is only consulted for the case it exists for: fewer, much
  // larger images than the count assumes.
  if (keys.length && await imageCacheOverQuota()) {
    const drop = Math.max(1, Math.floor(keys.length * IMAGE_CACHE_QUOTA_TRIM_FRACTION));
    console.warn(`[sw] image cache trimmed by ${drop} entries — origin storage is near its quota`);
    await Promise.all(keys.slice(0, drop).map((key) => cache.delete(key)));
  }
}

function maybeTrimImageCache() {
  imagePutsSinceTrim += 1;
  if (imagePutsSinceTrim < IMAGE_TRIM_INTERVAL) return Promise.resolve();
  return trimImageCache();
}

// Fetch an image in a form that can actually be stored.
//
// The rendered <img> carries no crossorigin attribute, so its request is
// no-cors and fetching IT yields an opaque response: status 0, ok === false,
// and cache.put throws on it. That is why this cache was, in practice, only
// ever written by the upload and warm paths — every image viewed on a device
// that had not uploaded it went to the network on every single load, forever.
// Re-requesting the same URL in CORS mode gets a real, inspectable, cacheable
// response (Supabase Storage sends Access-Control-Allow-Origin: *), and a CORS
// response renders in an <img> just fine.
function fetchImageForCache(url) {
  return fetch(new Request(url, { mode: "cors", credentials: "omit" }));
}

// Same-origin app shell, precached on install.
//
// The ?v= strings must match index.html's <link>/<script> exactly — the cache
// is keyed by full URL, so a stale one here precaches a file the page never
// asks for and leaves the real one to the handlers below. They are built from
// STAMP rather than typed out, and index.html's two are substituted from the
// same commit SHA by the same deploy step, so they cannot disagree.
//
// Deliberately NOT cached with addAll. addAll is atomic: one 5xx on one icon
// rejects the whole install, the new worker never activates, and that client
// keeps being served the old release forever with the error swallowed by the
// .catch() on registration.update(). Individual puts mean a flaky asset costs
// that one asset, which the miss handler and repairCdnCache can both recover.
const APP_SHELL = [
  "./",
  `./styles/01-tokens.css?v=${STAMP}`,
  `./styles/02-shell.css?v=${STAMP}`,
  `./styles/03-toolbar.css?v=${STAMP}`,
  `./styles/04-import.css?v=${STAMP}`,
  `./styles/05-study.css?v=${STAMP}`,
  `./styles/06-rendered.css?v=${STAMP}`,
  `./styles/07-library.css?v=${STAMP}`,
  `./styles/08-panels.css?v=${STAMP}`,
  `./styles/09-all-cards.css?v=${STAMP}`,
  `./styles/10-editor.css?v=${STAMP}`,
  `./styles/11-chrome.css?v=${STAMP}`,
  `./styles/12-notes.css?v=${STAMP}`,
  `./styles/13-quick-notes.css?v=${STAMP}`,
  `./styles/13a-section-style.css?v=${STAMP}`,
  `./styles/14-selection.css?v=${STAMP}`,
  `./styles/15-headings.css?v=${STAMP}`,
  `./styles/16-mobile-reading.css?v=${STAMP}`,
  `./styles/17-toc-fold.css?v=${STAMP}`,
  `./styles/18-paged-notes.css?v=${STAMP}`,
  `./styles/19-notes-chunks.css?v=${STAMP}`,
  `./styles/20-broken-images.css?v=${STAMP}`,
  `./styles/21-app-info-project.css?v=${STAMP}`,
  `./styles/22-selection-bar.css?v=${STAMP}`,
  `./styles/23-highlight-marks.css?v=${STAMP}`,
  `./styles/24-highlight-tools.css?v=${STAMP}`,
  `./styles/25-sync-report.css?v=${STAMP}`,
  `./styles/26-highlights-panel-rows.css?v=${STAMP}`,
  `./styles/27-highlight-notes.css?v=${STAMP}`,
  `./styles/28-export-highlights.css?v=${STAMP}`,
  `./styles/29-print-safe-rendered.css?v=${STAMP}`,
  `./styles/30-signed-out-chip.css?v=${STAMP}`,
  `./styles/31-touch-selection.css?v=${STAMP}`,
  `./styles/32-touch-select.css?v=${STAMP}`,
  `./styles/33-reading-chrome.css?v=${STAMP}`,
  `./styles/35-notes-menu.css?v=${STAMP}`,
  `./styles/36-document.css?v=${STAMP}`,
  `./styles/37-document-chrome.css?v=${STAMP}`,
  `./styles/38-reading-rail.css?v=${STAMP}`,
  `./styles/39-document-export.css?v=${STAMP}`,
  `./styles/40-image-controls.css?v=${STAMP}`,
  `./styles/41-image-compress.css?v=${STAMP}`,
  `./styles/42-highlight-badge.css?v=${STAMP}`,
  `./styles/43-drawer-highlights.css?v=${STAMP}`,
  `./styles/44-highlights-editor.css?v=${STAMP}`,
  `./styles/45-toc-rows.css?v=${STAMP}`,
  `./styles/46-highlight-cycle.css?v=${STAMP}`,
  `./styles/47-broken-image.css?v=${STAMP}`,
  `./styles/48-reading-chrome.css?v=${STAMP}`,
  `./styles/49-highlights-only.css?v=${STAMP}`,
  `./styles/50-image-width.css?v=${STAMP}`,
  `./styles/51-tablet-fit.css?v=${STAMP}`,
  `./styles/52-ink.css?v=${STAMP}`,
  `./styles/53-handwriting.css?v=${STAMP}`,
  `./styles/54-stacking.css?v=${STAMP}`,
  `./styles/55-code-copy-label.css?v=${STAMP}`,
  `./styles/56-pen-text.css?v=${STAMP}`,
  `./styles/57-note-link-browser.css?v=${STAMP}`,
  `./styles/58-block-style.css?v=${STAMP}`,
  `./styles/59-block-actions.css?v=${STAMP}`,
  `./styles/60-pdf-region-embed.css?v=${STAMP}`,
  `./styles/61-frame-card-answer-editable.css?v=${STAMP}`,
  `./styles/62-frame-card-draggable.css?v=${STAMP}`,
  `./styles/63-notes-fold-twisty.css?v=${STAMP}`,
  `./styles/64-notes-tight-padding.css?v=${STAMP}`,
  `./styles/65-bucket-settings.css?v=${STAMP}`,
  `./styles/66-code-marks.css?v=${STAMP}`,
  `./styles/67-focus-fold.css?v=${STAMP}`,
  `./styles/68-job-console.css?v=${STAMP}`,
  `./styles/69-repaint-stability.css?v=${STAMP}`,
  `./styles/70-selection-compact.css?v=${STAMP}`,
  `./styles/71-dialog-fit.css?v=${STAMP}`,
  `./styles/72-ink-paper.css?v=${STAMP}`,
  `./styles/73-ink-panel.css?v=${STAMP}`,
  `./styles/74-smart-highlight.css?v=${STAMP}`,
  `./styles/75-highlight-stability.css?v=${STAMP}`,
  `./styles/76-home.css?v=${STAMP}`,
  `./styles/77-shutdown.css?v=${STAMP}`,
  `./styles/78-sync-safety.css?v=${STAMP}`,
  `./styles/79-tab-text.css?v=${STAMP}`,
  `./styles/80-reading-progress.css?v=${STAMP}`,
  `./styles/81-pdf-contents-edit.css?v=${STAMP}`,
  `./styles/82-export-themes.css?v=${STAMP}`,
  `./styles/83-teleprompter.css?v=${STAMP}`,
  `./styles/84-toasts.css?v=${STAMP}`,
  `./styles/85-resume.css?v=${STAMP}`,
  `./styles/86-heading-numbers.css?v=${STAMP}`,
  `./styles/87-web-import.css?v=${STAMP}`,
  `./styles/88-annotations.css?v=${STAMP}`,
  `./styles/89-style-popover.css?v=${STAMP}`,
  `./styles/90-library-kinds.css?v=${STAMP}`,
  `./styles/91-ink-rail-inline.css?v=${STAMP}`,
  `./styles/92-extensions.css?v=${STAMP}`,
  `./styles/93-pdf-margins.css?v=${STAMP}`,
  `./styles/94-paper-tones.css?v=${STAMP}`,
  `./styles/95-library-search.css?v=${STAMP}`,
  `./styles/96-md-pdf.css?v=${STAMP}`,
  `./styles/97-diagram.css?v=${STAMP}`,
  `./styles/98-block-inline.css?v=${STAMP}`,
  `./styles/99-split-parts.css?v=${STAMP}`,
  `./styles/a0-canvas-tools.css?v=${STAMP}`,
  `./styles/a1-view-only.css?v=${STAMP}`,
  `./styles/a2-canvas-setup.css?v=${STAMP}`,
  `./styles/a3-canvas-type.css?v=${STAMP}`,
  `./styles/a4-block-scale.css?v=${STAMP}`,
  `./styles/a5-section-lines.css?v=${STAMP}`,
  `./styles/a6-list-lead.css?v=${STAMP}`,
  `./styles/a7-code-lines.css?v=${STAMP}`,
  `./styles/a8-canvas-feed.css?v=${STAMP}`,
  `./styles/a9-canvas-pages-panel.css?v=${STAMP}`,
  `./styles/b0-callouts.css?v=${STAMP}`,
  `./styles/b1-slash-menu.css?v=${STAMP}`,
  `./styles/b2-notes-live.css?v=${STAMP}`,
  `./styles/b3-callout-editor.css?v=${STAMP}`,
  `./styles/b4-mermaid-builder.css?v=${STAMP}`,
  `./styles/b5-notes-map.css?v=${STAMP}`,
  `./styles/b6-heading-ink.css?v=${STAMP}`,
  `./styles/b7-my-files.css?v=${STAMP}`,
  `./styles/b8-web-search.css?v=${STAMP}`,
  `./styles/b9-words.css?v=${STAMP}`,
  `./styles/c0-phone-fit.css?v=${STAMP}`,
  // The module entry point. Everything it imports is stamped with the same
  // ?v=, so those URLs change with every release too — which is what lets the
  // cache-first handler below serve them without revalidating and still never
  // mix a new entry point with an old dependency. As the split proceeds, each
  // new module must be added here: a module missing from this list still works
  // (the miss handler fetches and caches it) but is absent on a first offline
  // launch, which is precisely the case this precache exists for. CI compares
  // this list against the files on disk.
  `./src/main.js?v=${STAMP}`,
  `./src/backup/archive-format.js?v=${STAMP}`,
  `./src/backup/backup.js?v=${STAMP}`,
  `./src/backup/broken-images.js?v=${STAMP}`,
  `./src/backup/documents.js?v=${STAMP}`,
  `./src/backup/history.js?v=${STAMP}`,
  `./src/backup/job-console.js?v=${STAMP}`,
  `./src/backup/library-state.js?v=${STAMP}`,
  `./src/backup/restore.js?v=${STAMP}`,
  `./src/backup/share-dialog.js?v=${STAMP}`,
  `./src/backup/viewer-pack.js?v=${STAMP}`,
  `./src/backup/viewer-render.js?v=${STAMP}`,
  `./src/backup/viewer-shell.js?v=${STAMP}`,
  `./src/images/keep-web-images.js?v=${STAMP}`,
  `./src/backup/share-import.js?v=${STAMP}`,
  `./src/backup/zip-lite.js?v=${STAMP}`,
  `./src/extensions/catalog.js?v=${STAMP}`,
  `./src/extensions/extension-store.js?v=${STAMP}`,
  `./src/boot.js?v=${STAMP}`,
  `./src/cards/all-cards-edit.js?v=${STAMP}`,
  `./src/cards/all-cards.js?v=${STAMP}`,
  `./src/cards/card-status.js?v=${STAMP}`,
  `./src/cards/card-view.js?v=${STAMP}`,
  `./src/cards/deck-actions.js?v=${STAMP}`,
  `./src/cards/new-deck.js?v=${STAMP}`,
  `./src/cards/question-fit.js?v=${STAMP}`,
  `./src/cards/study.js?v=${STAMP}`,
  `./src/cards/swipe.js?v=${STAMP}`,
  `./src/cloud/auth.js?v=${STAMP}`,
  `./src/cloud/deck-list.js?v=${STAMP}`,
  `./src/cloud/drive-client.js?v=${STAMP}`,
  `./src/cloud/drive-files.js?v=${STAMP}`,
  `./src/cloud/folder-sync.js?v=${STAMP}`,
  `./src/cloud/callout-sync.js?v=${STAMP}`,
  `./src/cloud/net.js?v=${STAMP}`,
  `./src/cloud/s3-config.js?v=${STAMP}`,
  `./src/cloud/s3-config-sync.js?v=${STAMP}`,
  `./src/cloud/s3-files.js?v=${STAMP}`,
  `./src/cloud/s3-images.js?v=${STAMP}`,
  `./src/cloud/s3-sign.js?v=${STAMP}`,
  `./src/cloud/storage-urls.js?v=${STAMP}`,
  `./src/cloud/style-sync.js?v=${STAMP}`,
  `./src/cloud/supabase-client.js?v=${STAMP}`,
  `./src/cloud/web-decks.js?v=${STAMP}`,
  `./src/core/build.js?v=${STAMP}`,
  `./src/core/constants.js?v=${STAMP}`,
  `./src/core/dom.js?v=${STAMP}`,
  `./src/core/gesture.js?v=${STAMP}`,
  `./src/core/word-bounds.js?v=${STAMP}`,
  `./src/core/lib-guard.js?v=${STAMP}`,
  `./src/core/lib-loader.js?v=${STAMP}`,
  `./src/core/pdfjs-patches.js?v=${STAMP}`,
  `./src/core/state.js?v=${STAMP}`,
  `./src/core/text.js?v=${STAMP}`,
  `./src/dictionary/context.js?v=${STAMP}`,
  `./src/dictionary/download.js?v=${STAMP}`,
  `./src/dictionary/download-worker.js?v=${STAMP}`,
  `./src/dictionary/lookup-text.js?v=${STAMP}`,
  `./src/dictionary/lookup.js?v=${STAMP}`,
  `./src/dictionary/popup.js?v=${STAMP}`,
  `./src/dictionary/files.js?v=${STAMP}`,
  `./src/dictionary/hindi.js?v=${STAMP}`,
  `./src/dictionary/saved-marks.js?v=${STAMP}`,
  `./src/dictionary/say.js?v=${STAMP}`,
  `./src/dictionary/settings.js?v=${STAMP}`,
  `./src/dictionary/show.js?v=${STAMP}`,
  `./src/dictionary/speak.js?v=${STAMP}`,
  `./src/dictionary/word-mark.js?v=${STAMP}`,
  `./src/documents/blank-pdf.js?v=${STAMP}`,
  `./src/documents/block-actions-popover.js?v=${STAMP}`,
  `./src/documents/canvas-page-menu.js?v=${STAMP}`,
  `./src/documents/block-style.js?v=${STAMP}`,
  `./src/documents/block-style-bar.js?v=${STAMP}`,
  `./src/documents/pdf-export.js?v=${STAMP}`,
  `./src/documents/pdf-block-editor.js?v=${STAMP}`,
  `./src/documents/pdf-block-inline.js?v=${STAMP}`,
  `./src/documents/block-place.js?v=${STAMP}`,
  `./src/documents/pdf-blocks.js?v=${STAMP}`,
  `./src/documents/doc-scrollers.js?v=${STAMP}`,
  `./src/documents/doc-slot.js?v=${STAMP}`,
  `./src/documents/block-measure.js?v=${STAMP}`,
  `./src/documents/notebook.js?v=${STAMP}`,
  `./src/documents/notebook-migrate.js?v=${STAMP}`,
  `./src/documents/pdf-highlights.js?v=${STAMP}`,
  `./src/documents/pdf-ink.js?v=${STAMP}`,
  `./src/documents/pdf-multi-actions.js?v=${STAMP}`,
  `./src/documents/pdf-margins.js?v=${STAMP}`,
  `./src/documents/paper-menu.js?v=${STAMP}`,
  `./src/format/paper-tones.js?v=${STAMP}`,
  `./src/format/paper-palette.js?v=${STAMP}`,
  `./src/documents/pdf-margins-core.js?v=${STAMP}`,
  `./src/documents/pdf-replace.js?v=${STAMP}`,
  `./src/documents/md-pdf/anchors.js?v=${STAMP}`,
  `./src/documents/md-pdf/assets.js?v=${STAMP}`,
  `./src/documents/md-pdf/breaks.js?v=${STAMP}`,
  `./src/documents/md-pdf/build.js?v=${STAMP}`,
  `./src/documents/md-pdf/dialog.js?v=${STAMP}`,
  `./src/documents/md-pdf/fonts-core.js?v=${STAMP}`,
  `./src/documents/md-pdf/fonts.js?v=${STAMP}`,
  `./src/documents/md-pdf/layout.js?v=${STAMP}`,
  `./src/documents/md-pdf/parts.js?v=${STAMP}`,
  `./src/documents/md-pdf/save.js?v=${STAMP}`,
  `./src/documents/md-pdf/woff.js?v=${STAMP}`,
  `./src/documents/md-pdf/writer.js?v=${STAMP}`,
  `./src/documents/pdf-switcher.js?v=${STAMP}`,
  `./src/documents/pdf-timing.js?v=${STAMP}`,
  `./src/documents/pdf-render-worker.js?v=${STAMP}`,
  `./src/documents/pdf-image-keep.js?v=${STAMP}`,
  `./src/documents/pdf-pictures.js?v=${STAMP}`,
  `./src/documents/pdf-multi.js?v=${STAMP}`,
  `./src/documents/pdf-bookmarks.js?v=${STAMP}`,
  `./src/documents/pdf-dest.js?v=${STAMP}`,
  `./src/documents/pdf-links.js?v=${STAMP}`,
  `./src/documents/pdf-outline.js?v=${STAMP}`,
  `./src/documents/pdf-outline-drag.js?v=${STAMP}`,
  `./src/documents/pdf-page-notes.js?v=${STAMP}`,
  `./src/documents/pdf-region-download.js?v=${STAMP}`,
  `./src/documents/pdf-text-layer.js?v=${STAMP}`,
  `./src/documents/pdf-region-embed.js?v=${STAMP}`,
  `./src/documents/pdf-region-marks.js?v=${STAMP}`,
  `./src/documents/pdf-shapes.js?v=${STAMP}`,
  `./src/documents/pdf-connectors.js?v=${STAMP}`,
  `./src/documents/pdf-diagram-layer.js?v=${STAMP}`,
  `./src/documents/canvas-selection.js?v=${STAMP}`,
  `./src/documents/canvas-dismiss.js?v=${STAMP}`,
  `./src/documents/page-handoff.js?v=${STAMP}`,
  `./src/documents/region-card.js?v=${STAMP}`,
  `./src/documents/page-clipboard.js?v=${STAMP}`,
  `./src/documents/middle-pan.js?v=${STAMP}`,
  `./src/documents/page-pointer.js?v=${STAMP}`,
  `./src/documents/view-only.js?v=${STAMP}`,
  `./src/documents/canvas-setup.js?v=${STAMP}`,
  `./src/documents/canvas-extent.js?v=${STAMP}`,
  `./src/documents/canvas-page-list.js?v=${STAMP}`,
  `./src/documents/canvas-pages-panel.js?v=${STAMP}`,
  `./src/documents/canvas-page-thumbs.js?v=${STAMP}`,
  `./src/documents/canvas-drawer-pages.js?v=${STAMP}`,
  `./src/documents/page-grow-preview.js?v=${STAMP}`,
  `./src/documents/canvas-setup-dialog.js?v=${STAMP}`,
  `./src/documents/canvas-feed.js?v=${STAMP}`,
  `./src/documents/canvas-feed-dialog.js?v=${STAMP}`,
  `./src/documents/canvas-flow.js?v=${STAMP}`,
  `./src/documents/canvas-sizing.js?v=${STAMP}`,
  `./src/documents/card-canvas-style.js?v=${STAMP}`,
  `./src/documents/notes-grip.js?v=${STAMP}`,
  `./src/documents/canvas-drop.js?v=${STAMP}`,
  `./src/documents/web-clip-drop.js?v=${STAMP}`,
  `./src/documents/pdf-guides.js?v=${STAMP}`,
  `./src/render/snap-guides.js?v=${STAMP}`,
  `./src/documents/pdf-shape-panel.js?v=${STAMP}`,
  `./src/documents/pdf-shape-text.js?v=${STAMP}`,
  `./src/documents/pdf-shape-text-format.js?v=${STAMP}`,
  `./src/documents/pdf-shape-markdown.js?v=${STAMP}`,
  `./src/documents/pdf-shape-style-popover.js?v=${STAMP}`,
  `./src/documents/pdf-lib-shapes.js?v=${STAMP}`,
  `./src/documents/pdf-annot-export.js?v=${STAMP}`,
  `./src/documents/pdf-region-resize.js?v=${STAMP}`,
  `./src/documents/pdf-region.js?v=${STAMP}`,
  `./src/documents/pdf-reading-path.js?v=${STAMP}`,
  `./src/documents/pdf-teleprompter.js?v=${STAMP}`,
  `./src/documents/pdf-smart-highlight.js?v=${STAMP}`,
  `./src/documents/pdf-selection.js?v=${STAMP}`,
  `./src/documents/pdf-store.js?v=${STAMP}`,
  `./src/documents/pdf-toc.js?v=${STAMP}`,
  `./src/documents/pdf-toc-arrange.js?v=${STAMP}`,
  `./src/documents/pdf-view.js?v=${STAMP}`,
  `./src/editor/highlight-mirror.js?v=${STAMP}`,
  `./src/editor/markdown-keys.js?v=${STAMP}`,
  `./src/editor/text-transforms.js?v=${STAMP}`,
  `./src/editor/toolbar-actions.js?v=${STAMP}`,
  `./src/editor/toolbars.js?v=${STAMP}`,
  `./src/editor/triple-click.js?v=${STAMP}`,
  `./src/export/decks.js?v=${STAMP}`,
  `./src/export/docx.js?v=${STAMP}`,
  `./src/export/html.js?v=${STAMP}`,
  `./src/export/images.js?v=${STAMP}`,
  `./src/export/markdown.js?v=${STAMP}`,
  `./src/export/markdown-assets.js?v=${STAMP}`,
  `./src/export/markdown-assets-core.js?v=${STAMP}`,
  `./src/export/notes-body.js?v=${STAMP}`,
  `./src/export/pdf.js?v=${STAMP}`,
  `./src/export/run.js?v=${STAMP}`,
  `./src/export/canvas-html.js?v=${STAMP}`,
  `./src/export/canvas-data.js?v=${STAMP}`,
  `./src/export/sql.js?v=${STAMP}`,
  `./src/export/theme-dialog.js?v=${STAMP}`,
  `./src/export/themes.js?v=${STAMP}`,
  `./src/export/zip.js?v=${STAMP}`,
  `./src/format/cloze.js?v=${STAMP}`,
  `./src/format/code-highlight.js?v=${STAMP}`,
  `./src/format/highlight-colors.js?v=${STAMP}`,
  `./src/format/highlight-edit.js?v=${STAMP}`,
  `./src/format/highlight-notes-merge.js?v=${STAMP}`,
  `./src/format/highlight-notes.js?v=${STAMP}`,
  `./src/format/highlight.js?v=${STAMP}`,
  `./src/format/ink-colors.js?v=${STAMP}`,
  `./src/format/mark-styles.js?v=${STAMP}`,
  `./src/format/ink-strokes.js?v=${STAMP}`,
  `./src/format/ink-svg.js?v=${STAMP}`,
  `./src/handwriting/board.js?v=${STAMP}`,
  `./src/handwriting/pages.js?v=${STAMP}`,
  `./src/handwriting/paper.js?v=${STAMP}`,
  `./src/handwriting/ink-popover.js?v=${STAMP}`,
  `./src/handwriting/rail.js?v=${STAMP}`,
  `./src/format/locate-selection.js?v=${STAMP}`,
  `./src/format/source-blocks.js?v=${STAMP}`,
  `./src/format/merged-notes.js?v=${STAMP}`,
  `./src/format/notes-fence.js?v=${STAMP}`,
  `./src/format/render-toolbar.js?v=${STAMP}`,
  `./src/format/selection-tools.js?v=${STAMP}`,
  `./src/images/broken.js?v=${STAMP}`,
  `./src/images/compress-dialog.js?v=${STAMP}`,
  `./src/images/compress.js?v=${STAMP}`,
  `./src/images/outbox.js?v=${STAMP}`,
  `./src/images/media-reuse.js?v=${STAMP}`,
  `./src/images/paste.js?v=${STAMP}`,
  `./src/images/surface-controls.js?v=${STAMP}`,
  `./src/images/upload.js?v=${STAMP}`,
  `./src/import/analyze.js?v=${STAMP}`,
  `./src/import/epub.js?v=${STAMP}`,
  `./src/import/files.js?v=${STAMP}`,
  `./src/import/html-to-markdown.js?v=${STAMP}`,
  `./src/import/mathml-to-tex.js?v=${STAMP}`,
  `./src/import/parse-cards.js?v=${STAMP}`,
  `./src/import/pdf.js?v=${STAMP}`,
  `./src/import/web-capture.js?v=${STAMP}`,
  `./src/import/sample.js?v=${STAMP}`,
  `./src/import/staging.js?v=${STAMP}`,
  `./src/import/url.js?v=${STAMP}`,
  `./src/import/web-images.js?v=${STAMP}`,
  `./src/import/web-page.js?v=${STAMP}`,
  `./src/import/web-text.js?v=${STAMP}`,
  `./src/library/categories.js?v=${STAMP}`,
  `./src/library/deck-rows.js?v=${STAMP}`,
  `./src/library/folder-deck.js?v=${STAMP}`,
  `./src/library/folder-tree.js?v=${STAMP}`,
  `./src/library/folders.js?v=${STAMP}`,
  `./src/library/library-search.js?v=${STAMP}`,
  `./src/library/local-library.js?v=${STAMP}`,
  `./src/library/my-decks-actions.js?v=${STAMP}`,
  `./src/library/my-decks-icons.js?v=${STAMP}`,
  `./src/library/my-decks-menu.js?v=${STAMP}`,
  `./src/library/my-decks-prefs.js?v=${STAMP}`,
  `./src/library/my-decks-render.js?v=${STAMP}`,
  `./src/library/my-decks-selection.js?v=${STAMP}`,
  `./src/library/tombstones.js?v=${STAMP}`,
  `./src/library/trash.js?v=${STAMP}`,
  `./src/library/trash-dialog.js?v=${STAMP}`,
  `./src/notes/anchor-text.js?v=${STAMP}`,
  `./src/notes/anchors.js?v=${STAMP}`,
  `./src/notes/band-steps.js?v=${STAMP}`,
  `./src/notes/bookmark-prompt-store.js?v=${STAMP}`,
  `./src/notes/bookmark.js?v=${STAMP}`,
  `./src/notes/caret-line.js?v=${STAMP}`,
  `./src/notes/caret.js?v=${STAMP}`,
  `./src/notes/chapters.js?v=${STAMP}`,
  `./src/notes/frame-card.js?v=${STAMP}`,
  `./src/notes/highlight-badges.js?v=${STAMP}`,
  `./src/notes/highlight-adjust.js?v=${STAMP}`,
  `./src/notes/heading-numbers.js?v=${STAMP}`,
  `./src/storage/open-deck-base.js?v=${STAMP}`,
  `./src/sync/conflict-stash.js?v=${STAMP}`,
  `./src/sync/device.js?v=${STAMP}`,
  `./src/sync/live-sync.js?v=${STAMP}`,
  `./src/sync/local-merge.js?v=${STAMP}`,
  `./src/sync/merge3.js?v=${STAMP}`,
  `./src/ui/adjust-handles.js?v=${STAMP}`,
  `./src/documents/pdf-highlight-adjust.js?v=${STAMP}`,
  `./src/notes/highlight-note-editor.js?v=${STAMP}`,
  `./src/notes/ink-sheet.js?v=${STAMP}`,
  `./src/notes/link-browse.js?v=${STAMP}`,
  `./src/notes/link-fuzzy.js?v=${STAMP}`,
  `./src/notes/link-picker.js?v=${STAMP}`,
  `./src/notes/mark-menu.js?v=${STAMP}`,
  `./src/notes/note-editor-kit.js?v=${STAMP}`,
  `./src/notes/note-links.js?v=${STAMP}`,
  `./src/notes/notes-edit-split.js?v=${STAMP}`,
  `./src/notes/notes-head-overflow.js?v=${STAMP}`,
  `./src/notes/notes-history.js?v=${STAMP}`,
  `./src/notes/notes-view.js?v=${STAMP}`,
  `./src/notes/paged-view.js?v=${STAMP}`,
  `./src/notes/raw-offset.js?v=${STAMP}`,
  `./src/notes/reading-position.js?v=${STAMP}`,
  `./src/notes/resize-hold.js?v=${STAMP}`,
  `./src/notes/resume-loader.js?v=${STAMP}`,
  `./src/notes/scroll-anchor.js?v=${STAMP}`,
  `./src/notes/selection.js?v=${STAMP}`,
  `./src/notes/teleprompter-eta.js?v=${STAMP}`,
  `./src/notes/teleprompter-pace.js?v=${STAMP}`,
  `./src/notes/teleprompter-panel.js?v=${STAMP}`,
  `./src/notes/teleprompter.js?v=${STAMP}`,
  `./src/notes/toc-tree.js?v=${STAMP}`,
  `./src/notes/toc.js?v=${STAMP}`,
  `./src/notes/section-lines.js?v=${STAMP}`,
  `./src/notes/section-lines-gutter.js?v=${STAMP}`,
  `./src/notes/touch-selection.js?v=${STAMP}`,
  `./src/panels/cloze-panel.js?v=${STAMP}`,
  `./src/panels/drawer-highlights.js?v=${STAMP}`,
  `./src/panels/drawer-words.js?v=${STAMP}`,
  `./src/panels/highlight-cycle.js?v=${STAMP}`,
  `./src/panels/highlight-index.js?v=${STAMP}`,
  `./src/panels/highlight-sections.js?v=${STAMP}`,
  `./src/panels/highlights-editor.js?v=${STAMP}`,
  `./src/panels/highlights-panel.js?v=${STAMP}`,
  `./src/pwa/app-info.js?v=${STAMP}`,
  `./src/pwa/diagnostics-panel.js?v=${STAMP}`,
  `./src/pwa/incoming-files.js?v=${STAMP}`,
  `./src/pwa/online.js?v=${STAMP}`,
  `./src/pwa/release-info.js?v=${STAMP}`,
  `./src/pwa/service-worker-client.js?v=${STAMP}`,
  `./src/quick-notes/anchors.js?v=${STAMP}`,
  `./src/quick-notes/board.js?v=${STAMP}`,
  `./src/quick-notes/categories.js?v=${STAMP}`,
  `./src/quick-notes/palette.js?v=${STAMP}`,
  `./src/quick-notes/store.js?v=${STAMP}`,
  `./src/quick-notes/practise.js?v=${STAMP}`,
  `./src/quick-notes/words.js?v=${STAMP}`,
  `./src/quick-notes/words-tab.js?v=${STAMP}`,
  `./src/quick-notes/word-files.js?v=${STAMP}`,
  `./src/quick-notes/word-meanings.js?v=${STAMP}`,
  `./src/quick-notes/word-view.js?v=${STAMP}`,
  `./src/quick-notes/word-places.js?v=${STAMP}`,
  `./src/quick-notes/words-export.js?v=${STAMP}`,
  `./src/quick-notes/words-export-dialog.js?v=${STAMP}`,
  `./src/render/block-cache.js?v=${STAMP}`,
  `./src/render/callout-types.js?v=${STAMP}`,
  `./src/render/callouts.js?v=${STAMP}`,
  `./src/notes/notes-editor.js?v=${STAMP}`,
  `./src/notes/slash-commands.js?v=${STAMP}`,
  `./src/notes/slash-menu.js?v=${STAMP}`,
  `./src/notes/callout-store.js?v=${STAMP}`,
  `./src/notes/callout-editor.js?v=${STAMP}`,
  `./src/notes/mermaid-builder.js?v=${STAMP}`,
  `./src/notes/map-model.js?v=${STAMP}`,
  `./src/notes/map-inline.js?v=${STAMP}`,
  `./src/notes/map-layout.js?v=${STAMP}`,
  `./src/notes/map-edit.js?v=${STAMP}`,
  `./src/notes/map-find.js?v=${STAMP}`,
  `./src/notes/map-view.js?v=${STAMP}`,
  `./src/notes/map-to-canvas.js?v=${STAMP}`,
  `./src/notes/live/live-language.js?v=${STAMP}`,
  `./src/notes/live/live-specs.js?v=${STAMP}`,
  `./src/notes/live/live-markup.js?v=${STAMP}`,
  `./src/notes/live/live-decorations.js?v=${STAMP}`,
  `./src/notes/live/live-editor.js?v=${STAMP}`,
  `./src/notes/live/live-switch.js?v=${STAMP}`,
  `./src/render/cloze-markup.js?v=${STAMP}`,
  `./src/render/code-language.js?v=${STAMP}`,
  `./src/render/code-marks.js?v=${STAMP}`,
  `./src/render/deferred-work.js?v=${STAMP}`,
  `./src/render/diagram-zoom.js?v=${STAMP}`,
  `./src/render/diagrams.js?v=${STAMP}`,
  `./src/render/enhance.js?v=${STAMP}`,
  `./src/render/ink-engine.js?v=${STAMP}`,
  `./src/render/ink-paint.js?v=${STAMP}`,
  `./src/render/canvas-record.js?v=${STAMP}`,
  `./src/render/ink-predict.js?v=${STAMP}`,
  `./src/render/ink-shapes.js?v=${STAMP}`,
  `./src/render/annot-shapes.js?v=${STAMP}`,
  `./src/render/node-outlines.js?v=${STAMP}`,
  `./src/render/connector-route.js?v=${STAMP}`,
  `./src/render/inline.js?v=${STAMP}`,
  `./src/render/math-dom.js?v=${STAMP}`,
  `./src/render/math.js?v=${STAMP}`,
  `./src/render/note-links.js?v=${STAMP}`,
  `./src/render/preprocess.js?v=${STAMP}`,
  `./src/render/tables.js?v=${STAMP}`,
  `./src/storage/bucket-panel.js?v=${STAMP}`,
  `./src/storage/deck-snapshot.js?v=${STAMP}`,
  `./src/storage/deck-store.js?v=${STAMP}`,
  `./src/storage/deck-tab.js?v=${STAMP}`,
  `./src/storage/document-migration.js?v=${STAMP}`,
  `./src/storage/health.js?v=${STAMP}`,
  `./src/storage/image-storage.js?v=${STAMP}`,
  `./src/storage/ink-prefs.js?v=${STAMP}`,
  `./src/storage/keys.js?v=${STAMP}`,
  `./src/storage/quota.js?v=${STAMP}`,
  `./src/storage/storage-panel.js?v=${STAMP}`,
  `./src/stats/activity.js?v=${STAMP}`,
  `./src/stats/combine.js?v=${STAMP}`,
  `./src/stats/reading-math.js?v=${STAMP}`,
  `./src/stats/reading-progress.js?v=${STAMP}`,
  `./src/stats/reading-log.js?v=${STAMP}`,
  `./src/stats/reading-log-live.js?v=${STAMP}`,
  `./src/stats/reading-log-sheet.js?v=${STAMP}`,
  `./src/stats/reading-log-sync.js?v=${STAMP}`,
  `./src/stats/reading-speed.js?v=${STAMP}`,
  `./src/stats/reading-stats-store.js?v=${STAMP}`,
  `./src/stats/stats-sync.js?v=${STAMP}`,
  `./src/sync/auto-sync.js?v=${STAMP}`,
  `./src/sync/cards.js?v=${STAMP}`,
  `./src/sync/diff.js?v=${STAMP}`,
  `./src/sync/document-sync.js?v=${STAMP}`,
  `./src/sync/indicator.js?v=${STAMP}`,
  `./src/sync/notes-conflict-merge.js?v=${STAMP}`,
  `./src/sync/notes-conflict.js?v=${STAMP}`,
  `./src/sync/notes-merge3.js?v=${STAMP}`,
  `./src/sync/push.js?v=${STAMP}`,
  `./src/sync/reconcile.js?v=${STAMP}`,
  `./src/sync/report.js?v=${STAMP}`,
  `./src/sync/stats.js?v=${STAMP}`,
  `./src/sync/text-repair.js?v=${STAMP}`,
  `./src/sync/unsynced.js?v=${STAMP}`,
  `./src/ui/back-gesture.js?v=${STAMP}`,
  `./src/ui/boot-screens.js?v=${STAMP}`,
  `./src/ui/chrome.js?v=${STAMP}`,
  `./src/ui/deck-header.js?v=${STAMP}`,
  `./src/ui/edit-mode.js?v=${STAMP}`,
  `./src/ui/feedback.js?v=${STAMP}`,
  `./src/ui/fonts.js?v=${STAMP}`,
  `./src/ui/help.js?v=${STAMP}`,
  `./src/ui/home-state.js?v=${STAMP}`,
  `./src/ui/home-stats.js?v=${STAMP}`,
  `./src/ui/home.js?v=${STAMP}`,
  `./src/ui/ink-rail.js?v=${STAMP}`,
  `./src/ui/nav-history.js?v=${STAMP}`,
  `./src/ui/orientation.js?v=${STAMP}`,
  `./src/ui/overlays.js?v=${STAMP}`,
  `./src/ui/pickers.js?v=${STAMP}`,
  `./src/ui/reading-rail.js?v=${STAMP}`,
  `./src/ui/shutdown.js?v=${STAMP}`,
  `./src/ui/sign-out.js?v=${STAMP}`,
  `./src/ui/split-layout.js?v=${STAMP}`,
  `./src/ui/split-parts.js?v=${STAMP}`,
  `./src/ui/style-schema.js?v=${STAMP}`,
  `./src/ui/style-icon.js?v=${STAMP}`,
  `./src/ui/style-popover.js?v=${STAMP}`,
  `./src/ui/style-settings.js?v=${STAMP}`,
  `./src/ui/style-tokens.js?v=${STAMP}`,
  `./src/ui/tab-identity.js?v=${STAMP}`,
  `./src/ui/theme-catalog.js?v=${STAMP}`,
  `./src/ui/theme.js?v=${STAMP}`,
  `./src/ui/view-mode.js?v=${STAMP}`,
  `./src/ui/web-search.js?v=${STAMP}`,
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

// ── Vendored libraries ──────────────────────────────────────────────────────
// Everything in vendor/, precached into VENDOR_CACHE_NAME at install BEFORE
// skipWaiting(). That ordering is deliberate and it is the fix for the failure
// that made this app unusable offline: the CDN precache is best-effort and used
// to run AFTER skipWaiting, so a new worker took control with an empty
// third-party cache — and index.html's parser-blocking library tags then had
// nothing to answer them on the next offline launch. These are same-origin,
// they are what the first paint needs, and they belong in the same
// all-or-nothing bracket as the HTML.
//
// Cheap to keep there: entries already present are skipped, so the cost is paid
// once per library version rather than once per release.
//
// Generated from vendor/lock.json by tools/vendor-sync.mjs. Do not hand-edit.
// vendor-assets:start
const VENDOR_ASSETS = [
  "./vendor/codemirror/codemirror-commands-6.11.2/index.js",
  "./vendor/codemirror/codemirror-language-6.13.1/index.js",
  "./vendor/codemirror/codemirror-search-6.7.3/index.js",
  "./vendor/codemirror/codemirror-state-6.7.6/index.js",
  "./vendor/codemirror/codemirror-streamparser-6.0.0/index.js",
  "./vendor/codemirror/codemirror-view-6.44.2/index.js",
  "./vendor/codemirror/crelt-1.0.7/index.js",
  "./vendor/codemirror/lezer-common-1.5.7/index.js",
  "./vendor/codemirror/lezer-highlight-1.2.5/index.js",
  "./vendor/codemirror/lezer-markdown-1.8.3/index.js",
  "./vendor/codemirror/marijn-find-cluster-break-1.0.4/index.js",
  "./vendor/codemirror/style-mod-4.1.5/style-mod.js",
  "./vendor/codemirror/w3c-keyname-2.2.8/index.js",
  "./vendor/dompurify-3.1.6/purify.min.js",
  "./vendor/katex-0.16.11/auto-render.min.js",
  "./vendor/katex-0.16.11/fonts/KaTeX_AMS-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Caligraphic-Bold.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Caligraphic-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Fraktur-Bold.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Fraktur-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Main-Bold.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Main-BoldItalic.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Main-Italic.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Main-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Math-BoldItalic.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Math-Italic.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_SansSerif-Bold.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_SansSerif-Italic.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_SansSerif-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Script-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Size1-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Size2-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Size3-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Size4-Regular.woff2",
  "./vendor/katex-0.16.11/fonts/KaTeX_Typewriter-Regular.woff2",
  "./vendor/katex-0.16.11/katex.min.css",
  "./vendor/katex-0.16.11/katex.min.js",
  "./vendor/marked-14.1.2/marked.min.js",
  "./vendor/prismjs-1.30.0/components/prism-bash.min.js",
  "./vendor/prismjs-1.30.0/components/prism-c.min.js",
  "./vendor/prismjs-1.30.0/components/prism-clike.min.js",
  "./vendor/prismjs-1.30.0/components/prism-coffeescript.min.js",
  "./vendor/prismjs-1.30.0/components/prism-cpp.min.js",
  "./vendor/prismjs-1.30.0/components/prism-csharp.min.js",
  "./vendor/prismjs-1.30.0/components/prism-css-extras.min.js",
  "./vendor/prismjs-1.30.0/components/prism-css.min.js",
  "./vendor/prismjs-1.30.0/components/prism-dart.min.js",
  "./vendor/prismjs-1.30.0/components/prism-diff.min.js",
  "./vendor/prismjs-1.30.0/components/prism-docker.min.js",
  "./vendor/prismjs-1.30.0/components/prism-fsharp.min.js",
  "./vendor/prismjs-1.30.0/components/prism-git.min.js",
  "./vendor/prismjs-1.30.0/components/prism-go.min.js",
  "./vendor/prismjs-1.30.0/components/prism-graphql.min.js",
  "./vendor/prismjs-1.30.0/components/prism-haskell.min.js",
  "./vendor/prismjs-1.30.0/components/prism-http.min.js",
  "./vendor/prismjs-1.30.0/components/prism-ini.min.js",
  "./vendor/prismjs-1.30.0/components/prism-java.min.js",
  "./vendor/prismjs-1.30.0/components/prism-javascript.min.js",
  "./vendor/prismjs-1.30.0/components/prism-json.min.js",
  "./vendor/prismjs-1.30.0/components/prism-jsx.min.js",
  "./vendor/prismjs-1.30.0/components/prism-kotlin.min.js",
  "./vendor/prismjs-1.30.0/components/prism-latex.min.js",
  "./vendor/prismjs-1.30.0/components/prism-lua.min.js",
  "./vendor/prismjs-1.30.0/components/prism-makefile.min.js",
  "./vendor/prismjs-1.30.0/components/prism-markdown.min.js",
  "./vendor/prismjs-1.30.0/components/prism-markup-templating.min.js",
  "./vendor/prismjs-1.30.0/components/prism-markup.min.js",
  "./vendor/prismjs-1.30.0/components/prism-matlab.min.js",
  "./vendor/prismjs-1.30.0/components/prism-nginx.min.js",
  "./vendor/prismjs-1.30.0/components/prism-perl.min.js",
  "./vendor/prismjs-1.30.0/components/prism-php.min.js",
  "./vendor/prismjs-1.30.0/components/prism-powershell.min.js",
  "./vendor/prismjs-1.30.0/components/prism-python.min.js",
  "./vendor/prismjs-1.30.0/components/prism-r.min.js",
  "./vendor/prismjs-1.30.0/components/prism-regex.min.js",
  "./vendor/prismjs-1.30.0/components/prism-ruby.min.js",
  "./vendor/prismjs-1.30.0/components/prism-rust.min.js",
  "./vendor/prismjs-1.30.0/components/prism-scala.min.js",
  "./vendor/prismjs-1.30.0/components/prism-sql.min.js",
  "./vendor/prismjs-1.30.0/components/prism-swift.min.js",
  "./vendor/prismjs-1.30.0/components/prism-toml.min.js",
  "./vendor/prismjs-1.30.0/components/prism-tsx.min.js",
  "./vendor/prismjs-1.30.0/components/prism-typescript.min.js",
  "./vendor/prismjs-1.30.0/components/prism-yaml.min.js",
  "./vendor/prismjs-1.30.0/prism-autoloader.min.js",
  "./vendor/prismjs-1.30.0/prism-core.min.js",
  "./vendor/prismjs-1.30.0/prism-tomorrow.min.css",
  "./vendor/supabase-js-2.112.2/supabase.min.js"
];
// vendor-assets:end

// Third-party runtime dependencies. These are loaded from cdn.jsdelivr.net and
// are what make the difference between "works offline because I happened to
// exercise every feature while online" and "actually works offline". We
// precache them during install so the very first offline session has math,
// diagrams, syntax highlighting, exports, etc. — not just the bare shell.
const CDN = "https://cdn.jsdelivr.net/npm/";

// KaTeX ships its glyphs as separate woff2 files that the browser only fetches
// when a formula using them actually renders. Precache the full set so *any*
// formula renders offline, not just ones seen while online.
const KATEX_FONTS = [
  "KaTeX_AMS-Regular", "KaTeX_Caligraphic-Bold", "KaTeX_Caligraphic-Regular",
  "KaTeX_Fraktur-Bold", "KaTeX_Fraktur-Regular", "KaTeX_Main-Bold",
  "KaTeX_Main-BoldItalic", "KaTeX_Main-Italic", "KaTeX_Main-Regular",
  "KaTeX_Math-BoldItalic", "KaTeX_Math-Italic", "KaTeX_SansSerif-Bold",
  "KaTeX_SansSerif-Italic", "KaTeX_SansSerif-Regular", "KaTeX_Script-Regular",
  "KaTeX_Size1-Regular", "KaTeX_Size2-Regular", "KaTeX_Size3-Regular",
  "KaTeX_Size4-Regular", "KaTeX_Typewriter-Regular"
].map((f) => `${CDN}katex@0.16.11/dist/fonts/${f}.woff2`);

// The Prism autoloader injects a grammar <script> from the CDN the first time a
// code block of a given language is highlighted. Offline, an un-fetched grammar
// silently fails, so precache the common languages (plus the base grammars they
// depend on). Anything outside this set still works online and degrades to a
// plain, unhighlighted code block offline.
const PRISM_LANGS = [
  "clike", "markup", "markup-templating", "css", "css-extras",
  "javascript", "typescript", "jsx", "tsx", "json", "yaml",
  "bash", "c", "cpp", "csharp", "java", "go", "rust", "ruby", "php", "sql",
  "python", "markdown", "latex", "kotlin", "swift", "coffeescript", "fsharp",
  "r", "matlab", "perl", "lua", "dart", "scala", "haskell", "docker", "git",
  "ini", "toml", "graphql", "regex", "diff", "powershell", "makefile",
  "nginx", "http"
].map((l) => `${CDN}prismjs@1.30.0/components/prism-${l}.min.js`);

// NOTE: this list is deliberately WIDER than index.html's <script> tags. Most
// of these are now injected on demand by app.js (LIB_URLS / loadScriptOnce)
// rather than loaded up front, and precaching them here is exactly what keeps
// "on demand" working with no connection — an offline first-render of a diagram
// gets mermaid from this cache. Every URL must therefore stay byte-identical to
// its counterpart in app.js.
const CDN_ASSETS = [
  // Stylesheets + scripts index.html loads up front.
  `${CDN}katex@0.16.11/dist/katex.min.css`,
  `${CDN}prismjs@1.30.0/themes/prism-tomorrow.min.css`,
  `${CDN}dompurify@3.1.6/dist/purify.min.js`,
  `${CDN}marked@14.1.2/marked.min.js`,
  `${CDN}prismjs@1.30.0/components/prism-core.min.js`,
  `${CDN}prismjs@1.30.0/components/prism-python.min.js`,
  `${CDN}prismjs@1.30.0/plugins/autoloader/prism-autoloader.min.js`,
  `${CDN}katex@0.16.11/dist/katex.min.js`,
  `${CDN}katex@0.16.11/dist/contrib/auto-render.min.js`,
  // Injected on demand by app.js rather than loaded up front (LIB_URLS), which
  // is precisely why they must be precached here — see the note above.
  `${CDN}mermaid@10.9.1/dist/mermaid.min.js`,
  `${CDN}jszip@3.10.1/dist/jszip.min.js`,
  // Must stay byte-identical to the <script src> in index.html — the cache is
  // keyed by URL, so a mismatch here precaches a file the page never asks for
  // and leaves the auth client to the network on every load. See the comment at
  // that tag for why it is pinned at all.
  `${CDN}@supabase/supabase-js@2.112.2`,
  `${CDN}graphre/dist/graphre.js`,
  `${CDN}nomnoml/dist/nomnoml.js`,
  `${CDN}turndown@7.1.2/dist/turndown.js`,
  `${CDN}turndown-plugin-gfm@1.0.2/dist/turndown-plugin-gfm.js`,
  // pdf.js and its worker. Both must stay byte-identical to LIB_URLS.pdfjs /
  // LIB_URLS.pdfjsWorker: both are fetch()ed by ensurePdfJs and wrapped in a
  // Blob (the library patched first, src/core/pdfjs-patches.js), so both requests
  // are answered from this cache with no connection — which is what makes an
  // already-imported paper readable offline.
  `${CDN}pdfjs-dist@3.11.174/legacy/build/pdf.min.js`,
  `${CDN}pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js`,
  // pdf-lib, for a region saved as a PDF. Must stay byte-identical to
  // LIB_URLS.pdfLib, or saving one offline quietly falls back to an image.
  `${CDN}pdf-lib@1.17.1/dist/pdf-lib.min.js`,
  // html-to-image, for the blocks inside a region drawn as pixels. Must stay
  // byte-identical to LIB_URLS.htmlToImage.
  `${CDN}html-to-image@1.11.11/dist/html-to-image.js`,
  // fontkit, for a PDF made from markdown (src/documents/md-pdf/). Must stay
  // byte-identical to LIB_URLS.fontkit. With it, the four font files a page
  // of English is set in (MD_PDF_OFFLINE_FACES in md-pdf/fonts.js), so that
  // works offline the first time too; every other script and symbol subset is
  // fetched when a document first needs it and cached from then on.
  `${CDN}@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js`,
  `${CDN}@fontsource/noto-sans@5.3.0/files/noto-sans-latin-400-normal.woff`,
  `${CDN}@fontsource/noto-sans@5.3.0/files/noto-sans-latin-700-normal.woff`,
  `${CDN}@fontsource/noto-sans@5.3.0/files/noto-sans-latin-400-italic.woff`,
  `${CDN}@fontsource/jetbrains-mono@5.3.0/files/jetbrains-mono-latin-400-normal.woff`,
  ...KATEX_FONTS,
  ...PRISM_LANGS
];

// Fetch a cross-origin asset and store it under its request URL. jsdelivr sends
// permissive CORS, so we get a real (inspectable) response. Some URLs (unpinned
// packages like @supabase/supabase-js@2) redirect to a resolved version;
// Cache.put() refuses redirected responses, so rebuild a clean Response from the
// body before storing. The page later requests the same URL (as a no-cors
// <script>/<link>) and Cache.match resolves it by URL regardless of mode.
async function cacheCdnAsset(cache, url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  const body = await res.blob();
  const clean = new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers
  });
  await cache.put(url, clean);
}

// Re-fetch only the CDN assets that aren't in the cache. The install's precache
// is deliberately best-effort (Promise.allSettled), which means an install that
// ran on a bad connection leaves permanent holes — and a hole in this list is a
// library that is simply absent offline: no markdown rendering, no formulas, no
// export. Nothing ever went back for them, because the cache is only rebuilt
// when CACHE_NAME changes. This is that repair pass. Returns how many landed.
async function repairCdnCache() {
  const cache = await caches.open(CDN_CACHE_NAME);
  const missing = [];
  for (const url of CDN_ASSETS) {
    if (!(await cache.match(url))) missing.push(url);
  }
  if (!missing.length) return 0;
  const results = await Promise.allSettled(missing.map((url) => cacheCdnAsset(cache, url)));
  return results.filter((r) => r.status === "fulfilled").length;
}

// Fill any hole in the vendored set. These are same-origin and precached before
// activation, so a gap here should be impossible — but "should be impossible"
// is what the CDN precache was assumed to be too, and a quota rejection or an
// evicted cache can still take one out. A missing file here is a blank app, so
// it is worth the handful of cache.match calls this costs on every reconnect.
// Returns how many landed.
async function repairVendorCache() {
  const cache = await caches.open(VENDOR_CACHE_NAME);
  const missing = [];
  for (const asset of VENDOR_ASSETS) {
    if (!(await cache.match(asset))) missing.push(asset);
  }
  if (!missing.length) return 0;
  const results = await Promise.allSettled(missing.map((asset) => cacheVendorAsset(cache, asset)));
  return results.filter((r) => r.status === "fulfilled").length;
}

// Same-origin, so a plain fetch gives a real response with nothing to rebuild.
// no-cache rather than no-store: these URLs are immutable, but the browser's
// own HTTP cache must not be allowed to answer with something it kept from
// before a version bump.
async function cacheVendorAsset(cache, asset) {
  const response = await fetch(asset, { cache: "no-cache", credentials: "same-origin" });
  if (!response.ok) throw new Error(`${asset} -> ${response.status}`);
  await cache.put(asset, response);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // "./" is fetched separately from the rest: it is the one entry with no ?v=
    // stamp, so a default-cache fetch would take it from the browser's HTTP
    // cache and precache the PREVIOUS release's HTML into this release's cache.
    // Same reason as the no-store fetch in sameOriginNetworkFirst.
    const stamped = APP_SHELL.filter((asset) => asset !== "./");
    await Promise.allSettled(stamped.map(async (asset) => {
      const response = await fetch(asset, { cache: "no-cache", credentials: "same-origin" });
      if (!response.ok) throw new Error(`${asset} -> ${response.status}`);
      await cache.put(asset, response);
    }));

    // The HTML is the one asset worth failing the install over. Everything else
    // has a recovery path; this doesn't — a cache whose "./" is the previous
    // release's markup would have the new worker serving old HTML, which is the
    // precise mixed-build state the fetch handler below exists to prevent.
    const shell = await fetch("./", { cache: "no-store", credentials: "same-origin" });
    if (!shell.ok) throw new Error(`app shell fetch failed: ${shell.status}`);
    await cache.put("./", shell);

    // The vendored libraries, BEFORE taking over.
    //
    // index.html cannot paint without marked, DOMPurify and KaTeX — they are
    // parser-blocking tags ahead of src/main.js — so a worker that activates
    // without them has not made the app available offline, it has only made it
    // fail differently. They are same-origin and ~920KB, they are skipped when
    // already present (their URLs carry their version, so a release re-fetches
    // nothing), and on the very first install they are the difference between
    // an app and a blank page.
    //
    // Still allSettled rather than addAll: one missing font must not cost the
    // whole install, and repairVendorCache goes back for it.
    const vendorCache = await caches.open(VENDOR_CACHE_NAME);
    await Promise.allSettled(VENDOR_ASSETS.map(async (asset) => {
      if (await vendorCache.match(asset)) return;
      await cacheVendorAsset(vendorCache, asset);
    }));

    // Take over NOW. The CDN precache below is best-effort by design
    // (allSettled) and already has a repair pass, so it has no business gating
    // activation — yet it used to, and on a phone that meant a release could sit
    // unactivated behind 3.2MB of mermaid until the browser killed the install,
    // silently, permanently. Availability of the shell is what a release needs;
    // the on-demand libraries can land afterwards or later.
    await self.skipWaiting();

    // Into a cache that survives the next release, and skipping what is already
    // there. Previously this went into CACHE_NAME, so every deploy discarded all
    // 82 files and re-downloaded 3.5MB — while the new worker had already taken
    // over. Any launch in that window with no connection had no libraries.
    const cdnCache = await caches.open(CDN_CACHE_NAME);
    await Promise.allSettled(CDN_ASSETS.map(async (url) => {
      if (await cdnCache.match(url)) return;
      await cacheCdnAsset(cdnCache, url);
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      // These caches are spared, all for the same reason: their contents are
      // addressed by URLs that already carry a version, so a release cannot
      // make any entry in them stale — and re-downloading them costs exactly
      // what an app update should not cost.
      //
      //   IMAGE_CACHE_NAME   the user's own uploaded images; expensive to
      //                      re-fetch and simply unavailable offline once
      //                      dropped.
      //   VENDOR_CACHE_NAME  the libraries the first paint needs. Wiping these
      //                      per release is what made every deploy hand each
      //                      install a worker that could not launch offline.
      //   CDN_CACHE_NAME     mermaid and the other on-demand libraries, 3.5MB
      //                      of them.
      //   DICTIONARY_CACHE_NAME  the words looked up so far, or the whole 7MB.
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME
            && key !== IMAGE_CACHE_NAME
            && key !== VENDOR_CACHE_NAME
            && key !== CDN_CACHE_NAME
            && key !== DICTIONARY_CACHE_NAME
            && key !== HINDI_CACHE_NAME
            && key !== SHARE_TARGET_CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => trimImageCache())
      .then(() => self.clients.claim())
  );
});

// The page asks for a deck's images to be pre-cached right after pulling it, so
// a deck synced on wifi is readable offline later — not just the images that
// happened to be on screen while online. Best-effort and chunked: a broken or
// deleted URL must not abort the rest.
self.addEventListener("message", (event) => {
  // Sent by the update banner's Reload button. A worker that finished installing
  // while the page still had a controller sits in "waiting" — and a plain reload
  // does NOT promote it, because the old worker is still controlling the client.
  // Without this the button would appear to do nothing on the first press, which
  // is precisely the "I clicked reload and it's still the old version" report.
  if (event.data && event.data.type === "skip-waiting") {
    self.skipWaiting();
    return;
  }

  // The page asks for this when it comes back online (see registerServiceWorker),
  // because that's the moment a hole left by a bad install can actually be
  // filled. Cheap when there's nothing to do: a cache.match per asset, no
  // network at all.
  if (event.data && event.data.type === "repair-offline-cache") {
    event.waitUntil(Promise.all([
      repairVendorCache().catch(() => 0),
      repairCdnCache().catch(() => 0)
    ]).then(([vendor, cdn]) => {
      if (vendor) console.info(`[sw] refetched ${vendor} vendored library file(s) that were missing`);
      if (cdn) console.info(`[sw] refetched ${cdn} offline asset(s) that were missing`);
    }).catch(() => {}));
    return;
  }

  const urls = event.data && event.data.type === "cache-images" ? event.data.urls : null;
  if (!Array.isArray(urls) || !urls.length) return;
  event.waitUntil(
    caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
      // Deduped: the same image can appear in several decks, and this message
      // arrives once per pulled deck.
      const pending = [...new Set(urls)].slice(0, IMAGE_CACHE_LIMIT);
      let next = 0;
      const worker = async () => {
        while (next < pending.length) {
          const url = pending[next++];
          const key = imageCacheKey(url);
          try {
            const hit = await cache.match(key, { ignoreVary: true });
            if (hit) {
              // Re-put on every hit so trimImageCache's oldest-first eviction
              // (keys() iteration order) reflects last USE, not last insert —
              // otherwise a deck that's still being read gets evicted just for
              // being warmed a while ago (see IMAGE_CACHE_LIMIT's comment).
              await cache.put(key, hit);
              continue;
            }
            const response = await fetchImageForCache(url);
            if (response.ok) await cache.put(key, response);
          } catch (_) { /* offline or gone — nothing to warm */ }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(IMAGE_WARM_CONCURRENCY, pending.length) }, worker)
      );
      await trimImageCache();
    })
  );
});

async function receiveSharedFiles(request) {
  try {
    const form = await request.formData();
    const files = form.getAll("packages").filter((value) => value && typeof value === "object" && "size" in value);
    const cache = await caches.open(SHARE_TARGET_CACHE_NAME);
    const stamp = Date.now();
    await Promise.all(files.map((file, index) => cache.put(
      new Request(new URL(`${SHARE_TARGET_PREFIX}${stamp}-${index}`, self.registration.scope).href),
      new Response(file, {
        headers: {
          "content-type": file.type || "application/octet-stream",
          "x-recall-file-name": encodeURIComponent(file.name || `shared-${index + 1}.recall`)
        }
      })
    )));
  } catch (error) {
    // Nothing to hand over; the page still opens, and says nothing arrived.
  }
  return Response.redirect(new URL("./?share-target=1", self.registration.scope).href, 303);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method === "POST") {
    const target = new URL(request.url);
    if (target.origin === self.location.origin && target.pathname.endsWith("/share-target")) {
      event.respondWith(receiveSharedFiles(request));
    }
    return;
  }
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isVendorAsset = isSameOrigin && /(^|\/)vendor\//.test(url.pathname);
  const isCdnAsset = url.hostname === "cdn.jsdelivr.net";
  const isImage = !isSameOrigin && (isSupabaseImageUrl(url) || isBucketImageUrl(url));

  // Never intercept the service worker itself
  if (url.pathname.endsWith("/sw.js")) return;

  // The dictionary's files: the page keeps them itself (DICTIONARY_CACHE_NAME).
  // Its DATA, by its full folder — src/dictionary/ is code, and code not
  // answered from here is an app that does not start offline.
  if (isSameOrigin && /\/dictionary\/(?:en|hi)-\d+\//.test(url.pathname)) return;

  if (!isSameOrigin && !isCdnAsset && !isImage) return;

  if (isImage) {
    // Cache-first, in the image cache. The path is immutable, so a hit needs no
    // revalidation — and cache-first is what makes the image render at all with
    // no connection. A miss fetches a CORS copy (see fetchImageForCache: the
    // <img>'s own no-cors request is opaque and unstorable), serves it, and
    // keeps it.
    //
    // Keyed by URL STRING, and matched with ignoreVary. Supabase Storage
    // answers CORS requests with `Vary: Origin`, so an entry stored from a
    // request that carried an Origin header would not match the rendered
    // <img>'s request, which carries none — every warmed image would miss and
    // the whole warm-on-pull feature would quietly be a no-op.
    //
    // Never let a failed fetch reject: an <img> that 404s should show as a
    // broken image, not take the request down with an uncaught error.
    //
    // The KEY is the canonical form of the URL (see imageCacheKey), not the URL
    // as requested: the page asks for a signed URL whose token changes every
    // time it is re-signed, and every one of those has to hit the same entry.
    const imageKey = imageCacheKey(request.url);
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then((cache) =>
        cache.match(imageKey, { ignoreVary: true }).then((cached) => {
          if (cached) {
            // Re-put so this entry moves to the end of keys() iteration order —
            // see the same touch in the cache-images handler above.
            cache.put(imageKey, cached.clone()).catch(() => {});
            return cached;
          }
          return fetchImageForCache(request.url)
            .then((response) => {
              if (response.ok) cache.put(imageKey, response.clone()).then(maybeTrimImageCache).catch(() => {});
              return response;
            })
            // A CORS fetch can fail where the plain one would not (a
            // misconfigured bucket, a proxy stripping the header). Showing the
            // image still beats caching it, so fall back to the request as the
            // page made it and simply store nothing.
            .catch(() => fetch(request).catch(() => Response.error()));
        })
      )
    );
    return;
  }

  if (isVendorAsset) {
    // Cache-first, out of the cache a release does not touch. The version is in
    // the path, so a hit is always the right bytes and there is nothing to
    // revalidate — which is what makes an offline launch as fast as an online
    // one, and what makes a release cost nothing here.
    //
    // A miss should not happen (these are precached before the worker
    // activates), but it can: an evicted cache, a quota rejection, a file added
    // without re-running vendor-sync. Fetch it, keep it, and bound the wait —
    // this is a parser-blocking <script> on the other end, so an unbounded
    // fetch here is a blank page for as long as the network stalls.
    event.respondWith((async () => {
      const cache = await caches.open(VENDOR_CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await withNetworkTimeout(fetch(request), ASSET_NETWORK_TIMEOUT_MS);
        if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
        return response || Response.error();
      } catch (_) {
        return Response.error();
      }
    })());
    return;
  }

  if (isCdnAsset) {
    // CDN assets (scripts, KaTeX CSS/fonts, Prism grammars): cache-first. They
    // live at versioned URLs whose contents never change, so a cache hit is
    // always correct — and cache-first is what guarantees they resolve offline.
    // On a miss we fetch, cache a clean (non-redirected) copy, and serve it.
    event.respondWith(
      caches.open(CDN_CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          // BOUNDED. This used to be a bare fetch with no timeout at all, and
          // it was reachable from a parser-blocking <script> — so a CDN that
          // accepted the connection and then answered nothing (a captive
          // portal, a filtering proxy) hung the page indefinitely with nothing
          // painted. Nothing behind this branch is on the boot path any more,
          // but a diagram that never renders should still fail rather than wait
          // forever.
          return withNetworkTimeout(fetch(request), ASSET_NETWORK_TIMEOUT_MS)
            .then(async (response) => {
              if (!response) return Response.error();
              if (response.ok || response.type === "opaque") {
                try {
                  const body = await response.clone().blob();
                  await cache.put(request, new Response(body, {
                    status: response.status,
                    statusText: response.statusText,
                    headers: response.headers
                  }));
                } catch (_) { /* opaque/redirected — serve without caching */ }
              }
              return response;
            })
            // `cached` is necessarily undefined here (this is the miss path),
            // and respondWith resolving to undefined is a hard TypeError rather
            // than a failed request — hand back a real network error so the
            // <script>/<link> simply fails to load.
            .catch(() => Response.error());
        })
      )
    );
    return;
  }

  // Same-origin assets that carry a release stamp (app.js?v=…, styles.css?v=…)
  // or are precached and only ever change with a release (icons, manifest,
  // favicon): cache-first. Their URL changes when their content does — that is
  // the entire point of the ?v= convention — so a hit can never be stale, and
  // going to the network first only means the app's two largest files sit
  // behind whatever the connection is doing. This is what makes a launch on a
  // bad connection as fast as a launch offline instead of NETWORK_TIMEOUT_MS
  // slower. Only the HTML, which has no version in its URL, still needs to ask.
  if (isVersionedAsset(url)) {
    event.respondWith(cacheFirstSameOrigin(event, request));
    return;
  }

  // Everything else same-origin: network-first, but only for as long as the
  // network is actually answering. See NETWORK_TIMEOUT_MS — past that, the
  // cached copy wins and the request keeps running in the background purely to
  // refresh the cache for next time. The navigation itself is served from the
  // cached shell straight away when there is one (see sameOriginNetworkFirst).
  event.respondWith(sameOriginNetworkFirst(event, request));
});

// Does this HTML belong to the release this worker was built for? Compares the
// ?v= stamp its <script src="src/main.js?v=…"> carries against our own STAMP.
//
// Only navigations are judged. A same-origin non-navigation that reaches the
// network-first handler is not the app shell and has no stamp to check, and a
// document with no recognisable stamp at all (a fork, an error page, a captive
// portal) is passed through rather than blocked — this guards against a known
// mismatch, not against the unknown.
//
// Also kicks off a worker update on a mismatch: the newer markup existing on
// the server is the strongest possible evidence that a newer sw.js does too,
// and holding this client on the old release is only correct if it is also
// briefly held. Without it, a client whose 30-minute timer has just fired would
// wait another 30 for a release it has already seen.
async function htmlMatchesThisRelease(response, request) {
  if (request.mode !== "navigate") return true;
  let text;
  try {
    text = await response.clone().text();
  } catch (_) {
    return true; // unreadable (opaque, streaming failure) — don't block on it
  }
  const stamp = text.match(/src\/main\.js\?v=([^"'&\s]+)/)?.[1];
  if (!stamp) return true;
  if (stamp === STAMP) return true;
  try { self.registration.update(); } catch (_) { /* best effort */ }
  return false;
}

// Content-addressed by URL, so a cache hit is always the right answer.
function isVersionedAsset(url) {
  if (url.searchParams.has("v")) return true;
  return /\/(icons\/[^/]+\.png|manifest\.webmanifest)$/.test(url.pathname);
}

// Tell every open page that it is running a body whose version does not match
// the URL it asked for. Without this the page cannot possibly know: the App Info
// screen reads the ?v= off its own <script src> ATTRIBUTE, which is the request
// URL, so a cross-version fallback made it report the new stamp while executing
// the old bundle — announcing "You're up to date ✓" to a user who was not.
async function announceMixedBuild(url) {
  try {
    const clients = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
    for (const client of clients) client.postMessage({ type: "mixed-build", url: String(url), stamp: STAMP });
  } catch (_) { /* nothing listening */ }
}

async function cacheFirstSameOrigin(event, request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  // Miss. With version-coherent HTML (see sameOriginNetworkFirst) the page only
  // ever asks for assets stamped like the markup it was served, and this
  // worker's own install precached exactly those — so a miss here means the
  // install was incomplete, not that a new release is being picked up
  // piecemeal. Either way the network is the only source of a CORRECT copy, so
  // it gets a long budget (see ASSET_NETWORK_TIMEOUT_MS) rather than the HTML's.
  const network = fetch(request).then(async (response) => {
    if (response && response.status === 200) {
      const copy = response.clone();
      try { await cache.put(request, copy); } catch (_) { /* quota */ }
    }
    return response;
  });
  event.waitUntil(network.catch(() => {}));

  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), ASSET_NETWORK_TIMEOUT_MS));
  const winner = await Promise.race([network.catch(() => null), timeout]);
  if (winner && winner.ok) return winner;

  // Genuinely nothing correct to serve. Falling back to the same path from a
  // previous release (ignoreSearch drops the ?v=) keeps the app usable rather
  // than handing back a hard error — but it is a MIXED BUILD, and the one thing
  // that must not happen is the page believing otherwise, so say so out loud.
  const stale = await cache.match(request, { ignoreSearch: true });
  if (stale) {
    event.waitUntil(announceMixedBuild(request.url));
    return stale;
  }
  return winner || Response.error();
}

async function sameOriginNetworkFirst(event, request) {
  const cache = await caches.open(CACHE_NAME);

  // What we'd serve if the network doesn't come through — resolved UP FRONT,
  // because the decision to wait indefinitely can only be made once we know
  // there is genuinely nothing to fall back to. The second half matters more
  // than it looks: a navigation to /index.html is not cached under that URL
  // (only "./" is precached, and a first load has nothing else), so treating
  // "no exact match" as "no fallback" left the one request the whole app waits
  // on with no timeout at all — measured hanging past 140s on a stalled
  // network, which is exactly the failure this file is meant to prevent.
  const cached = (await cache.match(request))
    || (request.mode === "navigate" ? await cache.match("./") : undefined);

  // Kept as a bare promise (never awaited on the fast path) so a stalled
  // response can still populate the cache after we've already replied. The
  // cache write is awaited INSIDE it, and the whole thing is handed to
  // waitUntil right here — waitUntil throws InvalidStateError once the
  // respondWith promise has settled, so a background continuation cannot
  // register its own, and the refresh would be dropped the moment the timeout
  // path won (i.e. exactly when it matters).
  //
  // `cache: "no-store"` is what makes this network-FIRST rather than
  // network-shaped. The only same-origin request that reaches here is the HTML,
  // whose URL carries no ?v= stamp — so with the default cache mode this fetch
  // is answered by the browser's own HTTP cache, and the SW then "refreshes"
  // its cache with a stale copy of index.html. Every release after the first
  // one was invisible: the new sw.js installed and activated correctly, but the
  // page it served still pointed at the PREVIOUS build's app.js?v=…, which
  // cache-first then happily served from the new cache. Reloading never helped,
  // because every reload repeated the same loop. Requests are GET-only and
  // same-origin here (see the fetch handler), so rebuilding from the URL loses
  // nothing.
  const network = fetch(request.url, { cache: "no-store", credentials: "same-origin" }).then(async (response) => {
    if (response && response.status === 200) {
      // Version-coherent serving. An OLD worker must never hand out NEW HTML.
      // If it does, the page asks for app.js?v=NEW, which this cache cannot
      // have, and the miss handler above is left choosing between a long stall
      // and last release's bundle — the mixed-build failure that made "stuck on
      // an old version" both real and invisible (the page reports the new stamp
      // either way). Refusing the newer markup keeps this client wholly on the
      // release it already has; registration.update() fetches sw.js (never
      // intercepted, see the fetch handler), the new worker installs,
      // skipWaiting/claim run, and the version changes as one atomic step.
      const coherent = await htmlMatchesThisRelease(response, request);
      if (!coherent) return null;
      const copy = response.clone();
      try { await cache.put(request, copy); } catch (_) { /* quota, or evicted */ }
    }
    return response;
  });
  event.waitUntil(network.catch(() => {}));

  if (!cached) {
    // Genuinely nothing to fall back to (a first visit, or an asset this build
    // never precached) — the network is the only answer there is. A `null`
    // here is the coherence refusal above with no cached copy to refuse in
    // favour of, which can only happen if this worker's own install never
    // stored "./"; serving the newer markup is then strictly better than
    // serving nothing.
    //
    // BOUNDED, unlike before. "Wait however long it takes" was the reading, and
    // on a connection that accepts and then answers nothing it meant a blank
    // page with no error, no timeout and no way to tell it from a hang — the
    // one case the rest of this file is built around. The budget is the
    // generous one: this is the shell with no cached copy, so giving up early
    // costs the whole launch, and Response.error() at least lets the browser
    // show its own message instead of a white screen forever.
    try {
      const answer = await withNetworkTimeout(network, ASSET_NETWORK_TIMEOUT_MS);
      if (answer) return answer;
      const retry = await withNetworkTimeout(
        fetch(request.url, { cache: "no-store", credentials: "same-origin" }),
        ASSET_NETWORK_TIMEOUT_MS
      );
      return retry || Response.error();
    } catch (_) {
      return Response.error();
    }
  }

  // A launch with a shell on hand opens it at once. The network copy could
  // only ever be used if it carried THIS release's stamp (htmlMatchesThisRelease
  // refuses any other) — and this worker's install already cached exactly that
  // markup as "./". So waiting for it bought nothing, and cost every launch on a
  // slow connection up to NETWORK_TIMEOUT_MS of splash screen while a 260KB page
  // downloaded only to be thrown away. The fetch above still runs to completion
  // under waitUntil: it refreshes the copy, and a newer stamp on the server
  // still calls registration.update(), so a release reaches this device exactly
  // as before — it is the launch that no longer waits on the check.
  if (request.mode === "navigate") return cached;

  // Give the network a head start, then stop waiting. A rejected fetch (genuinely
  // offline) resolves the race immediately with null, so being offline still
  // costs nothing.
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
  const winner = await Promise.race([network.catch(() => null), timeout]);
  // A 5xx/404 from a half-working server is worse than the copy we already have.
  return winner && winner.ok ? winner : cached;
}
