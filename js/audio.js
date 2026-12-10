// 音声再生（<audio>1つを使い回し）・次曲プリロード・効果音・Wake Lock

const audio = new Audio();
audio.preload = 'auto';
let preloader = null;
let ctx = null;
let wakeLock = null;

/** ユーザー操作（タップ）の中で呼ぶ: 曲をセットし、無音で一瞬再生して再生許可を得る */
export async function prime(url) {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
  load(url);
  audio.muted = true;
  try { await audio.play(); } catch {}
  audio.pause();
  try { audio.currentTime = 0; } catch {}
  audio.muted = false;
}

export function load(url) {
  if (audio.src !== url) {
    audio.src = url;
    audio.load();
  }
}

export function preload(url) {
  if (!url) return;
  preloader = new Audio();
  preloader.preload = 'auto';
  preloader.src = url;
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

/** ピッ音（カウントダウン用） */
export function beep(freq = 880, ms = 120) {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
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
