// 読み上げ（speechSynthesis）。非対応端末では何もしない（曲当てクイズの voice.js と同じ作り）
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

/** 読み上げ。読み終わる（または中断される）と resolve */
export function speak(text, { rate = 1 } = {}) {
  return new Promise((resolve) => {
    if (!synth || !text) return resolve();
    let done = false;
    const fin = () => { if (!done) { done = true; clearTimeout(guard); resolve(); } };
    // onend が来ない端末があるので文字数から上限時間を決めて保険をかける
    const guard = setTimeout(fin, 2000 + [...text].length * 250);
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

export function hush() { try { synth?.cancel(); } catch { /* 非対応 */ } }
