/** Chrome loads its voices in the background, so the list is empty at first. */
async function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (speechSynthesis.getVoices().length === 0) {
    await new Promise((resolve) => {
      speechSynthesis.addEventListener("voiceschanged", resolve, { once: true });
      setTimeout(resolve, 1000);
    });
  }
  return speechSynthesis.getVoices();
}

let latest = 0;

/** Reads text aloud with the browser's own voice and resolves when it has finished. */
export async function speak(text: string): Promise<void> {
  if (!("speechSynthesis" in window)) return;
  const turn = ++latest;
  const allVoices = await loadVoices();
  if (turn !== latest) return; // stopped while the voices were loading
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    // Voices on the device keep the text on the device; others are read out by a remote service
    const voices = allVoices.filter((v) => v.localService && v.lang.startsWith("en"));
    utterance.voice = voices.find((v) => v.lang === "en-IN") ?? voices[0] ?? null;
    utterance.lang = utterance.voice?.lang ?? "en-IN";
    // Some browsers never say they have finished, so don't wait forever
    const limit = setTimeout(resolve, 3000 + text.split(/\s+/).length * 600);
    utterance.onend = utterance.onerror = () => {
      clearTimeout(limit);
      resolve();
    };
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  });
}

export function stopSpeaking() {
  latest++;
  window.speechSynthesis?.cancel();
}

const FORMATS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

/** Starts recording. The returned function stops it and gives the recording. */
export function record(stream: MediaStream): () => Promise<Blob> {
  const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.start();
  return () =>
    new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
      recorder.stop();
    });
}
