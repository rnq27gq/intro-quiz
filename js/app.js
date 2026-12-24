// 画面遷移とゲーム進行（親スマホ1台完結）
import * as A from './audio.js?v=20261224c';
import * as G from './game.js?v=20261224c';
import { judge, judgeSpoken, normalize } from './match.js?v=20261224c';
import * as S from './store.js?v=20261224c';
import * as V from './voice.js?v=20261224c';

const $app = document.getElementById('app');
let db = null;
let st = null; // 永続化する状態
let resumeData = null; // 中断データ
const ui = { menu: false, count: null, sel: new Set(), inputDeadline: 0, toastTimer: 0, voice: 'idle', fastAt: 0, pickQ: '', yLo: 1965, yHi: 2026, kLo: 2009, kHi: 2026 };
let ticker = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const save = () => S.saveState(st);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const curSong = () => G.byId(db, st.questions[st.q].songId);
const curQ = () => st.questions[st.q];
const pname = (id) => st.config.players.find((p) => p.id === id)?.name ?? '?';
const isBuzz = () => st.config.answerMode === 'buzz';
// 車内モード（古い保存データには項目が無いので既定は「あり」）
const useHints = () => st.config.hints !== false;
const useSpeak = () => st.config.speak !== false && V.canSpeak();
const useVoice = () => st.config.voice !== false && V.canListen();
const say = (text) => (useSpeak() ? V.speak(text) : Promise.resolve());
// 読み上げ用: 読み（カタカナ）があればそちらを使う（漢字や英字の誤読を避ける）
const sayTitle = (s) => s.titleYomi || s.title;
const sayArtist = (s) => s.artistYomi || s.artist;
const MODES = { artist: '得意アーティスト', hits: '2026年間トップ100', mix: 'ミックス', kohaku: '紅白歌合戦' };

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  clearTimeout(ui.toastTimer);
  ui.toastTimer = setTimeout(() => t.remove(), 2200);
}

// ---------------- 初期化 ----------------
function defaultConfig() {
  const names = S.loadNames();
  const n = names.length >= 2 ? names.length : 5;
  return {
    players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: names[i] || '' })),
    mode: 'artist', answerMode: 'buzz', count: 30, yearMin: 0, yearMax: 0, wrongPenalty: false, togetherSec: 10, speak: true, voice: true, maxPerArtist: 2, hints: true, sfx: true, fx: 'some', kohakuMin: 0, kohakuMax: 0,
  };
}
function freshState(config) {
  return { screen: 'setup', config: config || defaultConfig(), picks: {}, pick: null, questions: [], q: 0, qs: null, events: [], seed: Date.now() };
}

async function init() {
  try {
    db = await fetch('data/songs.json', { cache: 'no-cache' }).then((r) => r.json());
  } catch {
    $app.innerHTML = '<p class="loading">曲データを読み込めませんでした。電波の良い所で再読み込みしてください。</p>';
    return;
  }
  // スライダーの端（データから）
  ui.yHi = Math.max(...db.songs.map((s) => s.year));
  const ky = db.songs.flatMap((s) => s.kohaku || []);
  if (ky.length) { ui.kLo = Math.min(...ky); ui.kHi = Math.max(...ky); }
  const saved = S.loadState();
  if (saved && ['pick', 'play'].includes(saved.screen)) resumeData = saved;
  st = freshState(saved?.config);
  A.onEnded(onAudioEnded);
  setupMediaSession();
  A.setSfx(st.config.sfx !== false);
  A.onError(() => { if (st.screen === 'play') { st.qs.error = true; render(); toast('再生できませんでした（メニュー→この曲をスキップ）'); } });
  render();
}

// ---------------- 描画 ----------------
function render() {
  const fn = { setup: vSetup, pick: vPick, play: vPlay, result: vResult }[st.screen];
  $app.innerHTML = fn() + (ui.menu ? vMenu() : '');
  rangeLive();
  const f = $app.querySelector('[autofocus]');
  if (f) setTimeout(() => f.focus(), 30);
  syncTicker();
}

function vScores(lockedSet = new Set()) {
  const t = G.totals(st.config.players, st.events);
  return `<div class="scores">${st.config.players.map((p) => `<div class="s ${lockedSet.has(p.id) ? 'locked' : ''}">${esc(p.name)}<b>${t[p.id]}</b></div>`).join('')}</div>`;
}

const yearLabel = (c) => (!c.yearMin && !c.yearMax ? '全年代' : `${c.yearMin ? c.yearMin + '年' : ''}〜${c.yearMax ? c.yearMax + '年' : '今'}`);
function segBtns(act, cur, opts) {
  return `<div class="seg">${opts.map(([v, label]) => `<button data-act="${act}" data-v="${v}" class="${String(cur) === String(v) ? 'sel' : ''}">${label}</button>`).join('')}</div>`;
}

function vSetup() {
  const c = st.config;
  const nHit = db.songs.filter((s) => s.hit2026).length;
  return `<div class="screen">
    <div class="top"><h1>🎵 ドライブ曲当てクイズ</h1></div>
    <div class="sub">収録 <b style="color:var(--text);font-size:18px">${db.songs.length}</b> 曲（アーティスト ${db.artists.length} 組・2026年間トップ ${nHit} 曲）</div>
    ${resumeData ? `<button class="mid big" data-act="resume">▶ 中断したゲームを再開（${resumeData.screen === 'play' ? `${resumeData.q + 1}/${resumeData.questions.length}問目` : 'アーティスト選択中'}）</button>` : ''}
    <div class="card"><h2>プレイヤー（${c.players.length}人）</h2>
      <div class="grid2">${c.players.map((p, i) => `<input type="text" data-name="${i}" value="${esc(p.name)}" placeholder="プレイヤー${i + 1}" maxlength="8">`).join('')}</div>
      <div class="row" style="margin-top:8px"><button class="small" data-act="delPlayer" ${c.players.length <= 2 ? 'disabled' : ''}>− 減らす</button><button class="small" data-act="addPlayer" ${c.players.length >= 8 ? 'disabled' : ''}>＋ 増やす</button></div>
    </div>
    <div class="card"><h2>出題モード</h2>${segBtns('setMode', c.mode, Object.entries(MODES))}
      <p class="sub" style="margin:6px 0 0">${c.mode === 'artist' ? '各自が得意アーティストを選び、その曲が多めに出ます' : c.mode === 'hits' ? `Apple Music「2026年トップソング100：日本」から（${nHit}曲）` : c.mode === 'kohaku' ? 'NHK紅白歌合戦で歌われた曲から出題（Apple Music の各回のプレイリスト）' : `${yearLabel(c)}から年代バランスよく出題`}</p></div>
    <div class="card"><h2>回答方式</h2>${segBtns('setAns', c.answerMode, [['buzz', '早押し＋入力判定'], ['together', '一斉回答']])}
      <p class="sub" style="margin:6px 0 0">${c.answerMode === 'buzz' ? '「はい！」→ストップ→答えを入力して自動判定。外れたら続きから' : `${c.togetherSec}秒流して「せーの」で全員回答。司会が正解者を選ぶ`}</p></div>
    <div class="card"><h2>問題数</h2>${segBtns('setCount', c.count, [[10, '10問'], [20, '20問'], [30, '30問']])}</div>
    ${c.mode !== 'hits' ? vRange() : ''}
    <div class="card"><h2>変な音問題（早回し・スロー・逆再生）</h2>${segBtns('setFx', st.config.fx ?? 'some', [['off', 'なし'], ['some', 'ときどき'], ['always', '毎回']])}
      <p class="sub" style="margin:6px 0 0">${(st.config.fx ?? 'some') === 'off' ? 'いつも普通の音で出題' : `${(st.config.fx ?? 'some') === 'some' ? '4問に1問くらい' : '毎回'}、変な音で出題。正解すると +${G.FX_BONUS}点`}</p></div>
    ${vArtistLimit()}
    <div class="card"><h2>ヒント・効果音</h2>
      <div class="sub" style="margin:0 0 4px">ヒント（8秒: 年代・ジャンル / 15秒: アーティスト頭文字 / 22秒: 4択）</div>
      ${segBtns('setHints', c.hints !== false ? 1 : 0, [[1, 'あり'], [0, 'なし（点数は時間で下がる）']])}
      <div class="sub" style="margin:8px 0 4px">効果音（カウントダウン・正解・マイクがオンになった合図）</div>
      ${segBtns('setSfx', c.sfx !== false ? 1 : 0, [[1, 'あり'], [0, 'なし']])}
      <p class="sub" style="margin:6px 0 0">車で音が途切れる時は「効果音なし」も試してください</p></div>
    <div class="card"><h2>車内モード（画面を見ずに遊ぶ）</h2>
      <div class="sub" style="margin:0 0 4px">ヒント・判定・正解を読み上げる（ヒントの間は曲が一時停止）</div>
      ${V.canSpeak() ? segBtns('setSpeak', c.speak !== false ? 1 : 0, [[1, 'あり'], [0, 'なし']]) : '<p class="sub">この端末は読み上げに対応していません</p>'}
      <div class="sub" style="margin:8px 0 4px">声で回答（回答者を選ぶとマイクが自動でオン）</div>
      ${V.canListen() ? segBtns('setVoice', c.voice !== false ? 1 : 0, [[1, 'あり'], [0, 'なし（キーボード）']]) : '<p class="sub">このブラウザは音声認識に対応していません（キーボードのマイクボタンで音声入力できます）</p>'}
      <p class="sub" style="margin:6px 0 0">車のハンドルやイヤホンの ⏯ ボタンでもストップ／再開、⏭ で正解発表・次の問題へ</p></div>
    <div class="card"><h2>お手つき減点（−1点）</h2>${segBtns('setPenalty', c.wrongPenalty ? 1 : 0, [[0, 'なし'], [1, 'あり']])}</div>
    <button class="primary big" data-act="start">ゲーム開始</button>
    <p class="sub center">点数: 〜8秒 3点 / 〜15秒 2点 / それ以降 1点<br>他人の得意曲を当てたら＋1（横取り）・ラスト${G.DOUBLE_LAST}問は2倍</p>
    ${vRecords()}
  </div>`;
}

