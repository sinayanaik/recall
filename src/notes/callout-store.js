// The reader's own callouts, kept on this device: made, changed and deleted from
// the / menu (New callout…, and the ✎ on a callout's row — the form is
// src/notes/callout-editor.js). What a custom callout IS, and how it is drawn,
// is src/render/callout-types.js; this is where the list lives between visits.
//
// localStorage, `recall:callout-types-v1`: every entry, deleted ones kept as
// tombstones so a deletion reaches the account's other devices
// (src/cloud/callout-sync.js) instead of being brought back by them. Carried in
// a whole-library backup (BACKED_UP_SETTINGS_KEYS in src/backup/archive-format.js).
//
// Whoever needs to redraw when the list changes listens with
// onCustomCalloutsChanged — the Notes, Live editing, the / menu, the cloud
// push — so this module imports none of them.

import { cleanCustomCallout, customCalloutType, isBuiltInCalloutName, setCustomCalloutTypes } from "../render/callout-types.js?v=__BUILD__";

export const CALLOUT_TYPES_KEY = "recall:callout-types-v1";

const calloutListeners = new Set();

export function readStoredCalloutTypes() {
  try {
    const list = JSON.parse(localStorage.getItem(CALLOUT_TYPES_KEY) || "[]");
    return Array.isArray(list) ? list.map(cleanCustomCallout).filter(Boolean) : [];
  } catch {
    return [];
  }
}

// `source`: "local" (made or changed here), "cloud" (another device's, brought
// down by a sync), "storage" (another tab of this browser).
export function writeStoredCalloutTypes(list, { source = "local" } = {}) {
  const clean = (Array.isArray(list) ? list : []).map(cleanCustomCallout).filter(Boolean);
  try {
    localStorage.setItem(CALLOUT_TYPES_KEY, JSON.stringify(clean));
  } catch (error) {
    // Storage full or private mode: still drawn for this visit.
    console.warn("Could not save custom callouts", error);
  }
  applyCalloutTypes(clean, source);
  return clean;
}

function applyCalloutTypes(list, source) {
  setCustomCalloutTypes(list);
  for (const listener of calloutListeners) {
    try {
      listener({ source });
    } catch (error) {
      console.warn("A custom-callout listener failed", error);
    }
  }
}

export function onCustomCalloutsChanged(listener) {
  if (typeof listener !== "function") return () => {};
  calloutListeners.add(listener);
  return () => calloutListeners.delete(listener);
}

// At boot, before the Notes are first drawn.
let customCalloutsLoaded = false;
export function loadCustomCallouts() {
  if (customCalloutsLoaded) return;
  customCalloutsLoaded = true;
  setCustomCalloutTypes(readStoredCalloutTypes());
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key === CALLOUT_TYPES_KEY) applyCalloutTypes(readStoredCalloutTypes(), "storage");
    });
  }
}

// Why a name cannot be used, or "" when it can. `currentId` is the callout
// being changed, whose own name is of course still free to it.
export function customCalloutNameProblem(label, id, currentId = "") {
  if (!String(label || "").trim()) return "Give it a name.";
  if (!id) return "Start the name with a letter (a–z).";
  if (isBuiltInCalloutName(id)) return `“${id}” is a built-in callout — pick another name.`;
  if (id !== currentId && customCalloutType(id)) return `You already have a “${customCalloutType(id).label}” callout.`;
  return "";
}

// Make or change one. A changed one keeps its id, so every `[!id]` already
// written keeps drawing with it.
export function saveCustomCallout({ id, label, icon, color }) {
  const entry = cleanCustomCallout({ id, label, icon, color, updatedAt: Date.now() });
  if (!entry) return null;
  // A changed one stays where it was in the list; a new one goes last.
  const list = readStoredCalloutTypes();
  const at = list.findIndex((item) => item.id === entry.id);
  if (at >= 0) list[at] = entry;
  else list.push(entry);
  writeStoredCalloutTypes(list);
  return entry;
}

// The definition goes; the `[!id]` text written with it stays, and is drawn as
// a note titled with its name, like any type nobody knows.
export function deleteCustomCallout(id) {
  const key = String(id || "").toLowerCase();
  const list = readStoredCalloutTypes().map((item) => (item.id === key ? { id: key, deleted: true, updatedAt: Date.now() } : item));
  writeStoredCalloutTypes(list);
}
