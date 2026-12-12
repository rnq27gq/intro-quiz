// 音声再生（<audio>1つを使い回し）・曲の丸ごと先読み・効果音・Wake Lock
//
// 途切れ対策: 試聴（約30秒・1MB前後）は再生前にメモリへ丸ごとダウンロードし、Blob URL で再生する。
// 再生中は通信しないので、電波が弱い所でも音が途切れにくい。次の曲の先読みは今の曲を読み終えてから1曲ずつ行う。
// 丸ごと取れない時（通信エラー・CORS 不可など）はこれまで通りストリーミング再生にする。

const audio = new Audio();
audio.preload = 'auto';
let curKey = null; // 今セットしている曲（元の URL）
let ctx = null;
let wakeLock = null;
let sfxOn = true;

const full = new Map(); // url -> Promise<string|null>（Blob URL）
const ready = new Map(); // url -> Blob URL（読み終えたもの）
const MAX_CACHE = 4;

/** 曲を丸ごとダウンロード（同じ URL は1回だけ）。成功すると Blob URL、失敗すると null */
export function fetchFull(url) {
  if (!url) return Promise.resolve(null);
  if (!full.has(url)) {
    const p = fetch(url, { mode: 'cors' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !b.size) return null;
        const u = URL.createObjectURL(b);
        ready.set(url, u);
        return u;
      })
      .catch(() => null);
    full.set(url, p);
    // 古いものから捨てる（今セット中の曲は残す）
    for (const k of full.keys()) {
      if (full.size <= MAX_CACHE) break;
      if (k === curKey || k === url) continue;
      const b = ready.get(k);
      if (b) URL.revokeObjectURL(b);
      ready.delete(k);
      full.delete(k);
    }
  }
  return full.get(url);
}

/** 丸ごと読み込み済みか */
export const isFull = (url) => ready.has(url);

/** ユーザー操作（タップ）の中で呼ぶ: 曲をセットし、無音で一瞬再生して再生許可を得る */
export async function prime(url) {
  if (sfxOn) {
    try {
      ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    } catch {}
  }
  load(url);
  audio.muted = true;
  try { await audio.play(); } catch {}
  audio.pause();
  try { audio.currentTime = 0; } catch {}
  audio.muted = false;
}

/** 曲をセット。丸ごと読み込み済みならメモリから、まだなら URL から */
export function load(url) {
  const src = ready.get(url) || url;
  if (curKey === url && audio.src === src) return;
  curKey = url;
  audio.src = src;
  audio.load();
}

/** ストリーミングでセットした後に丸ごと読み終えたら、再生前に限りメモリ版へ差し替える */
export function upgrade(url) {
  if (curKey !== url || !ready.has(url) || audio.src === ready.get(url)) return;
  if (!audio.paused || audio.currentTime > 0.05) return;
  audio.src = ready.get(url);
  audio.load();
}

export async function play(fromSec) {
  if (typeof fromSec === 'number' && Math.abs(audio.currentTime - fromSec) > 0.3) {
    try { audio.currentTime = fromSec; } catch {}
  }
  await audio.play();
}

export function pause() { audio.pause(); }
export function stop() { audio.pause(); try { audio.currentTime = 0; } catch {} }
export const currentTime = () => audio.currentTime || 0;
export const isPlaying = () => !audio.paused && !audio.ended;
export function onEnded(fn) { audio.onended = fn; }
export function onError(fn) { audio.onerror = fn; }
export function setVolume(v) { audio.volume = v; }

/** 効果音（Web Audio）を使うか。オフなら AudioContext を作らない・止める */
export function setSfx(on) {
  sfxOn = on;
  if (!on && ctx) { try { ctx.close(); } catch {} ctx = null; }
}

/** ピッ音（カウントダウン用） */
export function beep(freq = 880, ms = 120) {
  if (!sfxOn) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.25, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + ms / 1000);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + ms / 1000);
  } catch {}
}

/** マイクがオンになった合図（上がる2音「ピロン」） */
export function micOn() {
  beep(988, 90);
  setTimeout(() => beep(1480, 160), 90);
}

export function chime(ok) {
  if (ok) { beep(1046, 150); setTimeout(() => beep(1318, 250), 150); }
  else { beep(220, 400); }
}

export async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') keepAwake();
});
