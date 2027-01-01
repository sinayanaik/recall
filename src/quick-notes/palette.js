// Quick Notes constants, as a LEAF module — it imports nothing.
//
// board.js seeds `qnNewColor` from QUICK_NOTE_DEFAULT_COLOR in a top-level
// initialiser, and board.js and categories.js import each other. Leaving these
// in categories.js meant that initialiser ran first and threw.

// Persisted id of the user's quick_notes deck. Deterministic per user so
// repeated saves always append to the same deck.
export const QUICK_NOTES_DECK_TITLE = "quick_notes";

// True for the quick notes file itself, by id: `quick-notes-<user>`, the same id
// for the life of the account. Three things follow from that and nothing else in
// the library shares them: it cannot be "deleted and made again under a new id",
// so a record saying it was deleted would hold for ever; it is never missing for
// a reason worth believing; and its notes are only ever removed one at a time.
// The TITLE is not asked — a stray file called quick_notes is an ordinary file.
export const QUICK_NOTES_ID_PREFIX = "quick-notes-";

export function isQuickNotesFileId(deckId) {
  return String(deckId || "").startsWith(QUICK_NOTES_ID_PREFIX);
}

// ── What was deleted on purpose ────────────────────────────────────────────
//
// meta.quickNotesDeleted — { [note id | category id]: iso } — travels with the
// file. Everywhere else a card this device has synced and the cloud no longer
// lists is read as "deleted on another device" and dropped. For the quick notes
// that reading cost people their notes: the file's row could be removed and made
// again with one new pin in it, and every other device then threw its own copy
// of the rest away to match. So here a note goes only if this says it was
// deleted; a note that is merely absent is put back.
export const QUICK_NOTES_DELETED_KEY = "quickNotesDeleted";

export function quickNotesDeletedIn(...metas) {
  const out = {};
  for (const meta of metas) {
    const map = meta && typeof meta === "object" ? meta[QUICK_NOTES_DELETED_KEY] : null;
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [id, iso] of Object.entries(map)) {
      if (!out[id] || String(iso) > String(out[id])) out[id] = String(iso);
    }
  }
  return out;
}

// Curated swatch palette offered when creating a category (theme-friendly).
export const QUICK_NOTE_COLOR_PALETTE = [
  "#3b82f6", "#8b5cf6", "#ec4899", "#ef4444", "#f97316",
  "#eab308", "#22c55e", "#14b8a6", "#06b6d4", "#64748b"
];

export const QUICK_NOTE_DEFAULT_COLOR = QUICK_NOTE_COLOR_PALETTE[0];

// Local mirror of the managed category set, so the board can render instantly
// (and offline) before/without a cloud deck load.
export const QUICK_NOTE_CATEGORIES_CACHE_KEY = "recall:quickNoteCategories";