const maxPer = () => st.config.maxPerArtist ?? 2;
const qOpt = () => { const c = st.config; return { mode: c.mode, yearMin: c.yearMin, yearMax: c.yearMax, kohakuMin: c.kohakuMin || 0, kohakuMax: c.kohakuMax || 0, maxPerArtist: maxPer(), excludeArtists: S.loadExArtists(), exclude: S.loadExclude() }; };

// ---------------- 範囲スライダー（年代 / 紅白の開催年） ----------------
function rangeCfg() {
  const c = st.config;
  if (c.mode === 'kohaku') return { kind: 'kohaku', title: '紅白の開催年', lo: ui.kLo, hi: ui.kHi, a: c.kohakuMin || ui.kLo, b: c.kohakuMax || ui.kHi };
  return { kind: 'year', title: '年代（世代に合わせて）', lo: ui.yLo, hi: ui.yHi, a: c.yearMin || ui.yLo, b: c.yearMax || ui.yHi };
}
/** スライダーの値 → 設定値（端は「指定なし」= 0） */
const rangeVals = (r, a, b) => [a <= r.lo ? 0 : a, b >= r.hi ? 0 : b];
function rangeText(r, a, b) {
  if (r.kind === 'kohaku') {
    const k = (y) => `${y}年（第${G.kohakuEdition(y)}回）`;
    return a === b ? k(a) : `${k(a)} 〜 ${k(b)}`;
  }
  if (a <= r.lo && b >= r.hi) return '全年代';
  return `${a <= r.lo ? '' : a + '年'} 〜 ${b >= r.hi ? '今' : b + '年'}`;
}
function rangeCount(r, a, b) {
  const [x, y] = rangeVals(r, a, b);
  const o = { ...qOpt(), excludeArtists: new Set() };
  if (r.kind === 'kohaku') { o.kohakuMin = x; o.kohakuMax = y; } else { o.yearMin = x; o.yearMax = y; }
  return G.candidates(db, o).length;
}
function vRange() {
  const r = rangeCfg();
  const presets = r.kind === 'kohaku'
    ? [[r.hi, r.hi, `今年（第${G.kohakuEdition(r.hi)}回）`], [r.hi - 4, r.hi, '直近5回'], [r.lo, r.hi, '全部']]
    : [[r.lo, r.hi, '全年代'], [r.lo, 1989, '〜1989'], [1990, 2009, '1990〜2009'], [2010, r.hi, '2010〜']];
  return `<div class="card"><h2>${r.title}</h2>
    <div class="rangebox">
      <div class="rtrack"><i id="rFill"></i></div>
      <input type="range" id="rMin" min="${r.lo}" max="${r.hi}" step="1" value="${r.a}" aria-label="下限">
      <input type="range" id="rMax" min="${r.lo}" max="${r.hi}" step="1" value="${r.b}" aria-label="上限">
    </div>
    <div class="rlabel"><b id="rText">${rangeText(r, r.a, r.b)}</b><span id="rCount">${rangeCount(r, r.a, r.b)}曲が対象</span></div>
    <div class="seg" style="margin-top:8px">${presets.map(([a, b, l]) => `<button class="small ${r.a === Math.max(a, r.lo) && r.b === Math.min(b, r.hi) ? 'sel' : ''}" data-act="rangePreset" data-a="${Math.max(a, r.lo)}" data-b="${Math.min(b, r.hi)}">${l}</button>`).join('')}</div>
  </div>`;
}
/** つまみを動かしている間は表示だけ更新（離したら設定に保存して描き直す） */
function rangeLive(e) {
  const mn = document.getElementById('rMin'), mx = document.getElementById('rMax');
  if (!mn || !mx) return null;
  const r = rangeCfg();
  let a = +mn.value, b = +mx.value;
  if (a > b) { if (e?.target === mn) mn.value = a = b; else mx.value = b = a; }
  const pct = (v) => ((v - r.lo) / (r.hi - r.lo)) * 100;
  const fill = document.getElementById('rFill');
  if (fill) { fill.style.left = pct(a) + '%'; fill.style.right = 100 - pct(b) + '%'; }
  mn.style.zIndex = a >= r.hi - (r.hi - r.lo) * 0.1 ? 3 : 2; // 右端に重なった時も左のつまみをつかめるように
  const t = document.getElementById('rText'); if (t) t.textContent = rangeText(r, a, b);
  const n = document.getElementById('rCount'); if (n) n.textContent = `${rangeCount(r, a, b)}曲が対象`;
  return [r, a, b];
}
function rangeCommit(r, a, b) {
  syncNames();
  const [x, y] = rangeVals(r, a, b);
  if (r.kind === 'kohaku') { st.config.kohakuMin = x; st.config.kohakuMax = y; } else { st.config.yearMin = x; st.config.yearMax = y; }
  render();
}

/** 同じアーティストの上限・除外アーティスト */
function vArtistLimit() {
  const c = st.config;
  const exA = S.loadExArtists();
  // 今のモードで曲数が多いアーティスト（除外中のものも含めて表示）
  const cnt = {};
  G.candidates(db, { ...qOpt(), excludeArtists: new Set() }).forEach((s) => { cnt[s.artist] = (cnt[s.artist] || 0) + 1; });
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n]) => n);
  const names = [...new Set([...top, ...exA])];
  return `<div class="card"><h2>アーティストの偏り対策</h2>
    <div class="sub" style="margin:0 0 4px">同じアーティストの曲は1ゲームで</div>
    ${segBtns('setMaxPer', maxPer(), [[1, '1曲まで'], [2, '2曲まで'], [3, '3曲まで'], [0, '制限なし']])}
    <div class="sub" style="margin:10px 0 4px">出さないアーティスト（タップで切り替え・ゲーム中も正解発表画面から追加できます）</div>
    <div class="chips">${names.map((n) => `<button class="chip ${exA.has(n) ? 'ex' : ''}" data-act="toggleExArtist" data-v="${esc(n)}">${exA.has(n) ? '🚫 ' : ''}${esc(n)}${cnt[n] ? `<small>${cnt[n]}</small>` : ''}</button>`).join('')}</div>
    <p class="sub" style="margin:6px 0 0">${exA.size ? `${exA.size}組を除外中` : '数字はこのモードでの曲数'}</p></div>`;
}

