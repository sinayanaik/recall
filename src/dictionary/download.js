// ☰ → App → Download the dictionary: all of it on this device, for looking
// words up with no connection.
//
// Nothing needs it. Each part is kept the first time a word in it is looked up
// (src/dictionary/files.js); this fetches the parts nobody has needed yet, of the
// English and the Hindi both — one row, because one card shows the two.

import { el } from "../core/dom.js?v=__BUILD__";
import { showToast } from "../ui/feedback.js?v=__BUILD__";
import { hindiFiles } from "./hindi.js?v=__BUILD__";
import { englishFiles } from "./lookup.js?v=__BUILD__";

const DICTIONARY_ROW_LABEL = "\u{1F4D6} Download the dictionary";
let dictionaryDownloading = false;

// { missing: how many files, bytes: how much that is, canKeep }
export async function dictionaryOnThisDevice() {
  const both = await Promise.all([englishFiles.onThisDevice(), hindiFiles.onThisDevice()]);
  return { missing: both[0].missing.length + both[1].missing.length, bytes: both[0].bytes + both[1].bytes, canKeep: both.every((one) => one.canKeep) };
}

// `onProgress(done, of)`. Resolves with how many files could not be fetched.
export async function downloadDictionary(onProgress = () => {}) {
  const { missing } = await dictionaryOnThisDevice();
  let done = 0;
  const onFile = () => onProgress(++done, missing);
  return (await englishFiles.download(onFile)) + (await hindiFiles.download(onFile));
}

const megabytes = (bytes) => `${Math.max(0.1, bytes / 1048576).toFixed(1)} MB`;

// What the row says: how much is still to fetch, or that it is all here.
export async function refreshDictionaryRow() {
  const button = el.dictionaryBtn;
  if (!button || dictionaryDownloading) return;
  try {
    const { missing, bytes, canKeep } = await dictionaryOnThisDevice();
    if (dictionaryDownloading) return;
    button.disabled = !canKeep || !missing;
    button.textContent = missing ? `${DICTIONARY_ROW_LABEL} (${megabytes(bytes)})` : "\u{1F4D6} Dictionary is on this device";
  } catch (_) {
    // Offline and never used: the plain label, and the press says why.
    button.textContent = DICTIONARY_ROW_LABEL;
  }
}

export async function downloadWholeDictionary() {
  const button = el.dictionaryBtn;
  if (!button || dictionaryDownloading) return;
  if (!navigator.onLine) {
    showToast("Downloading the dictionary needs a connection", "error");
    return;
  }
  dictionaryDownloading = true;
  button.disabled = true;
  try {
    const failed = await downloadDictionary((done, of) => {
      button.textContent = `\u{1F4D6} Downloading… ${Math.round((done / of) * 100)}%`;
    });
    if (failed) showToast("Part of the dictionary didn't download. Press it again to go on from there", "error");
    else showToast("The dictionary is on this device");
  } catch (error) {
    console.warn("Could not download the dictionary", error);
    showToast("Couldn't download the dictionary", "error");
  } finally {
    dictionaryDownloading = false;
    button.disabled = false;
    await refreshDictionaryRow();
  }
}
