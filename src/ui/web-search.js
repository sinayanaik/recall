// Searching the web for the words you selected, and the prefix put in front of
// them.
//
// "Usually when I search for a word or a sentence just searching isn't enough,
// I need to add some prefix with this." So: one text box in ☰ → App (Search
// prefix). Empty, a search is for exactly the words selected. Set — "meaning
// of" — every search the app opens starts with it: the magnifier on the
// selection bar and "Search the web" in a highlight's menu, which are the two
// callers of openWebSearchFor in src/main.js.
//
// Per device, like Auto-sync beside it, and carried in a library backup
// (BACKED_UP_SETTINGS_KEYS in src/backup/archive-format.js). Nothing to do with
// the search box in My Files.
//
// Imports nothing, so tools/web-search-check.mjs can run it in Node.

export const WEB_SEARCH_PREFIX_KEY = "recall:webSearchPrefix";

// The box in the menu has the same number as its maxlength.
export const WEB_SEARCH_PREFIX_MAX_CHARS = 120;

// Capped because a URL carrying a whole selected page is rejected by every
// engine, and by most proxies before it gets there. The cap is on the whole
// query, prefix first, so a long selection loses its own tail and never the
// prefix.
export const WEB_QUERY_MAX_CHARS = 512;

// What was typed, where storage refuses to keep it (private mode, storage
// full): it still holds until the page is closed. null when storage has it.
let unsavedPrefix = null;

export function normalizeWebSearchPrefix(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, WEB_SEARCH_PREFIX_MAX_CHARS).trim();
}

// Read from storage every time rather than kept in a variable, so a prefix set
// in another tab, or brought by a restored backup, is used by the next search.
export function getWebSearchPrefix() {
  if (unsavedPrefix !== null) return unsavedPrefix;
  try {
    return normalizeWebSearchPrefix(localStorage.getItem(WEB_SEARCH_PREFIX_KEY));
  } catch {
    return "";
  }
}

export function setWebSearchPrefix(value) {
  const prefix = normalizeWebSearchPrefix(value);
  try {
    if (prefix) localStorage.setItem(WEB_SEARCH_PREFIX_KEY, prefix);
    else localStorage.removeItem(WEB_SEARCH_PREFIX_KEY);
    unsavedPrefix = null;
  } catch {
    unsavedPrefix = prefix;
  }
  return prefix;
}

// "" when there is nothing to search for — a prefix alone is not a search.
export function webSearchUrl(text, prefix = "") {
  const words = String(text ?? "").trim();
  if (!words) return "";
  const lead = normalizeWebSearchPrefix(prefix);
  const query = (lead ? `${lead} ${words}` : words)
    .slice(0, WEB_QUERY_MAX_CHARS)
    // Half of a two-part character (an emoji cut by the cap, or a stray half
    // out of a PDF) makes encodeURIComponent throw, and the button do nothing.
    .replace(/\p{Surrogate}/gu, "");
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

export function openWebSearchFor(text) {
  const url = webSearchUrl(text, getWebSearchPrefix());
  if (url) window.open(url, "_blank", "noopener");
}