/** 出題の記録（次のゲームで除外）とリセット・アプリ更新 */
function vRecords() {
  const ids = new Set(db.songs.map((s) => s.id));
  const n = (kind) => [...S.loadRecord(kind)].filter((id) => ids.has(id)).length;
  const ex = [...S.loadExclude()].filter((id) => ids.has(id)).length;
  return `<div class="card"><h2>出題の記録</h2>
    <p class="sub" style="margin:0 0 8px">出題済み ${n('played')}曲・誰も当てられなかった ${n('unknown')}曲・スキップ ${n('skipped')}曲<br>
    → 計 <b style="color:var(--text)">${ex}</b> 曲は次のゲームから出ません（足りない時だけ出ます）</p>
    <div class="row"><button class="small" data-act="resetPlayed" ${ex ? '' : 'disabled'}>出題済みをリセット</button><button class="small ng" data-act="resetAll" ${ex ? '' : 'disabled'}>すべての記録をリセット</button></div>
    <button class="small" data-act="updateApp" style="margin-top:8px;width:100%">🔄 アプリを最新版に更新（キャッシュを無視して再読み込み）</button>
  </div>`;
}

function vPick() {
  const pk = st.pick;
  const p = st.config.players[pk.idx];
  return `<div class="screen">
    <div class="top"><span class="sub">${pk.idx + 1} / ${st.config.players.length}人目</span><button class="small ghost" data-act="toSetup">戻る</button></div>
    <div class="center"><div style="font-size:28px;font-weight:900">${esc(p.name)} さんの番</div><div class="sub">得意なアーティストを1〜3組えらんでね</div></div>
    <div id="pickChosen">${pickChosenHtml()}</div>
    <input type="search" id="pickQ" placeholder="🔍 アーティストを検索（ひらがなOK）" value="${esc(ui.pickQ)}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
    <div class="alist" id="pickList">${pickListHtml()}</div>
    <button class="primary big" id="pickDoneBtn" data-act="pickDone" ${pk.chosen.length ? '' : 'disabled'}>決定（${pk.chosen.length}組）</button>
  </div>`;
}
function pickChosenHtml() {
  const ch = st.pick.chosen;
  return `<div class="chips">${ch.length ? ch.map((n) => `<button class="chip sel" data-act="pickArtist" data-v="${esc(n)}">✓ ${esc(n)} ✕</button>`).join('') : '<span class="sub">まだ選んでいません</span>'}</div>`;
}
/** 全アーティスト（年代の範囲に曲がある・除外以外）を曲の多い順に。検索語があれば名前・読みで絞り込み */
function pickListHtml() {
  const c = st.config;
  const all = G.artistList(db, { yearMin: c.yearMin, yearMax: c.yearMax, excludeArtists: S.loadExArtists() });
  const q = normalize(ui.pickQ);
  const list = q ? all.filter((a) => normalize(a.name).includes(q) || normalize(a.yomi).includes(q)) : all;
  const ch = st.pick.chosen;
  if (!list.length) return '<p class="sub center">見つかりません</p>';
  return list.map((a) => `<button class="aitem ${ch.includes(a.name) ? 'sel' : ''}" data-act="pickArtist" data-v="${esc(a.name)}"><span>${esc(a.name)}</span><small>${a.n}曲</small></button>`).join('')
    + `<p class="sub center">${list.length}組${q ? '' : '（曲の多い順）'}</p>`;
}
/** 選択・検索のたびに一覧と決定ボタンだけ描き直す（検索欄のキーボードを閉じない） */
function updatePick() {
  const pk = st.pick;
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  set('pickChosen', pickChosenHtml());
  const scroll = document.getElementById('pickList')?.scrollTop;
  set('pickList', pickListHtml());
  const l = document.getElementById('pickList'); if (l && scroll != null) l.scrollTop = scroll;
  const b = document.getElementById('pickDoneBtn');
  if (b) { b.disabled = !pk.chosen.length; b.textContent = `決定（${pk.chosen.length}組）`; }
}

function hintsHtml(level) {
  const s = curSong();
  const items = useHints() ? G.hintTexts(s, level, st.qs.choices) : [];
  if (useHints() && level >= 2 && s.artistYomi && [...s.artistYomi][0] !== [...s.artist][0]) items[1] = items[1].replace(/」/, `」（${[...s.artistYomi][0]}）`);
  if (st.qs.artistFound) items.unshift(`アーティスト判明: ${s.artist}`);
  return items.map((h) => `<div class="hint">${esc(h)}</div>`).join('');
}

function header() {
  const dbl = G.isDouble(st.q, st.questions.length);
  return `<div class="top"><span class="qno">第${st.q + 1}問 <span class="sub">/ ${st.questions.length}</span></span>${dbl ? '<span class="badge gold">得点2倍</span>' : ''}<button class="small ghost" data-act="menu">≡ メニュー</button></div>`;
}

