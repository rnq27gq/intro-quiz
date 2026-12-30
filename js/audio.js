// 音声再生（<audio>1つを使い回し）・曲の丸ごと先読み・変な音（早回し/スロー/逆再生）・効果音・音の診断・Wake Lock
//
// 途切れ対策:
// - 試聴（約30秒・1MB前後）は再生前にメモリへ丸ごとダウンロードし、Blob URL で再生する（再生中は通信しない）。
//   配信元 audio-ssl.itunes.apple.com は Access-Control-Allow-Origin: * を返すので fetch で取れる。取れない時はストリーミング
// - iPhone（Safari 16.4+）は navigator.audioSession.type を 'playback'（音楽再生）に固定し、マイクを使う間だけ 'play-and-record' にする
// - 効果音の Web Audio は鳴らし終えたら止める（suspend）。鳴らさない間は動かさない

const audio = new Audio();
audio.preload = 'auto';
let curKey = null; // 今セットしている曲（元の URL＋種類）
let ctx = null;
let wakeLock = null;
let sfxOn = true;

const full = new Map(); // url -> Promise<string|null>（Blob URL）
const ready = new Map(); // url -> Blob URL（読み終えたもの）
const revFull = new Map(); // url -> Promise<string|null>（逆再生の Blob URL）
const revReady = new Map();
const MAX_CACHE = 4;

// ---------------- 途切れの切り分け用の実験スイッチ（音の診断から切り替え。保存してページを読み込み直す） ----------------
// noSession: iPhone に音声の種類（playback 等）を伝えない（読み上げが車に出ない時の切り分け用）
// sfxMode: 効果音の鳴らし方。'' = Web Audio（鳴らし終えたら一時停止） / 'close' = Web Audio を鳴らし終えるたびに閉じる / 'file' = 音声ファイル（Web Audio を使わない）
const EXP_KEY = 'introquiz.audioexp.v1';
export const EXP = (() => { try { return JSON.parse(localStorage.getItem(EXP_KEY)) || {}; } catch { return {}; } })();
export function setExp(k, v) { EXP[k] = v; try { localStorage.setItem(EXP_KEY, JSON.stringify(EXP)); } catch {} }

// ---------------- 音声セッション（iPhone） ----------------
export function setSessionType(type) {
  if (EXP.noSession) return;
  try {
    if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type;
  } catch {}
}
export const sessionType = () => navigator.audioSession?.type ?? null;
setSessionType('playback');

// ---------------- 丸ごと読み込み ----------------
function evict(map, readyMap, keep) {
  for (const k of map.keys()) {
    if (map.size <= MAX_CACHE) break;
    if (keep.includes(k)) continue;
    const b = readyMap.get(k);
    if (b) URL.revokeObjectURL(b);
    readyMap.delete(k);
    map.delete(k);
  }
}

/** 曲を丸ごとダウンロード（同じ URL は1回だけ）。成功すると Blob URL、失敗すると null */
export function fetchFull(url) {
  if (!url) return Promise.resolve(null);
  if (!full.has(url)) {
    const p = fetch(url, { mode: 'cors' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !b.size) return null;
        // 配信元は Content-Type: audio/x-m4p を返す。Safari が種類で弾かないよう audio/mp4 として扱う
        const u = URL.createObjectURL(new Blob([b], { type: 'audio/mp4' }));
        ready.set(url, u);
        return u;
      })
      .catch(() => null);
    full.set(url, p);
    evict(full, ready, [curUrl(), url]);
  }
  return full.get(url);
}
const curUrl = () => curKey?.split('#')[0];

/** 丸ごと読み込み済みか */
export const isFull = (url) => ready.has(url);

// ---------------- 逆再生 ----------------
/** 16bit PCM の WAV にする（reverse なら逆順） */
function toWav(buf, reverse) {
  const ch = Math.min(2, buf.numberOfChannels);
  const n = buf.length;
  const rate = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    const j = reverse ? n - 1 - i : i;
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][j]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

/** 逆再生版を作る（丸ごと読み込めた曲だけ）。Web Audio は再生に使わず、変換（デコード）だけに使う */
export function makeReversed(url) {
  if (!url) return Promise.resolve(null);
  if (!revFull.has(url)) {
    const p = (async () => {
      const src = await fetchFull(url);
      if (!src) return null;
      const bytes = await (await fetch(src)).arrayBuffer();
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OAC) return null;
      const oc = new OAC(2, 44100, 44100);
      const decoded = await new Promise((res, rej) => {
        const r = oc.decodeAudioData(bytes, res, rej);
        if (r && r.then) r.then(res, rej);
      });
      const u = URL.createObjectURL(toWav(decoded, true));
      revReady.set(url, u);
      return u;
    })().catch(() => null);
    revFull.set(url, p);
    evict(revFull, revReady, [curUrl(), url]);
  }
  return revFull.get(url);
}
export const hasReversed = (url) => revReady.has(url);

