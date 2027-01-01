// 🔊: the word, said aloud by the device's own voice.
//
// Nothing is downloaded and nothing is sent by the app. Which voices there are is
// the device's business; an Indian English one is taken first, then British, then
// whatever English there is, and one that works offline before one that does not.
// With no English voice at all there is no button.

const ACCENTS = ["en-in", "en-gb", "en-au", "en-us"];
const voiceListeners = new Set();
const speech = typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window ? window.speechSynthesis : null;

// Chrome has no voices until it has been asked, and then says so with an event.
speech?.addEventListener?.("voiceschanged", () => { for (const listener of voiceListeners) listener(); });

function englishVoice() {
  const rank = (voice) => {
    const accent = ACCENTS.indexOf(String(voice.lang).toLowerCase().replace("_", "-"));
    return (voice.localService ? 0 : 10) + (accent === -1 ? ACCENTS.length : accent);
  };
  return (speech?.getVoices() || []).filter((voice) => /^en\b/i.test(String(voice.lang).replace("_", "-"))).sort((a, b) => rank(a) - rank(b))[0] || null;
}

export const canSpeak = () => Boolean(englishVoice());

export function onVoicesChange(listener) {
  voiceListeners.add(listener);
}

// Says it a little slower than talking: it is being listened to, not followed.
export function speakWord(word) {
  const voice = englishVoice();
  if (!voice) return false;
  speech.cancel();
  const said = new SpeechSynthesisUtterance(String(word || ""));
  said.voice = voice;
  said.lang = voice.lang;
  said.rate = 0.85;
  speech.speak(said);
  return true;
}

export function stopSpeaking() {
  speech?.cancel();
}