function vPlay() {
  const qs = st.qs;
  const locked = new Set(qs.locked);
  const s = curSong();
  const ph = qs.phase;
  const errBtn = qs.error ? '<button class="ng" data-act="skip">⚠ 再生できない → この曲をスキップ</button>' : '';

  if (ph === 'ready') {
    return `<div class="screen">${header()}${vScores()}
      <div class="grow"></div>
      <div class="center sub">${MODES[st.config.mode]} / ${isBuzz() ? '早押し' : '一斉回答'}</div>
      <div class="center sub" id="loadst">${loadText()}</div>
      ${qs.fx ? `<div class="fxbadge">🎛 変な音問題：${G.FX[qs.fx].label}（正解 +${G.FX_BONUS}点）</div>` : ''}
      ${errBtn}
      <button class="primary huge" data-act="startQ">スタート</button></div>`;
  }
  if (ph === 'countdown') {
    return `<div class="screen">${header()}${qs.fx ? `<div class="fxbadge">🎛 ${G.FX[qs.fx].label}</div>` : ''}<div class="count" id="count">${ui.count ?? ''}</div></div>`;
  }
  if (ph === 'playing') {
    const limit = isBuzz() ? G.PREVIEW_SEC : Math.min(qs.round * st.config.togetherSec, G.PREVIEW_SEC);
    const level = isBuzz() ? G.hintLevel(A.currentTime()) : Math.min(qs.round - 1, 3);
    return `<div class="screen">${header()}${vScores(locked)}
      ${isBuzz()
        ? `${errBtn}<div class="stopzone" data-act="stop" data-fast>
             <div class="timer" id="timer">0.0</div>
             <div class="bar"><i id="bar"></i></div>
             <div class="pts" id="pts">${ptsText(level)}</div>
             <div class="hints" id="hints">${hintsHtml(level)}</div>
             <div class="stopbtn">ストップ<small>画面のどこをタッチしてもOK</small></div>
           </div>
           <div class="row"><button class="small" data-act="giveup">ギブアップ（正解発表）</button></div>`
        : `<div class="timer" id="timer">0.0</div>
           <div class="bar"><i id="bar"></i></div>
           <div class="pts" id="pts">${ptsText(level)}</div>
           <div class="hints" id="hints">${hintsHtml(level)}</div>
           <div class="grow"></div>${errBtn}
           <div class="center sub">${limit}秒で自動停止 → せーの！</div>
           <div class="row"><button class="small" data-act="tStopNow">今すぐ止めてせーの</button></div>`}
    </div>`;
  }
  if (ph === 'who') {
    const level = G.hintLevel(qs.pos);
    return `<div class="screen">${header()}${vScores(locked)}
      <div class="center">${qs.ended ? '<b style="color:var(--mid)">⏱ 曲が終わりました</b>' : `<span class="sub">${qs.pos.toFixed(1)}秒で停止</span>`}　<span class="pts">${ptsText(level)}</span></div>
      <div class="hints">${hintsHtml(level)}</div>
      <h2 class="center" style="font-size:22px;color:var(--text);margin-top:8px">誰が答える？</h2>
      <div class="grid2">${st.config.players.map((p) => `<button class="big" data-act="who" data-v="${p.id}" ${locked.has(p.id) ? 'disabled' : ''}>${esc(p.name)}</button>`).join('')}</div>
      <div class="grow"></div>
      <div class="row">${qs.ended ? '' : '<button data-act="resume">▶ 再開</button>'}<button data-act="giveup">正解発表</button></div>
    </div>`;
  }
  if (ph === 'input') {
    return `<div class="screen">${header()}
      <div class="center"><div style="font-size:26px;font-weight:900">${esc(pname(qs.judging))} さんの回答</div><div class="sub">残り <b id="itimer" style="color:var(--mid);font-size:20px">20</b> 秒（ひらがなでOK・多少の誤字OK）</div></div>
      ${useVoice() ? vMic() : ''}
      <label class="field">曲名<input type="text" id="inTitle" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="next" ${useVoice() ? '' : 'autofocus'}></label>
      <label class="field">アーティスト（分かれば・アーティストだけ正解は1点）<input type="text" id="inArtist" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"></label>
      <button class="primary big" data-act="submit">回答する</button>
      <button class="small" data-act="cancelInput">キャンセル（回答者を選び直す）</button>
    </div>`;
  }
  if (ph === 'judged') {
    const a = qs.answers[qs.answers.length - 1];
    const allLocked = st.config.players.every((p) => locked.has(p.id));
    const cls = { correct: 'ok', artist: 'mid', wrong: 'ng' }[a.result];
    const mark = { correct: '◯', artist: '△', wrong: '✕' }[a.result];
    const label = { correct: '正解！', artist: 'アーティストだけ正解', wrong: '不正解…' }[a.result];
    return `<div class="screen">${header()}${vScores(locked)}
      <div class="verdict ${cls}">${mark}</div>
      <div class="center" style="font-size:24px;font-weight:800">${esc(pname(a.pid))} さん ${label}</div>
      <div class="center">${a.delta > 0 ? `<span class="pts"><b>+${a.delta}</b> 点</span>` : a.delta < 0 ? `<span class="pts"><b style="color:var(--ng)">${a.delta}</b> 点</span>` : ''}</div>
      <div class="card log">入力：曲名「${esc(a.title) || '—'}」／アーティスト「${esc(a.artist) || '—'}」</div>
      <div class="grow"></div>
      ${a.result === 'correct'
        ? `<button class="ok big" data-act="reveal">正解発表へ</button>
           <button class="small" data-act="override" data-v="wrong">やっぱり不正解にする</button>`
        : `${!allLocked && !qs.ended ? '<button class="primary big" data-act="resume">▶ 続きから再生</button>' : ''}
           ${!allLocked && qs.ended ? '<button class="primary big" data-act="backWho">ほかの人が答える</button>' : ''}
           <button class="${allLocked ? 'primary big' : ''}" data-act="giveup">${allLocked ? '全員お手つき → 正解発表' : '正解発表（ギブアップ）'}</button>
           <div class="row"><button class="small" data-act="override" data-v="correct">やっぱり正解にする</button>${a.result === 'wrong' ? '<button class="small" data-act="override" data-v="artist">アーティストは正解</button>' : ''}</div>`}
    </div>`;
  }
  if (ph === 'seno') {
    return `<div class="screen">${header()}<div class="count" id="count" style="font-size:22vw">${esc(ui.count ?? '')}</div></div>`;
  }
  if (ph === 'tjudge') {
    const level = Math.min(qs.round - 1, 3);
    const pts = (pid) => G.calcPoints({ kind: 'correct', level, qIndex: st.q, count: st.questions.length, owner: curQ().owner, playerId: pid, fx: qs.fx });
    return `<div class="screen">${header()}${vScores()}
      <div class="peek" data-peek>長押しで答えを確認（司会だけ見てね）</div>
      <h2 class="center" style="font-size:20px;color:var(--text)">正解した人をタップ（複数OK）</h2>
      <div class="grid2">${st.config.players.map((p) => `<button class="big ${ui.sel.has(p.id) ? 'sel' : ''}" data-act="tSel" data-v="${p.id}">${esc(p.name)}${ui.sel.has(p.id) ? ` +${pts(p.id)}` : ''}</button>`).join('')}</div>
      <div class="hints">${hintsHtml(level)}</div>
      <div class="grow"></div>
      <button class="ok big" data-act="tConfirm" ${ui.sel.size ? '' : 'disabled'}>確定して正解発表</button>
      <div class="row">${qs.ended || qs.round * st.config.togetherSec >= G.PREVIEW_SEC ? '' : `<button data-act="tMore">もう${st.config.togetherSec}秒（点数ダウン）</button>`}<button data-act="giveup">誰も正解せず → 発表</button></div>
    </div>`;
  }
  if (ph === 'reveal') {
    const q = curQ();
    const winners = qs.winners || [];
    const last = st.q + 1 >= st.questions.length;
    return `<div class="screen">${header()}${vScores()}
      <div class="card reveal">
        ${s.artwork ? `<img src="${esc(s.artwork)}" alt="">` : ''}
        <div class="t">${esc(s.title)}</div><div class="a">${esc(s.artist)}（${s.yearApprox ? Math.floor(s.year / 10) * 10 + '年代' : s.year}）</div>
        ${q.owner ? `<p class="center" style="margin:8px 0 0">★ ${esc(pname(q.owner))} さんの得意アーティスト</p>` : ''}
        ${s.kohaku?.length ? `<p class="center sub" style="margin:6px 0 0">🎤 紅白で歌唱：${s.kohaku.map((y) => `${y}年（第${G.kohakuEdition(y)}回）`).join('・')}</p>` : ''}
      </div>
      <div class="center" style="font-size:20px;font-weight:800">${winners.length ? winners.map((w) => `🎉 ${esc(pname(w.pid))} +${w.delta}点${w.steal ? '（横取り）' : ''}`).join('<br>') : '正解者なし'}</div>
      ${qs.answers.some((a) => !a.oral) ? `<div class="card log">${qs.answers.filter((a) => !a.oral).map((a) => `${esc(pname(a.pid))}: ${{ correct: '◯', artist: '△', wrong: '✕' }[a.result]} 「${esc(a.title || '—')}」${a.artist ? `／${esc(a.artist)}` : ''}`).join('<br>')}</div>` : ''}
      <div class="grow"></div>
      ${last ? '' : `<button class="small" data-act="banArtist">🚫 ${esc(s.artist)} を今後出さない</button>`}
      <button class="primary big" data-act="next">${last ? '結果発表 🏆' : '次の問題へ'}</button>
    </div>`;
  }
  return '';
}

function vMic() {
  if (ui.voice === 'starting') {
    return `<button class="mic wait" id="mic" data-act="voiceDone" data-fast>🎤 マイク準備中…<small id="vtext">「ピロン」と鳴ったら話してね</small></button>`;
  }
  if (ui.voice === 'listening') {
    return `<button class="mic on" id="mic" data-act="voiceDone" data-fast>🎤 聞いています…<small id="vtext">「曲名」か「アーティストの曲名」を言ってね（話し終わったらタッチ）</small></button>`;
  }
  return `<button class="mic" id="mic" data-act="voiceStart">🎤 タッチして声で答える${ui.voice === 'retry' ? '<small>聞き取れませんでした。もう一度どうぞ</small>' : '<small>キーボードでも入力できます</small>'}</button>`;
}

function loadText() {
  return { loading: '⏳ 曲を読み込み中…（読み込み後は途切れにくくなります）', full: '✓ 曲を読み込みました', stream: '📶 ストリーミング再生（電波が弱いと途切れることがあります）' }[ui.load] || '';
}

function ptsText(level) {
  const p = (G.LEVEL_POINTS[level] + (st.qs?.fx ? G.FX_BONUS : 0)) * (G.isDouble(st.q, st.questions.length) ? 2 : 1);
  return `いま当てたら <b>${p}</b> 点${st.qs?.fx ? `<span class="sub">（${G.FX[st.qs.fx].label}）</span>` : ''}`;
}