// ---------------- 再生 ----------------
/** ユーザー操作（タップ）の中で呼ぶ: 曲をセットし、無音で一瞬再生して再生許可を得る */
export async function prime(url, variant = 'normal') {
  setSessionType('playback');
  if (sfxOn && EXP.sfxMode === 'file') unlockSfx();
  else if (sfxOn) {
    try {
      ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
      idleSoon();
    } catch {}
  }
  load(url, variant);
  audio.muted = true;
  try { await audio.play(); } catch {}
  audio.pause();
  try { audio.currentTime = 0; } catch {}
  audio.muted = false;
}

/** 曲をセット。variant: 'normal' | 'reverse'。丸ごと読み込み済みならメモリから、まだなら URL から */
export function load(url, variant = 'normal') {
  const src = (variant === 'reverse' && revReady.get(url)) || ready.get(url) || url;
  const key = url + (src === revReady.get(url) ? '#rev' : '');
  if (curKey === key && audio.src === src) return;
  curKey = key;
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

/** 再生速度。1 以外は音程も変える（早回しは高い声、スローは低い声） */
export function setRate(r) {
  const keepPitch = r === 1;
  try { audio.preservesPitch = keepPitch; } catch {}
  try { audio.webkitPreservesPitch = keepPitch; } catch {}
  audio.defaultPlaybackRate = r; // load() で戻らないように
  audio.playbackRate = r;
}

export async function play(fromSec) {
  setSessionType('playback');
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

// ---------------- 音の診断 ----------------
// waiting: 再生中にデータ待ちで止まった回数（通信が原因ならここが増える）
const diag = { waiting: 0, stalled: 0 };
audio.addEventListener('waiting', () => { if (!audio.paused) diag.waiting++; });
audio.addEventListener('stalled', () => { diag.stalled++; });
export function takeDiag() {
  const d = {
    src: audio.src.startsWith('blob:') ? 'memory' : audio.src ? 'stream' : 'none',
    waiting: diag.waiting, stalled: diag.stalled,
    session: sessionType(), ctx: ctx ? ctx.state : 'none',
    exp: [EXP.sfxMode, EXP.noSession && 'noSession'].filter(Boolean).join(','),
  };
  diag.waiting = 0;
  diag.stalled = 0;
  return d;
}

// ---------------- 効果音 ----------------
/** 効果音（Web Audio）を使うか。オフなら AudioContext を作らない・閉じる */
export function setSfx(on) {
  sfxOn = on;
  if (!on && ctx) { try { ctx.close(); } catch {} ctx = null; }
}

// 鳴らし終えて少ししたら Web Audio を止める（音楽と並んで動き続けないように）
let idleTimer = 0;
function idleSoon() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    try {
      if (EXP.sfxMode === 'close') { ctx?.close(); ctx = null; } // 閉じて、音楽の出力に影響を残さない
      else if (ctx?.state === 'running') ctx.suspend();
    } catch {}
  }, 1500);
}

// ---- 効果音を音声ファイルで鳴らす（Web Audio を使わない） ----
// 正弦波の WAV を作って <audio> で鳴らす。タップの中で一度鳴らした <audio> を使い回す（後からでも鳴らせるように）
const sfxWav = new Map();
function toneUrl(freq, ms) {
  const k = `${freq}:${ms}`;
  if (!sfxWav.has(k)) {
    const rate = 44100, n = Math.floor((rate * ms) / 1000);
    const v = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(0.25 * Math.sin((2 * Math.PI * freq * i) / rate) * Math.exp((-5 * i) / n) * 0x7fff), true);
    sfxWav.set(k, URL.createObjectURL(new Blob([v], { type: 'audio/wav' })));
  }
  return sfxWav.get(k);
}
const sfxPool = [new Audio(), new Audio(), new Audio()];
let sfxNext = 0;
function unlockSfx() {
  for (const a of sfxPool) { a.src = toneUrl(880, 30); a.muted = true; a.play().then(() => { a.pause(); a.muted = false; }, () => { a.muted = false; }); }
}
function beepFile(freq, ms) {
  const a = sfxPool[sfxNext++ % sfxPool.length];
  a.src = toneUrl(freq, ms);
  a.play().catch(() => {});
}

/** ピッ音（カウントダウン用） */
export function beep(freq = 880, ms = 120) {
  if (!sfxOn) return;
  if (EXP.sfxMode === 'file') return beepFile(freq, ms);
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    const go = () => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.25, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + ms / 1000);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + ms / 1000);
      idleSoon();
    };
    if (ctx.state === 'suspended') ctx.resume().then(go, () => {});
    else go();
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
