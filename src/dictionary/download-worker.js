// The dictionary's download, off the page's own thread.
//
// Reading eighty files, checking each is the dictionary and packing it to keep is
// several seconds of a phone's work, done while somebody is reading: on the page, the
// text stuttered under them. download.js starts this, and does the same on the page
// where a browser cannot run it.

import { dictionaryFolder } from "./files.js?v=__BUILD__";

// { folders: [[edition, cache name]], base, how } → { part: true } for each part as it
// is dealt with, then { problems }, or { error, why } when it could not be done at all.
self.onmessage = async ({ data: { folders, base, how } }) => {
  const problems = [];
  try {
    for (const [edition, cacheName] of folders) {
      problems.push(...await dictionaryFolder(edition, cacheName, base).download({ ...how, onPart: () => self.postMessage({ part: true }) }));
    }
    self.postMessage({ problems });
  } catch (error) {
    self.postMessage({ error: error.message, why: error.why || "" });
  }
};