function vResult() {
  const r = G.ranking(st.config.players, st.events);
  let rank = 0, prev = null;
  const rows = r.map((p, i) => {
    if (p.score !== prev) rank = i + 1;
    prev = p.score;
    return `<div class="rank ${rank === 1 ? 'first' : ''}"><span class="n">${rank === 1 ? '👑' : rank}</span><span class="nm">${esc(p.name)}</span><span class="sc">${p.score}</span></div>`;
  }).join('');
  // 一言コメント
  const comments = [];
  const corrects = {};
  const steals = {};
  for (const e of st.events) {
    if (e.reason === 'correct') corrects[e.playerId] = (corrects[e.playerId] || 0) + 1;
    if (e.steal) steals[e.playerId] = (steals[e.playerId] || 0) + 1;
  }
  const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0];
  const tc = top(corrects), ts = top(steals);
  if (tc) comments.push(`最多正解: ${esc(pname(tc[0]))}（${tc[1]}問）`);
  if (ts) comments.push(`横取り王: ${esc(pname(ts[0]))}（${ts[1]}回）`);
  const none = st.questions.filter((_, i) => !st.events.some((e) => e.q === i && e.reason === 'correct')).length;
  comments.push(`誰も当てられなかった曲: ${none}問`);
  comments.push('今回出た曲は次のゲームでは出ません（ホームの「出題の記録」でリセット可）');
  return `<div class="screen">
    <div class="top"><h1>🏆 結果発表</h1></div>
    ${rows}
    <div class="card log">${comments.join('<br>')}</div>
    <div class="grow"></div>
    <button class="primary big" data-act="again">同じメンバーでもう一度</button>
  </div>`;
}

// ---------------- 音の診断（音が途切れる原因の切り分け用） ----------------
const DIAG_KEY = 'introquiz.diag.v1';
const loadDiag = () => { try { return JSON.parse(localStorage.getItem(DIAG_KEY)) || []; } catch { return []; } };
function logDiag(qs) {
  const d = A.takeDiag();
  const list = loadDiag();
  list.push({ at: Date.now(), q: st.q + 1, fx: qs.fx || '', mic: !!qs.micUsed, sfx: st.config.sfx !== false, speak: st.config.speak !== false, ...d });
  localStorage.setItem(DIAG_KEY, JSON.stringify(list.slice(-40)));
}
function vDiag() {
  const list = loadDiag().slice(-12).reverse();
  const row = (d) => `<tr><td>${new Date(d.at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}</td><td>${d.q}</td><td>${d.src === 'memory' ? '✓メモリ' : d.src === 'stream' ? '📶通信' : '-'}</td><td class="${d.waiting ? 'bad' : ''}">${d.waiting}</td><td>${d.mic ? '🎤' : ''}</td><td>${d.sfx ? 'あり' : 'なし'}</td><td>${esc(d.session ?? '非対応')}</td></tr>`;
  return `<details class="diag"><summary>🔧 音の診断（途切れる時に見てください）</summary>
    <p class="sub">曲を「✓メモリ」で再生していて「待ち」が 0 なのに途切れる時は、通信ではなく出力（Bluetooth・効果音・マイク）が原因です。途切れた問題の時刻を覚えて、この画面のスクリーンショットを送ってください。</p>
    ${list.length ? `<table><tr><th>時刻</th><th>問</th><th>再生元</th><th>待ち</th><th>マイク</th><th>効果音</th><th>音声モード</th></tr>${list.map(row).join('')}</table>` : '<p class="sub">まだ記録がありません（正解発表のたびに記録します）</p>'}
  </details>`;
}

function vMenu() {
  const t = G.totals(st.config.players, st.events);
  const inPlay = st.screen === 'play';
  return `<div class="overlay" data-act="closeMenu"><div class="sheet" data-stop>
    <h2>メニュー</h2>
    ${inPlay ? `<h2>スコア修正</h2>${st.config.players.map((p) => `<div class="adj"><span>${esc(p.name)}</span><button class="small" data-act="adj" data-v="${p.id}" data-d="-1">−1</button><b>${t[p.id]}</b><button class="small" data-act="adj" data-v="${p.id}" data-d="1">＋1</button></div>`).join('')}
      <button data-act="skip">この曲をスキップ（再生できない時）</button>
      <button data-act="banSkip">🚫 この曲のアーティストを今後出さない（この曲もスキップ）</button>` : ''}
    <button data-act="resetAll">出題の記録をすべてリセット</button>
    ${vDiag()}
    ${inPlay ? '<button class="ng" data-act="quit">ゲームをやめてトップへ</button>' : ''}
    <button class="primary" data-act="closeMenu">閉じる</button>
  </div></div>`;
}

// ---------------- タイマー ----------------
function syncTicker() {
  const need = st.screen === 'play' && ['playing', 'input'].includes(st.qs?.phase);
  if (need && !ticker) ticker = setInterval(tick, 150);
  if (!need && ticker) { clearInterval(ticker); ticker = null; }
  if (need) tick();
}

function tick() {
  const qs = st.qs;
  if (qs.phase === 'playing') {
    const t = A.currentTime();
    const el = document.getElementById('timer');
    if (el) el.textContent = t.toFixed(1);
    const limit = isBuzz() ? G.PREVIEW_SEC : Math.min(qs.round * st.config.togetherSec, G.PREVIEW_SEC);
    const bar = document.getElementById('bar');
    if (bar) bar.style.width = Math.min(100, (t / G.PREVIEW_SEC) * 100) + '%';
    if (isBuzz()) {
      const lv = G.hintLevel(t);
      if (lv !== qs.level) {
        qs.level = lv;
        A.beep(660, 80);
        announceHint(qs, lv);
        const h = document.getElementById('hints');
        if (h) h.innerHTML = hintsHtml(lv);
        const p = document.getElementById('pts');
        if (p) p.innerHTML = ptsText(lv);
      }
    } else if (t >= limit - 0.05 && A.isPlaying()) {
      seno();
    }
  } else if (qs.phase === 'input') {
    const left = Math.max(0, Math.ceil((ui.inputDeadline - Date.now()) / 1000));
    const el = document.getElementById('itimer');
    if (el) el.textContent = left;
    if (left <= 0) act.submit();
  }
}

/** ヒントを読み上げる。読み上げ中は曲を止めて、読み終わったら続きから */
async function announceHint(qs, lv) {
  if (!useSpeak() || !useHints() || !lv) return;
  const s = curSong();
  const yomi0 = [...(s.artistYomi || s.artist)][0];
  const text = [
    `ヒント。${Math.floor(s.year / 10) * 10}年代、${s.genre}`,
    `ヒント。アーティストは、${yomi0}、から`,
    `4択。${(qs.choices || []).map((c, i) => `${'ABCD'[i]}、${c}`).join('。')}`,
  ][lv - 1];
  A.pause();
  qs.speaking = true;
  await say(text);
  qs.speaking = false;
  if (st.qs === qs && qs.phase === 'playing') A.play().catch(() => { qs.error = true; render(); });
}

function onAudioEnded() {
  if (st.screen !== 'play') return;
  const qs = st.qs;
  if (qs.phase !== 'playing') return;
  qs.ended = true;
  qs.pos = G.PREVIEW_SEC;
  if (isBuzz()) {
    qs.phase = 'who';
    A.beep(330, 300);
    save();
    render();
  } else {
    seno();
  }
}

// ---------------- ゲーム進行 ----------------
function buildGame() {
  const c = st.config;
  const rng = G.makeRng(st.seed);
  st.questions = G.buildQuestions(db, { ...qOpt(), count: c.count, players: c.players, picks: st.picks }, rng);
  if (!st.questions.length) { toast('出題できる曲がありません'); st.screen = 'setup'; render(); return; }
  st.screen = 'play';
  st.q = 0;
  st.events = [];
  newQ();
}

