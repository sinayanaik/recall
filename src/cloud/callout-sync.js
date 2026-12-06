// The reader's own callouts (src/notes/callout-store.js), carried between their
// devices through their own Supabase project: one row per account in
// `app_callout_types`, holding every entry, deleted ones as tombstones.
//
// Merged per callout, not last-writer-wins on the whole list
// (mergeCalloutTypes in src/render/callout-types.js): a laptop and a phone that
// each made a callout offline both keep both. Each entry's updatedAt is the
// client's clock, written deliberately, so the table has no trigger.
//
// Runs on every sync (reconcileAllDecks in src/sync/reconcile.js) and soon after
// a callout is made, changed or deleted here. Never fails a sync: a project
// that has not re-run supabase_setup.sql keeps its callouts on each device.

import { isMissingRelationError } from "./deck-list.js?v=__BUILD__";
import { CLOUD_TIMEOUT_MS, abortable, withTimeout } from "./net.js?v=__BUILD__";
import { supabaseClient } from "./supabase-client.js?v=__BUILD__";
import { verifiedCloudUserId } from "./auth.js?v=__BUILD__";
import { mergeCalloutTypes, sameCalloutTypes } from "../render/callout-types.js?v=__BUILD__";
import { onCustomCalloutsChanged, readStoredCalloutTypes, writeStoredCalloutTypes } from "../notes/callout-store.js?v=__BUILD__";

export const CALLOUT_TYPES_TABLE = "app_callout_types";

// Once the table is found missing, it is not asked about again this visit.
let tableMissing = false;

function calloutTableUnusable(error) {
  if (isMissingRelationError(error)) return true;
  const code = String(error?.code || "");
  if (code === "PGRST205" || code === "42501") return true;
  return /schema cache|permission denied/i.test(String(error?.message || ""));
}

async function readCalloutRow(userId) {
  const { data, error } = await withTimeout(
    abortable((signal) => supabaseClient
      .from(CALLOUT_TYPES_TABLE)
      .select("types, updated_at")
      .eq("user_id", userId)
      .abortSignal(signal)),
    CLOUD_TIMEOUT_MS,
    "read custom callouts"
  );
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === "object" ? row : null;
}

async function writeCalloutRow(userId, types) {
  const { error } = await withTimeout(
    abortable((signal) => supabaseClient
      .from(CALLOUT_TYPES_TABLE)
      .upsert({ user_id: userId, types, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
      .abortSignal(signal)),
    CLOUD_TIMEOUT_MS,
    "save custom callouts"
  );
  if (error) throw error;
}

// One pass: the account's list down, merged with this device's, and the merge
// up if the account's copy lacked anything. Returns "synced" | "unavailable" |
// "signed-out" | "offline" | "failed"; never throws.
export async function syncCalloutTypesWithCloud(userId) {
  if (!userId || !supabaseClient) return "signed-out";
  if (tableMissing) return "unavailable";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  try {
    const row = await readCalloutRow(userId);
    const remote = Array.isArray(row?.types) ? row.types : [];
    const local = readStoredCalloutTypes();
    const merged = mergeCalloutTypes(local, remote);
    if (!sameCalloutTypes(merged, local)) writeStoredCalloutTypes(merged, { source: "cloud" });
    if (!row ? merged.length > 0 : !sameCalloutTypes(merged, remote)) await writeCalloutRow(userId, merged);
    return "synced";
  } catch (error) {
    if (calloutTableUnusable(error)) {
      tableMissing = true;
      return "unavailable";
    }
    console.warn("Could not sync custom callouts", error);
    return "failed";
  }
}

// A change made here goes up shortly after, without waiting for the next sync.
// Coalesced, so a quick edit and a delete are one write.
let calloutPushTimer = 0;
export function installCalloutSync() {
  onCustomCalloutsChanged(({ source }) => {
    if (source !== "local" || !supabaseClient) return;
    clearTimeout(calloutPushTimer);
    calloutPushTimer = setTimeout(async () => {
      const userId = await verifiedCloudUserId().catch(() => null);
      if (userId) await syncCalloutTypesWithCloud(userId);
    }, 1500);
  });
}
