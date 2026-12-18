// My Files → ⋯ → Recently deleted: the files kept by src/library/trash.js,
// with Restore and Delete forever for each, and Empty for all of them.

import { defaultDeckCategory } from "../core/constants.js?v=__BUILD__";
import { showConfirmModal, showToast } from "../ui/feedback.js?v=__BUILD__";
import { restoreTrashItems } from "./my-decks-actions.js?v=__BUILD__";
import { TRASH_KEEP_DAYS, emptyTrash, eraseForever, listTrash, trashDaysLeft } from "./trash.js?v=__BUILD__";

let openDialog = null;

function whenDeleted(ms) {
  const minutes = Math.floor((Date.now() - ms) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function closeTrashDialog() {
  if (!openDialog) return false;
  openDialog.remove();
  openDialog = null;
  return true;
}

export function isTrashDialogOpen() {
  return Boolean(openDialog);
}

export async function openTrashDialog() {
  closeTrashDialog();
  const modal = document.createElement("section");
  modal.className = "category-choice-modal trash-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-label", "Recently deleted");
  modal.id = "trashModal";

  const shell = document.createElement("div");
  shell.className = "category-choice-shell trash-shell";
  const head = document.createElement("div");
  head.className = "category-choice-head";
  const text = document.createElement("div");
  const h2 = document.createElement("h2");
  h2.textContent = "Recently deleted";
  const p = document.createElement("p");
  p.textContent = `Files you delete are kept on this device for ${TRASH_KEEP_DAYS} days. Restoring one brings it back as a new file in its old folder, and it syncs again.`;
  text.append(h2, p);
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.innerHTML = "&#215;";
  close.addEventListener("click", closeTrashDialog);
  head.append(text, close);

  const list = document.createElement("div");
  list.className = "trash-list";
  list.setAttribute("role", "list");

  const actions = document.createElement("div");
  actions.className = "category-choice-actions";
  const empty = document.createElement("button");
  empty.type = "button";
  empty.className = "trash-empty-btn";
  empty.textContent = "Empty Recently deleted";
  const done = document.createElement("button");
  done.type = "button";
  done.textContent = "Close";
  done.addEventListener("click", closeTrashDialog);
  actions.append(empty, done);

  shell.append(head, list, actions);
  modal.append(shell);
  modal.addEventListener("click", (event) => { if (event.target === modal) closeTrashDialog(); });
  document.body.append(modal);
  openDialog = modal;

  const paint = async () => {
    const items = await listTrash();
    if (openDialog !== modal) return;
    list.innerHTML = "";
    empty.disabled = !items.length;
    if (!items.length) {
      const none = document.createElement("p");
      none.className = "trash-none";
      none.textContent = "Nothing here. Deleted files appear here for 30 days.";
      list.append(none);
      return;
    }
    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "trash-row";
      row.setAttribute("role", "listitem");
      row.dataset.trashId = item.trashId;
      const info = document.createElement("div");
      info.className = "trash-info";
      const name = document.createElement("div");
      name.className = "trash-title";
      name.textContent = item.title || "Untitled file";
      const meta = document.createElement("div");
      meta.className = "trash-meta";
      const folder = item.category && item.category !== defaultDeckCategory ? item.category.split("/").join(" › ") : "Top level";
      const facts = [`${item.cardCount || 0} card${item.cardCount === 1 ? "" : "s"}`];
      if (item.hasNotes) facts.push("notes");
      if (item.pageCount) facts.push(`${item.pageCount} Canvas page${item.pageCount === 1 ? "" : "s"}`);
      const left = trashDaysLeft(item);
      meta.textContent = `${folder} · ${facts.join(", ")} · deleted ${whenDeleted(item.deletedAt)} · ${left} day${left === 1 ? "" : "s"} left`;
      info.append(name, meta);

      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "trash-restore";
      restore.textContent = "Restore";
      restore.addEventListener("click", async () => {
        restore.disabled = true;
        erase.disabled = true;
        await restoreTrashItems([item.trashId]);
        paint();
      });
      const erase = document.createElement("button");
      erase.type = "button";
      erase.className = "trash-erase";
      erase.textContent = "Delete forever";
      erase.addEventListener("click", () => {
        showConfirmModal(`Delete "${item.title || "Untitled file"}" forever? This one can't be undone.`, async () => {
          try {
            await eraseForever(item.trashId);
          } catch (error) {
            console.warn("Could not erase a deleted file", error);
            showToast("Couldn't delete it — still in Recently deleted", "error");
          }
          paint();
        }, { confirmLabel: "Delete forever", danger: true });
      });
      const buttons = document.createElement("div");
      buttons.className = "trash-buttons";
      buttons.append(restore, erase);
      row.append(info, buttons);
      list.append(row);
    });
  };

  empty.addEventListener("click", () => {
    showConfirmModal("Delete everything in Recently deleted forever? This can't be undone.", async () => {
      try {
        const n = await emptyTrash();
        showToast(`${n} file${n === 1 ? "" : "s"} deleted forever`, "info");
      } catch (error) {
        console.warn("Could not empty Recently deleted", error);
        showToast("Couldn't empty Recently deleted", "error");
      }
      paint();
    }, { confirmLabel: "Delete forever", danger: true });
  });

  await paint();
  done.focus();
}