/** 今の曲を丸ごと読み込み → 読み終えたら次の曲を先読み（同時にダウンロードしない） */
function loadSong(qs, url) {
  // 読み込み済みならすぐセット。まだなら丸ごと読み終えてからセット（二重ダウンロードしない）
  // その前にスタートが押された時は prime() がストリーミングでセットする
  if (A.isFull(url)) A.load(url);
  ui.load = A.isFull(url) ? 'full' : 'loading';
  const qi = st.q;
  A.fetchFull(url).then(async (blob) => {
    if (st.qs === qs) {
      ui.load = blob ? 'full' : 'stream';
      if (qs.phase === 'ready') A.load(url);
      else if (blob) A.upgrade(url);
      const el = document.getElementById('loadst');
      if (el) el.textContent = loadText();
      // 逆再生の問題は、逆再生版を作っておく（作れなければスタート時に早回しに替える）
      if (blob && qs.fx === 'reverse') {
        await A.makeReversed(url);
        if (st.qs === qs && qs.phase === 'ready') A.load(url, 'reverse');
      }
    }
    const nxt = st.questions[qi + 1];
    if (nxt) A.fetchFull(G.byId(db, nxt.songId).preview);
  });
}

function newQ() {
  const s = curSong();
  st.qs = { phase: 'ready', pos: 0, level: 0, locked: [], answers: [], winners: [], judging: null, round: 1, ended: false, artistFound: false, error: false,
    choices: G.makeChoices(db, s, G.makeRng(st.seed + st.q * 7919)),
    fx: G.pickFx(st.config.fx ?? 'some', G.makeRng(st.seed + st.q * 131)) };
  A.setRate(1);
  loadSong(st.qs, s.preview);
  setNowPlaying(false);
  save();
  render();
}

async function countdown(texts, freq = 880) {
  for (const t of texts) {
    ui.count = t;
    const el = document.getElementById('count');
    if (el) el.textContent = t;
    A.beep(freq, 140);
    await sleep(800);
  }
  ui.count = null;
}

async function seno() {
  const qs = st.qs;
  if (qs.phase !== 'playing') return;
  A.pause();
  qs.pos = A.currentTime();
  if (qs.pos >= G.PREVIEW_SEC - 0.3) qs.ended = true;
  qs.phase = 'seno';
  ui.sel = new Set();
  ui.count = '';
  render();
  await countdown(['せーの', '3', '2', '1']);
  ui.count = '回答！';
  const el = document.getElementById('count');
  if (el) el.textContent = '回答！';
  A.beep(1320, 400);
  await sleep(1200);
  if (st.qs !== qs || qs.phase !== 'seno') return;
  qs.phase = 'tjudge';
  save();
  render();
}

function addEvent(e) {
  const ev = { id: Date.now() + Math.random(), q: st.q, ...e };
  st.events.push(ev);
  return ev.id;
}
function removeEvent(id) { st.events = st.events.filter((e) => e.id !== id); }

function scoreAnswer(a, kind) {
  const q = curQ();
  const level = G.hintLevel(st.qs.pos);
  const delta = G.calcPoints({ kind, level, qIndex: st.q, count: st.questions.length, owner: q.owner, playerId: a.pid, wrongPenalty: st.config.wrongPenalty, fx: st.qs.fx });
  a.result = kind;
  a.delta = delta;
  a.evId = delta ? addEvent({ playerId: a.pid, delta, reason: kind, steal: kind === 'correct' && q.owner && q.owner !== a.pid }) : null;
}

function recomputeQ() {
  const qs = st.qs;
  qs.locked = qs.answers.filter((a) => a.result !== 'correct').map((a) => a.pid);
  qs.artistFound = qs.answers.some((a) => a.result === 'artist');
  qs.winners = qs.answers.filter((a) => a.result === 'correct').map((a) => ({ pid: a.pid, delta: a.delta, steal: curQ().owner && curQ().owner !== a.pid }));
}

