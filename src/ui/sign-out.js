// Sign out: sync, then say what would be lost, then take the files with it.
//
// The library is a mirror of ONE account's cloud data, and leaving it behind on
// sign-out left that account's entire contents readable by whoever used the
// browser next — the decks stayed in My Decks and opened normally, because every
// read is local. So signing out removes them, which is only as safe as the last
// sync — and the button never ran one. Whatever had been pinned or written in
// the last few minutes existed nowhere else and went with the rest, without a
// word: the question it asked counted only the files that had NEVER synced, so
// an old file holding five new notes was "already synced".
//
// So, in order:
//
//   1. one question, before anything happens;
//   2. everything on screen saved here, then a whole sync (the same one Shut
//      down runs);
//   3. if that left anything unsent — offline, a lapsed sign-in, a file that
//      failed — a second question that names it. Cancel keeps everything,
//      signed in, exactly as it was;
//   4. only then the sign-out, and the files.

import { resetLocalLibrary } from "../boot.js?v=__BUILD__";
import { handleLogout } from "../cloud/auth.js?v=__BUILD__";
import { isSignedIn } from "../cloud/supabase-client.js?v=__BUILD__";
import { readLocalDeckIndex } from "../library/local-library.js?v=__BUILD__";
import { describeUnsyncedWork, syncToTheEnd, unsyncedWork } from "../sync/unsynced.js?v=__BUILD__";
import { setButtonLoading, showConfirmModal, showToast } from "./feedback.js?v=__BUILD__";
import { flushForShutdown } from "./shutdown.js?v=__BUILD__";

// How long the sync is given before the question is asked anyway. Past it the
// answer is still honest — it is read off what has and has not been sent — and
// nobody is left looking at a button that does nothing on a bad connection.
export const SIGN_OUT_SYNC_MS = 60000;

let signingOut = false;

const ask = (message, options) => new Promise((resolve) => {
  showConfirmModal(message, () => resolve(true), { danger: true, ...options, onCancel: () => resolve(false) });
});

async function syncBeforeSignOut() {
  flushForShutdown();
  if (!isSignedIn || !navigator.onLine) return;
  showToast("Syncing before signing out…", "info");
  let timer = 0;
  await Promise.race([
    syncToTheEnd().catch((error) => console.warn("The sync before signing out failed", error)),
    new Promise((resolve) => { timer = setTimeout(resolve, SIGN_OUT_SYNC_MS); })
  ]);
  clearTimeout(timer);
}

async function signOutAndWipe(total) {
  // Sign out FIRST. It flips isSignedIn, which is what every sync entry point
  // gates on — wiping while a reconcile could still start would have it read
  // an empty library against a full cloud and spend the next few minutes
  // downloading everything back.
  await handleLogout();
  try {
    await resetLocalLibrary();
    showToast(total ? `Signed out — ${total} file${total === 1 ? "" : "s"} removed from this device` : "Signed out", "success");
  } catch (error) {
    console.warn("Could not clear the local deck library on sign-out", error);
    showToast("Signed out, but the files on this device could not be removed", "error");
  }
}

export async function signOutSafely(button = null) {
  if (signingOut) return;
  signingOut = true;
  try {
    const total = readLocalDeckIndex().length;
    if (!total) { await signOutAndWipe(0); return; }

    // One paragraph, no newlines: .confirm-modal-message renders with textContent
    // and the default white-space, so a "\n\n" here would collapse to a space.
    const sure = await ask(
      `Sign out and remove all ${total} file${total === 1 ? "" : "s"} from this device? `
      + "Recall syncs first, so everything stays in your Supabase project and comes back when you sign in again.",
      { confirmLabel: "Sign out" }
    );
    if (!sure) return;

    if (button) setButtonLoading(button, true, "Syncing…");
    try { await syncBeforeSignOut(); } finally { if (button) setButtonLoading(button, false); }

    const left = describeUnsyncedWork(await unsyncedWork());
    if (left) {
      const anyway = await ask(
        `${navigator.onLine ? "The sync didn't finish" : "You're offline"}, and this is only on this device: ${left}. `
        + "Sign out now and it will be gone for good. Cancel to keep it, then sync first, or use My Files → ⋯ → Backup.",
        { confirmLabel: "Sign out and lose it" }
      );
      if (!anyway) { showToast("Still signed in — nothing was removed", "info"); return; }
    }
    await signOutAndWipe(readLocalDeckIndex().length);
  } finally {
    signingOut = false;
  }
}
