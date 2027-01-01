// All of the dictionary on this device, for looking words up with no connection.
//
// It fetches itself: once the app has been open a little while, the parts nobody has
// needed yet, of the English and the Hindi both, one or two at a time. Interrupted, it
// goes on from there the next time the app is open and online. Not where the device is
// set to save data, nor on the slowest of connections: there, and for whoever would
// rather not wait, it is ☰ → App → Download the dictionary — one row, because one card
// shows the two.

import { el } from "../core/dom.js?v=__BUILD__";
import { showToast } from "../ui/feedback.js?v=__BUILD__";
import { dictionaryProblemText } from "./files.js?v=__BUILD__";
import { HINDI_CACHE_NAME, HINDI_EDITION, hindiFiles } from "./hindi.js?v=__BUILD__";
import { DICTIONARY_CACHE_NAME, DICTIONARY_EDITION, englishFiles } from "./lookup.js?v=__BUILD__";

const DICTIONARY_ROW_LABEL = "\u{1F4D6} Download the dictionary";
// Past the work of starting up, and past anyone who only looks in.
const BY_ITSELF_AFTER_MS = 20000;
const BY_ITSELF_AGAIN_MS = [60000, 300000];
// What may have passed by then. A network that blocks the files will block them again.
const WORTH_WAITING_FOR = new Set(["failed", "busy", "slow"]);

let dictionaryDownload = null; // { done, of } while one is running, by itself or asked for
let triesByItself = 0;

// { missing: how many files, bytes: how much that is, canKeep }
export async function dictionaryOnThisDevice() {
  const both = await Promise.all([englishFiles.onThisDevice(), hindiFiles.onThisDevice()]);
  return { missing: both[0].missing.length + both[1].missing.length, bytes: both[0].bytes + both[1].bytes, canKeep: both.every((one) => one.canKeep) };
}

// The Hindi first: for the English, there is an online dictionary to ask meanwhile.
const DOWNLOAD_ORDER = [[HINDI_EDITION, HINDI_CACHE_NAME], [DICTIONARY_EDITION, DICTIONARY_CACHE_NAME]];

// download-worker.js doing it, so that nothing on the screen waits for it. Resolves as
// downloadDictionary does, or with null where there is no such worker to be had, or it
// stopped: what it had kept by then is kept.
function downloadInWorker(how, onPart) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL("src/dictionary/download-worker.js?v=__BUILD__", document.baseURI), { type: "module", name: "recall-dictionary" });
    } catch (_) {
      resolve(null);
      return;
    }
    const settle = (finish, value) => { worker.terminate(); finish(value); };
    worker.onerror = (event) => { event.preventDefault?.(); settle(resolve, null); };
    worker.onmessage = ({ data }) => {
      if (data.part) onPart();
      else if (data.problems) settle(resolve, data.problems);
      else settle(reject, Object.assign(new Error(data.error), { why: data.why }));
    };
    worker.postMessage({ folders: DOWNLOAD_ORDER, base: document.baseURI, how });
  });
}

// `onProgress(done, of)`. Resolves with why each file that could not be fetched wasn't.
export async function downloadDictionary(onProgress = () => {}, { quietly = false } = {}) {
  const { missing } = await dictionaryOnThisDevice();
  let done = 0;
  const onPart = () => onProgress(Math.min(++done, missing), missing);
  const how = { atOnce: quietly ? 2 : 4, quietly };
  const problems = await downloadInWorker(how, onPart);
  if (problems) return problems;
  return [...await hindiFiles.download({ ...how, onPart }), ...await englishFiles.download({ ...how, onPart })];
}

const megabytes = (bytes) => `${Math.max(0.1, bytes / 1048576).toFixed(1)} MB`;

function paintDownloading() {
  const { done, of } = dictionaryDownload;
  el.dictionaryBtn.disabled = true;
  el.dictionaryBtn.textContent = `\u{1F4D6} Downloading the dictionary… ${Math.round((done / of) * 100)}%`;
}

// What the row says: how much is still to fetch, how far it has got, or that it is all
// here.
export async function refreshDictionaryRow() {
  const button = el.dictionaryBtn;
  if (!button) return;
  if (dictionaryDownload) { paintDownloading(); return; }
  try {
    const { missing, bytes, canKeep } = await dictionaryOnThisDevice();
    if (dictionaryDownload) return;
    button.disabled = !canKeep || !missing;
    button.textContent = missing ? `${DICTIONARY_ROW_LABEL} (${megabytes(bytes)})` : "\u{1F4D6} Dictionary is on this device";
  } catch (_) {
    // Offline and never used: the plain label, and the press says why.
    button.disabled = false;
    button.textContent = DICTIONARY_ROW_LABEL;
  }
}

// One at a time, with the row following it.
async function runDownload(options) {
  dictionaryDownload = { done: 0, of: 1 };
  try {
    return await downloadDictionary((done, of) => {
      dictionaryDownload = { done, of };
      if (el.dictionaryBtn) paintDownloading();
    }, options);
  } finally {
    dictionaryDownload = null;
    refreshDictionaryRow();
  }
}

export async function downloadWholeDictionary() {
  if (!el.dictionaryBtn || dictionaryDownload) return;
  if (!navigator.onLine) {
    showToast("Downloading the dictionary needs a connection", "error");
    return;
  }
  el.dictionaryBtn.disabled = true;
  try {
    const problems = await runDownload();
    if (problems.length) showToast(`Part of the dictionary didn't download. ${dictionaryProblemText(problems[0])}`, "error");
    else showToast("The dictionary is on this device");
  } catch (error) {
    console.warn("Could not download the dictionary", error);
    showToast(dictionaryProblemText(error.why) || "Couldn't download the dictionary", "error");
  }
}

const savingData = () => Boolean(navigator.connection?.saveData || /2g$/.test(navigator.connection?.effectiveType || ""));

async function downloadByItself() {
  if (dictionaryDownload || !navigator.onLine || savingData()) return;
  let why = "";
  try {
    const { missing, canKeep } = await dictionaryOnThisDevice();
    if (!missing || !canKeep || dictionaryDownload) return;
    // One window does it for all of them.
    const run = async (lock) => (lock ? (await runDownload({ quietly: true }))[0] || "" : "");
    why = navigator.locks ? await navigator.locks.request("recall-dictionary-download", { ifAvailable: true }, run) : await run(true);
  } catch (error) {
    why = error.why || "";
  }
  if (!why) return;
  console.warn("The dictionary is not all on this device yet", why);
  if (WORTH_WAITING_FOR.has(why) && triesByItself < BY_ITSELF_AGAIN_MS.length) setTimeout(downloadByItself, BY_ITSELF_AGAIN_MS[triesByItself++]);
}

export function startDictionaryDownload() {
  const soonWhenIdle = () => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => { downloadByItself(); }, { timeout: 10000 }) : downloadByItself());
  setTimeout(soonWhenIdle, BY_ITSELF_AFTER_MS);
  window.addEventListener("online", () => { triesByItself = 0; setTimeout(soonWhenIdle, BY_ITSELF_AFTER_MS / 4); });
}