const act = {
  // --- setup ---
  setMode: (d) => { syncNames(); st.config.mode = d.v; render(); },
  setAns: (d) => { syncNames(); st.config.answerMode = d.v; render(); },
  setCount: (d) => { syncNames(); st.config.count = +d.v; render(); },
  setPenalty: (d) => { syncNames(); st.config.wrongPenalty = d.v === '1'; render(); },
  setSpeak: (d) => { syncNames(); st.config.speak = d.v === '1'; if (st.config.speak) { V.unlockSpeech(); V.speak('読み上げをオンにしました'); } render(); },
  setMaxPer: (d) => { syncNames(); st.config.maxPerArtist = +d.v; render(); },
  toggleExArtist: (d) => {
    syncNames();
    const exA = S.loadExArtists();
    exA.has(d.v) ? exA.delete(d.v) : exA.add(d.v);
    S.saveExArtists(exA);
    render();
  },
  // 正解発表画面から: このアーティストを除外して、残りの問題を差し替え
  banArtist: () => {
    const name = curSong().artist;
    banAndReplace(name, st.q + 1);
  },
  // メニューから（曲名は伏せたまま）: 除外して、この曲もスキップ
  banSkip: () => {
    ui.menu = false;
    A.stop();
    V.hush();
    V.cancelListening();
    const name = curSong().artist;
    st.events = st.events.filter((e) => e.q !== st.q);
    st.questions.splice(st.q, 1);
    banAndReplace(name, st.q, true);
    if (st.q >= st.questions.length) { st.screen = 'result'; S.clearState(); render(); return; }
    newQ();
  },
  rangePreset: (d) => rangeCommit(rangeCfg(), +d.a, +d.b),
  setFx: (d) => { syncNames(); st.config.fx = d.v; render(); },
  setHints: (d) => { syncNames(); st.config.hints = d.v === '1'; render(); },
  setSfx: (d) => { syncNames(); st.config.sfx = d.v === '1'; A.setSfx(st.config.sfx); render(); },
  setVoice: (d) => { syncNames(); st.config.voice = d.v === '1'; render(); },
  addPlayer: () => { syncNames(); const ps = st.config.players; ps.push({ id: 'p' + Date.now().toString(36), name: '' }); render(); },
  delPlayer: () => { syncNames(); st.config.players.pop(); render(); },
  resume: () => {
    st = resumeData;
    resumeData = null;
    if (st.screen === 'play') {
      const qs = st.qs;
      if (['countdown'].includes(qs.phase)) qs.phase = 'ready';
      if (qs.phase === 'playing') qs.phase = isBuzz() ? (qs.pos > 0 ? 'who' : 'ready') : 'tjudge';
      if (qs.phase === 'seno') qs.phase = 'tjudge';
      if (qs.phase === 'input') qs.phase = 'who';
      if (qs.fx === 'reverse' && qs.phase !== 'ready') qs.fx = null; // 途中からの逆再生は再開できないので普通の音で
      loadSong(st.qs, curSong().preview);
      A.setRate(qs.fx && qs.phase !== 'reveal' ? G.FX[qs.fx].rate : 1);
      A.setSfx(st.config.sfx !== false);
    }
    render();
  },
  start: () => {
    syncNames();
    const ps = st.config.players;
    ps.forEach((p, i) => { p.name = p.name.trim() || `P${i + 1}`; });
    S.saveNames(ps.map((p) => p.name));
    A.keepAwake();
    resumeData = null;
    st = { ...freshState(st.config), seed: Date.now() };
    if (st.config.mode === 'artist') {
      st.screen = 'pick';
      st.pick = { idx: 0, chosen: [] };
      ui.pickQ = '';
      save();
      render();
    } else buildGame();
  },
  toSetup: () => { st.screen = 'setup'; render(); },
  // --- pick ---
  pickArtist: (d) => {
    const ch = st.pick.chosen;
    const i = ch.indexOf(d.v);
    if (i >= 0) ch.splice(i, 1);
    else if (ch.length < 3) ch.push(d.v);
    else toast('3組までです');
    updatePick();
  },
  pickDone: () => {
    const p = st.config.players[st.pick.idx];
    st.picks[p.id] = [...st.pick.chosen];
    if (st.pick.idx + 1 < st.config.players.length) {
      st.pick = { idx: st.pick.idx + 1, chosen: [] };
      ui.pickQ = '';
      save();
      render();
    } else buildGame();
  },
  // --- play ---
  startQ: async () => {
    const qs = st.qs;
    if (qs.phase !== 'ready') return; // 連打対策
    const url = curSong().preview;
    if (qs.fx === 'reverse' && !A.hasReversed(url)) qs.fx = 'fast'; // 逆再生版が作れなかった（ストリーミング等）
    const primed = A.prime(url, qs.fx === 'reverse' ? 'reverse' : 'normal'); // タップ内で再生許可を取る（play() は同期的に呼ばれる）
    A.setRate(qs.fx ? G.FX[qs.fx].rate : 1);
    A.keepAwake();
    V.unlockSpeech();
    qs.phase = 'countdown';
    qs.error = false;
    render();
    if (qs.fx) await say(`変な音問題！${G.FX[qs.fx].label}！`);
    if (st.qs !== qs) return;
    await Promise.all([primed, countdown(['3', '2', '1'])]);
    if (st.qs !== qs) return;
    qs.phase = 'playing';
    qs.level = 0;
    render();
    try { await A.play(0); } catch { qs.error = true; render(); }
  },
  stop: () => {
    const qs = st.qs;
    if (qs.phase !== 'playing') return; // 連打・ボタンとリモコンの二重押し対策
    A.pause();
    V.hush();
    try { navigator.vibrate?.(60); } catch {}
    qs.pos = A.currentTime();
    qs.phase = 'who';
    A.beep(1000, 200);
    save();
    render();
  },
  who: (d) => {
    st.qs.judging = d.v;
    st.qs.phase = 'input';
    ui.inputDeadline = Date.now() + 20000;
    ui.voice = 'idle';
    save();
    // タップの中でマイクを開始する（ブラウザの許可の都合）
    if (useVoice()) startVoice();
    render();
  },
  voiceStart: () => { if (st.qs.phase === 'input') { startVoice(); render(); } },
  voiceDone: () => V.finishListening(),
  cancelInput: () => { V.cancelListening(); ui.voice = 'idle'; st.qs.phase = 'who'; render(); },
  backWho: () => { st.qs.phase = 'who'; render(); },
  submit: () => {
    const qs = st.qs;
    if (qs.phase !== 'input') return;
    // 聞き取り中に時間切れ → 聞き取りを確定させて、その結果で判定（onEnd から submitAnswer）
    if (V.isListening()) { V.finishListening(); return; }
    const title = document.getElementById('inTitle')?.value.trim() || '';
    const artist = document.getElementById('inArtist')?.value.trim() || '';
    submitAnswer(judge(curSong(), { title, artist }).result, { title, artist });
  },
  override: (d) => {
    V.hush();
    const qs = st.qs;
    const a = qs.answers[qs.answers.length - 1];
    if (a.evId) removeEvent(a.evId);
    scoreAnswer(a, d.v);
    recomputeQ();
    if (d.v === 'correct') A.chime(true);
    save();
    render();
  },
  reveal: () => doReveal(),
  giveup: () => doReveal(),
  next: () => {
    A.stop();
    V.hush();
    st.q++;
    if (st.q >= st.questions.length) { st.screen = 'result'; save(); S.clearState(); render(); return; }
    newQ();
  },
  skip: () => {
    ui.menu = false;
    A.stop();
    V.hush();
    V.cancelListening();
    st.events = st.events.filter((e) => e.q !== st.q);
    S.addRecord('skipped', curQ().songId);
    // 出題リストから外して同じ番号で次の曲へ
    st.questions.splice(st.q, 1);
    if (st.q >= st.questions.length) { st.screen = 'result'; S.clearState(); render(); return; }
    newQ();
  },
  // --- together ---
  tStopNow: () => seno(),
  tSel: (d) => { ui.sel.has(d.v) ? ui.sel.delete(d.v) : ui.sel.add(d.v); render(); },
  tMore: async () => {
    const qs = st.qs;
    qs.round++;
    qs.phase = 'playing';
    render();
    const h = useHints() && G.hintTexts(curSong(), Math.min(qs.round - 1, 3), qs.choices).pop();
    if (h) await say('ヒント。' + h.replace(/\n/g, '。').replace(/ \/ /g, '、'));
    if (st.qs !== qs || qs.phase !== 'playing') return;
    try { await A.play(qs.pos); } catch { qs.error = true; render(); }
  },
  tConfirm: () => {
    const qs = st.qs;
    const level = Math.min(qs.round - 1, 3);
    for (const pid of ui.sel) {
      const a = { pid, title: '', artist: '', oral: true };
      const q = curQ();
      a.result = 'correct';
      a.delta = G.calcPoints({ kind: 'correct', level, qIndex: st.q, count: st.questions.length, owner: q.owner, playerId: pid, fx: qs.fx });
      a.evId = addEvent({ playerId: pid, delta: a.delta, reason: 'correct', steal: q.owner && q.owner !== pid });
      qs.answers.push(a);
    }
    recomputeQ();
    ui.sel = new Set();
    A.chime(true);
    doReveal();
  },
  // --- menu ---
  menu: () => { ui.menu = true; render(); },
  closeMenu: () => { ui.menu = false; render(); },
  adj: (d) => { addEvent({ playerId: d.v, delta: +d.d, reason: 'manual' }); save(); render(); },
  resetPlayed: () => {
    if (!confirm('出題済みの記録をリセットしますか？（誰も当てられなかった曲・スキップした曲の記録は残ります）')) return;
    S.clearRecord('played');
    toast('出題済みをリセットしました');
    render();
  },
  resetAll: () => {
    if (!confirm('出題済み・誰も当てられなかった曲・スキップした曲の記録をすべてリセットしますか？')) return;
    S.clearAllRecords();
    ui.menu = false;
    toast('すべての記録をリセットしました');
    render();
  },
  updateApp: async () => {
    toast('最新版を取得中…');
    const files = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/game.js', 'js/match.js', 'js/audio.js', 'js/store.js', 'js/voice.js', 'data/songs.json', 'manifest.webmanifest'];
    try {
      await Promise.all(files.map((f) => fetch(f, { cache: 'reload' })));
      location.reload();
    } catch {
      toast('取得できませんでした。電波の良い所で再試行してください');
    }
  },
  quit: () => {
    if (!confirm('ゲームをやめてトップに戻りますか？（途中経過は消えます）')) return;
    A.stop();
    V.hush();
    V.cancelListening();
    ui.menu = false;
    S.clearState();
    st = freshState(st.config);
    render();
  },
  again: () => { st = freshState(st.config); render(); },
};

// resume は setup（中断データ再開）と play（再生再開）で共用
const resumeSetup = act.resume;
act.resume = async () => {
  if (st.screen !== 'play') return resumeSetup();
  const qs = st.qs;
  V.hush();
  qs.phase = 'playing';
  qs.judging = null;
  render();
  try { await A.play(qs.pos); } catch { qs.error = true; render(); }
};

function banAndReplace(name, fromIndex, quiet = false) {
  const exA = S.loadExArtists();
  exA.add(name);
  S.saveExArtists(exA);
  const r = G.replaceArtists(db, st.questions, fromIndex, qOpt(), G.makeRng(Date.now()));
  st.questions = r.questions;
  save();
  toast(`${name} を除外しました${r.replaced ? `（残りの${r.replaced}問を差し替え）` : ''}`);
  if (!quiet) render();
}

