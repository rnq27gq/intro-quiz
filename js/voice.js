// 読み上げ（speechSynthesis）と音声認識（SpeechRecognition）。非対応端末では何もしない

const synth = window.speechSynthesis;
let jaVoice = null;
function pickVoice() {
  const vs = synth?.getVoices?.() || [];
  jaVoice = vs.find((v) => v.lang === 'ja-JP' && v.localService) || vs.find((v) => /^ja/i.test(v.lang)) || null;
}
if (synth) {
  pickVoice();
  synth.addEventListener?.('voiceschanged', pickVoice);
}

export const canSpeak = () => !!synth;

/** タップ操作の中で一度呼ぶ（iPhone は最初の読み上げをユーザー操作内で行う必要がある） */
export function unlockSpeech() {
  if (!synth || unlockSpeech.done) return;
  unlockSpeech.done = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth.speak(u);
  } catch {}
}

/** 読み上げ。読み終わる（または中断される）と resolve */
export function speak(text, { rate = 1.1 } = {}) {
  return new Promise((resolve) => {
    if (!synth || !text) return resolve();
    let done = false;
    const fin = () => { if (!done) { done = true; clearTimeout(guard); resolve(); } };
    // onend が来ない端末があるので文字数から上限時間を決めて保険をかける
    const guard = setTimeout(fin, 2000 + [...text].length * 220);
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      if (jaVoice) u.voice = jaVoice;
      u.rate = rate;
      u.onend = fin;
      u.onerror = fin;
      synth.speak(u);
    } catch { fin(); }
  });
}

export function hush() { try { synth?.cancel(); } catch {} }

// ---------------- 音声認識 ----------------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;

export const canListen = () => !!SR;
export const isListening = () => !!rec;

/**
 * 1回分の発話を聞き取る
 * @param onReady () => void マイクが実際に音を拾い始めた時（1回だけ）
 * @param onInterim (text) => void 途中経過
 * @param onEnd (alts: string[], error: string|null) => void 終了時（中止した時は呼ばない）
 */
export function listen({ onReady, onInterim, onEnd }) {
  cancelListening();
  if (!SR) { onEnd?.([], 'unsupported'); return false; }
  const r = new SR();
  rec = r;
  r.lang = 'ja-JP';
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 5;
  let alts = [];
  let err = null;
  let readyFired = false;
  const ready = () => { if (!readyFired && rec === r) { readyFired = true; onReady?.(); } };
  r.onaudiostart = ready; // マイクが音を拾い始めた
  r.onstart = () => setTimeout(ready, 400); // audiostart が来ない端末の保険
  r.onresult = (e) => {
    const res = e.results[e.results.length - 1];
    const list = Array.from(res, (a) => a.transcript).filter(Boolean);
    if (res.isFinal) alts = list;
    else onInterim?.(list[0] || '');
  };
  r.onerror = (e) => { err = e.error || 'error'; };
  r.onend = () => {
    if (r.aborted) return;
    if (rec === r) rec = null;
    onEnd?.(alts, alts.length ? null : err || 'no-speech');
  };
  try { r.start(); } catch (e) { rec = null; onEnd?.([], 'start'); return false; }
  return true;
}

/** 話し終わった（ここまでの内容で確定） */
export function finishListening() { try { rec?.stop(); } catch {} }

/** 結果を捨てて中止 */
export function cancelListening() {
  if (!rec) return;
  const r = rec;
  rec = null;
  r.aborted = true;
  try { r.abort(); } catch {}
}