// ---------------- 回答の確定（キーボード・音声 共通） ----------------
function submitAnswer(result, { title = '', artist = '', voice = false } = {}) {
  const qs = st.qs;
  if (qs.phase !== 'input') return;
  V.cancelListening();
  ui.voice = 'idle';
  let kind = result;
  if (kind === 'artist' && qs.artistFound) kind = 'wrong'; // アーティスト点は1問1回まで
  const a = { pid: qs.judging, title, artist, voice };
  scoreAnswer(a, kind);
  qs.answers.push(a);
  recomputeQ();
  qs.phase = 'judged';
  A.chime(kind === 'correct');
  save();
  render();
  const s = curSong();
  const heard = voice && title ? `${title}。` : '';
  const pts = a.delta > 0 ? `${a.delta}点。` : a.delta < 0 ? `マイナス${-a.delta}点。` : '';
  const msg = {
    correct: `${heard}正解！${pname(a.pid)}さん、${pts}`,
    artist: `${heard}アーティストだけ正解。${pts}アーティストは、${sayArtist(s)}。曲名はまだ誰でも答えられます`,
    wrong: `${heard}不正解。${pts}`,
  }[kind];
  setTimeout(() => { if (st.qs === qs && qs.phase === 'judged') say(msg); }, 600); // チャイムの後に
}

function startVoice() {
  const qs = st.qs;
  ui.voice = 'starting';
  ui.inputDeadline = Math.max(ui.inputDeadline, Date.now() + 12000); // 話す時間を確保
  V.hush();
  qs.micUsed = true;
  A.setSessionType('auto'); // マイクを使う間だけ（'playback' のままだとマイクが使えない端末がある）
  const ok = V.listen({
    onReady: () => {
      if (st.qs !== qs || qs.phase !== 'input') return;
      ui.voice = 'listening';
      A.micOn();
      try { navigator.vibrate?.(30); } catch {}
      // 入力欄の内容を消さないよう、ボタンだけ差し替える
      const el = document.getElementById('mic');
      if (el) el.outerHTML = vMic();
    },
    onInterim: (t) => { const el = document.getElementById('vtext'); if (el) el.textContent = `「${t}」`; },
    onEnd: (alts, err) => {
      A.setSessionType('playback'); // 音楽用に戻す（Bluetooth を音楽の音質に）
      if (st.qs !== qs || qs.phase !== 'input') return;
      if (!alts.length) {
        ui.voice = err === 'not-allowed' || err === 'service-not-allowed' ? 'idle' : 'retry';
        if (ui.voice === 'idle') toast('マイクが許可されていません（キーボードで入力してください）');
        // 時間切れで止めた時はキーボード欄の内容で判定
        if (Date.now() >= ui.inputDeadline) { act.submit(); return; }
        render();
        return;
      }
      const r = judgeSpoken(curSong(), alts);
      submitAnswer(r.result, { title: r.heard, voice: true });
    },
  });
  if (!ok) { ui.voice = 'idle'; A.setSessionType('playback'); }
}

function doReveal() {
  const qs = st.qs;
  A.pause();
  qs.phase = 'reveal';
  recomputeQ();
  S.addRecord('played', curQ().songId);
  if (!qs.winners.length) S.addRecord('unknown', curQ().songId);
  save();
  render();
  setNowPlaying(true);
  // 正解を読み上げてから、曲の続き（終わっていればサビ頭から）を流す
  const s = curSong();
  const who = qs.winners.length ? qs.winners.map((w) => `${pname(w.pid)}さん、${w.delta}点`).join('、') : '正解者なし';
  V.cancelListening();
  // 正解発表は普通の音で（逆再生はサビ頭から、早回し・スローは止めた所から）
  const from = qs.fx === 'reverse' || qs.ended ? 0 : qs.pos;
  A.setRate(1);
  if (qs.fx === 'reverse') A.load(s.preview, 'normal');
  logDiag(qs);
  say(`正解は、${sayArtist(s)}の、${sayTitle(s)}。${who}`).then(() => {
    if (st.qs === qs && qs.phase === 'reveal') A.play(from).catch(() => {});
  });
}

// ---------------- 車のハンドル・イヤホンのボタン（Media Session） ----------------
// ⏯（再生/一時停止）: スタート・ストップ・続きから再生 / ⏭（次の曲）: 正解発表・次の問題へ
function remote(cmd) {
  if (st?.screen !== 'play' || ui.menu) return;
  const qs = st.qs;
  const ph = qs.phase;
  const last = qs.answers[qs.answers.length - 1];
  if (cmd === 'toggle') {
    if (ph === 'ready') act.startQ();
    else if (ph === 'playing') (isBuzz() ? act.stop() : seno());
    else if (ph === 'who' && !qs.ended) act.resume();
    else if (ph === 'judged' && last?.result === 'correct') doReveal();
    else if (ph === 'judged' && !qs.ended && !st.config.players.every((p) => qs.locked.includes(p.id))) act.resume();
    else if (ph === 'reveal') (A.isPlaying() ? A.pause() : A.play().catch(() => {}));
  } else if (cmd === 'next') {
    if (ph === 'reveal') act.next();
    else if (['playing', 'who', 'judged', 'tjudge'].includes(ph)) doReveal();
  }
}

function setNowPlaying(reveal = false) {
  const ms = navigator.mediaSession;
  if (!ms || !window.MediaMetadata || st?.screen !== 'play') return;
  const s = curSong();
  // 出題中は曲名が車の画面に出ないよう伏せる
  try {
    ms.metadata = reveal
      ? new MediaMetadata({ title: s.title, artist: s.artist, album: `第${st.q + 1}問の正解`, artwork: s.artwork ? [{ src: s.artwork, sizes: '100x100' }] : [] })
      : new MediaMetadata({ title: `第${st.q + 1}問`, artist: 'ドライブ曲当てクイズ', album: '？？？' });
  } catch {}
}

function setupMediaSession() {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const h = (action, fn) => { try { ms.setActionHandler(action, fn); } catch {} };
  h('play', () => remote('toggle'));
  h('pause', () => remote('toggle'));
  h('stop', () => remote('toggle'));
  h('nexttrack', () => remote('next'));
  h('previoustrack', () => {});
  h('seekbackward', null);
  h('seekforward', null);
}

function syncNames() {
  $app.querySelectorAll('[data-name]').forEach((el) => {
    const p = st.config.players[+el.dataset.name];
    if (p) p.name = el.value;
  });
}

// ---------------- イベント ----------------
// 押した瞬間に反応させるボタン（ストップ等）。指が少しずれても取りこぼさない
$app.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-fast]');
  if (!b || b.disabled) return;
  e.preventDefault();
  ui.fastAt = Date.now();
  const fn = act[b.dataset.act];
  if (fn) fn(b.dataset, b);
});
$app.addEventListener('click', (e) => {
  // 直前の即時反応ボタンの「離した時のクリック」が次の画面のボタンに当たらないように
  if (Date.now() - ui.fastAt < 400) { e.preventDefault(); return; }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || b.hasAttribute('data-fast')) return;
  // シート内の余白タップでメニューが閉じないように
  if (b.classList.contains('overlay') && e.target.closest('[data-stop]')) return;
  const fn = act[b.dataset.act];
  if (fn) fn(b.dataset, b);
});
$app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  if (e.target.id === 'inTitle') { e.preventDefault(); document.getElementById('inArtist')?.focus(); }
  else if (e.target.id === 'inArtist') { e.preventDefault(); act.submit(); }
});
// 範囲スライダー・アーティスト検索
$app.addEventListener('input', (e) => {
  if (e.target.id === 'rMin' || e.target.id === 'rMax') rangeLive(e);
  else if (e.target.id === 'pickQ') { ui.pickQ = e.target.value; updatePick(); }
});
$app.addEventListener('change', (e) => {
  if (e.target.id !== 'rMin' && e.target.id !== 'rMax') return;
  const v = rangeLive(e);
  if (v) rangeCommit(...v);
});
// 長押しで答え確認（一斉回答モード）
const showPeek = (el, on) => {
  const s = curSong();
  el.classList.toggle('on', on);
  el.innerHTML = on ? `${esc(s.title)}<br><span class="sub">${esc(s.artist)}</span>` : '長押しで答えを確認（司会だけ見てね）';
};
$app.addEventListener('pointerdown', (e) => { const el = e.target.closest('[data-peek]'); if (el) { e.preventDefault(); showPeek(el, true); } });
['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => $app.addEventListener(t, (e) => {
  const el = e.target.closest?.('[data-peek]');
  if (el) showPeek(el, false);
}, true));
$app.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-peek]')) e.preventDefault(); });

init();
