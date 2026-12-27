// 出題リスト生成・ヒント・4択・得点計算（純関数。rng を注入してテスト可能に）

export const HINT_TIMES = [8, 15, 22]; // 秒: 年代ジャンル / アーティスト頭文字 / 4択
export const LEVEL_POINTS = [3, 2, 1, 1];
export const PREVIEW_SEC = 30;
export const DOUBLE_LAST = 5;

export function makeRng(seed = Date.now()) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 選択肢として各プレイヤーに提示するアーティスト（ランダムn組） */
export function artistChoices(db, rng, n = 8, yearMin = 0, yearMax = 0, excludeArtists = new Set()) {
  const ok = db.artists.filter((a) => !excludeArtists.has(a.name) && a.songIds.some((id) => { const s = byId(db, id); return s?.pool && yearOk(s, yearMin, yearMax); }));
  return shuffle(ok, rng).slice(0, n).map((a) => a.name);
}

const idx = new WeakMap();
export function byId(db, id) {
  let m = idx.get(db);
  if (!m) { m = new Map(db.songs.map((s) => [s.id, s])); idx.set(db, m); }
  return m.get(id);
}
/** 年代の範囲（0 は指定なし）に入っているか */
export const yearOk = (s, yearMin = 0, yearMax = 0) => !!s && (!yearMin || s.year >= yearMin) && (!yearMax || s.year <= yearMax);

/** モードごとの出題候補（除外アーティストは含めない） */
export function candidates(db, { mode, yearMin = 0, yearMax = 0, kohakuMin = 0, kohakuMax = 0, excludeArtists, includeVoca = false } = {}) {
  const exA = excludeArtists || new Set();
  const base = mode === 'hits' ? db.songs.filter((s) => s.hit2026)
    : mode === 'kohaku' ? db.songs.filter((s) => kohakuOk(s, kohakuMin, kohakuMax))
    : mode === 'anime' ? db.songs.filter((s) => s.anime && yearOk(s, yearMin, yearMax)) // アニソン: アニメの曲（年代の範囲で）
    // 得意アーティスト・ミックス: 普段の曲（pool）。追加オプション「ボカロ曲を出題候補に入れる」でボカロ曲も
    : db.songs.filter((s) => (s.pool || (includeVoca && s.vocaloid)) && yearOk(s, yearMin, yearMax));
  return base.filter((s) => !exA.has(s.artist));
}

/** NHK紅白歌合戦で、指定の開催年の範囲（0 は指定なし）に歌われたか */
export const kohakuOk = (s, min = 0, max = 0) => !!s?.kohaku?.some((y) => (!min || y >= min) && (!max || y <= max));
/** 紅白の開催年 → 第何回 */
export const kohakuEdition = (year) => year - 1949;

/**
 * 得意アーティストの選択肢（全件）。年代の範囲に曲があるアーティストを、曲の多い順に
 * @returns [{name, yomi, n}]
 */
/** 得意アーティストの選択肢「ボカロ（全般）」: 選ぶとボカロ曲全体がその人の得意曲になる（ボカロ曲を候補に入れた時だけ） */
export const VOCA_PICK = 'ボカロ（全般）';
const isOwnedBy = (s, names) => names.has(s.artist) || (names.has(VOCA_PICK) && !!s.vocaloid);

export function artistList(db, { yearMin = 0, yearMax = 0, excludeArtists, includeVoca = false } = {}) {
  const exA = excludeArtists || new Set();
  const voca = includeVoca
    ? [{ name: VOCA_PICK, yomi: 'ボカロ ボーカロイド ハツネミク 初音ミク', n: db.songs.filter((s) => s.vocaloid && yearOk(s, yearMin, yearMax)).length, voca: true }].filter((a) => a.n > 0)
    : [];
  return voca.concat(db.artists
    .filter((a) => !exA.has(a.name))
    .map((a) => ({ name: a.name, yomi: a.yomi || '', n: a.songIds.filter((id) => { const s = byId(db, id); return (s?.pool || (includeVoca && s?.vocaloid)) && yearOk(s, yearMin, yearMax); }).length })) // ボカロだけの曲は、オプションを入れた時だけ数える
    .filter((a) => a.n > 0)
    .sort((a, b) => b.n - a.n || a.yomi.localeCompare(b.yomi, 'ja')));
}

/**
 * 曲を選ぶ人。同じ曲を2回出さない・同じアーティストは maxPerArtist 曲まで（0 は無制限）。
 * 足りない時だけ、出題済みの曲 → 上限超え の順に妥協する
 */
function picker(rng, { exclude = new Set(), maxPerArtist = 0 } = {}) {
  const used = new Set();
  const per = {};
  const capOk = (s) => !maxPerArtist || (per[s.artist] || 0) < maxPerArtist;
  const add = (s) => { used.add(s.id); per[s.artist] = (per[s.artist] || 0) + 1; };
  const take = (cands, n, { cap = true } = {}) => {
    const got = [];
    const fill = (pred, useCap) => {
      for (const s of shuffle(cands.filter((x) => !used.has(x.id) && pred(x)), rng)) {
        if (got.length >= n) break;
        if (useCap && !capOk(s)) continue;
        add(s);
        got.push(s);
      }
    };
    fill((s) => !exclude.has(s.id), cap);
    if (got.length < n) fill((s) => exclude.has(s.id), cap);
    if (cap && got.length < n) { fill((s) => !exclude.has(s.id), false); fill(() => true, false); }
    return got;
  };
  return { used, per, capOk, add, take };
}

/**
 * 出題リスト生成
 * @param db {artists, songs}
 * @param opt {mode:'artist'|'hits'|'mix', count, players:[{id}], picks:{[playerId]:[artistName]}, yearMin, yearMax,
 *             exclude:Set<songId>（出題済みなど。足りなければ使う）, excludeArtists:Set<name>（絶対に出さない）, maxPerArtist:number}
 * @returns [{songId, owner: playerId|null}]
 */
export function buildQuestions(db, opt, rng) {
  const { mode, count = 30, players = [], picks = {} } = opt;
  const pk = picker(rng, opt);
  const pool = candidates(db, opt);

  if (mode === 'hits' || mode === 'kohaku' || mode === 'anime') { // アニソンは年代の重み付けなしでランダムに
    return pk.take(pool, count).map((s) => ({ songId: s.id, owner: null }));
  }

  if (mode === 'mix') {
    // 年代ごとに順番に1曲ずつ（上限・出題済みは take 側で考慮）
    const byDecade = {};
    for (const s of pool) (byDecade[Math.floor(s.year / 10) * 10] ||= []).push(s);
    const decades = shuffle(Object.keys(byDecade), rng);
    const out = [];
    for (let progress = true; out.length < count && progress;) {
      progress = false;
      for (const d of decades) {
        if (out.length >= count) break;
        const got = pk.take(byDecade[d].filter((s) => pk.capOk(s) && !(opt.exclude || new Set()).has(s.id)), 1, { cap: true });
        if (got.length) { out.push(got[0]); progress = true; }
      }
    }
    // 足りなければ妥協して埋める
    if (out.length < count) out.push(...pk.take(pool, count - out.length));
    return shuffle(out, rng).map((s) => ({ songId: s.id, owner: null }));
  }

  // artist（得意アーティスト）モード: 全問を各プレイヤーが選んだアーティストから（全体の曲は混ぜない）
  // 人ごとに1曲ずつ順番に取る（足りない人の分はほかの人で埋まる）。同じ人の中ではアーティストを交互に。
  // 出題済みの曲は後回し。本人が選んだアーティストには同一アーティストの上限をかけない
  const exclude = opt.exclude || new Set();
  const candsOf = (p) => { const names = new Set(picks[p.id] || []); return pool.filter((s) => isOwnedBy(s, names)); };
  // 出題済みは後回しにして、アーティストを交互に並べる
  const fresh = (l) => [...shuffle(l.filter((s) => !exclude.has(s.id)), rng), ...shuffle(l.filter((s) => exclude.has(s.id)), rng)];
  const interleave = (lists) => { const q = []; for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) q.push(l[i]); return q; };
  const queueOf = (p) => {
    const names = new Set(picks[p.id] || []);
    const byArtist = new Map();
    const voca = new Map(); // 「ボカロ（全般）」の曲（ボカロPごと）。全体で選んだアーティスト1組分として数える
    for (const s of candsOf(p)) {
      const m = names.has(s.artist) ? byArtist : voca;
      (m.get(s.artist) || m.set(s.artist, []).get(s.artist)).push(s);
    }
    const lists = [...byArtist.values()].map(fresh);
    // ボカロ（全般）の中ではボカロPを交互に（同じボカロPが続かない）
    if (voca.size) lists.push(interleave(shuffle([...voca.values()], rng).map(fresh)));
    return interleave(shuffle(lists, rng));
  };
  const queues = shuffle(players, rng).map((p) => ({ p, q: queueOf(p) }));
  const used = new Set();
  const items = [];
  for (let progress = true; items.length < count && progress;) {
    progress = false;
    for (const x of queues) {
      if (items.length >= count) break;
      while (x.q.length && used.has(x.q[0].id)) x.q.shift(); // 同じアーティストを選んだ人同士で取り合った曲は飛ばす
      const s = x.q.shift();
      if (!s) continue;
      used.add(s.id);
      items.push({ songId: s.id, owner: x.p.id });
      progress = true;
    }
  }
  return spreadOwners(items, rng);
}

/**
 * ゲーム途中でアーティストを除外した時、まだ出ていない問題（fromIndex 以降）からそのアーティストの曲を差し替える
 * @returns {questions, replaced:number}
 */
export function replaceArtists(db, questions, fromIndex, opt, rng) {
  const exA = opt.excludeArtists || new Set();
  const pk = picker(rng, opt);
  // すでに出題リストにある曲（差し替え対象以外）を使用済みに
  questions.forEach((q, i) => { const s = byId(db, q.songId); if (s && !(i >= fromIndex && exA.has(s.artist))) pk.add(s); });
  const pool = candidates(db, opt);
  let replaced = 0;
  const out = questions.map((q, i) => {
    const s = byId(db, q.songId);
    if (i < fromIndex || !s || !exA.has(s.artist)) return q;
    const [n] = pk.take(pool, 1);
    replaced++;
    return n ? { songId: n.id, owner: null } : null;
  }).filter(Boolean);
  return { questions: out, replaced };
}

/** 同じ持ち主が連続しないよう並べる（貪欲＋フォールバック） */
export function spreadOwners(items, rng) {
  let rest = shuffle(items, rng);
  const out = [];
  while (rest.length) {
    const last = out.length ? out[out.length - 1].owner : undefined;
    // 残数が多い持ち主を優先して詰まりを防ぐ
    const cnt = {};
    rest.forEach((x) => { if (x.owner) cnt[x.owner] = (cnt[x.owner] || 0) + 1; });
    const ok = rest.filter((x) => !x.owner || x.owner !== last);
    let pickFrom = ok.length ? ok : rest;
    const maxOwner = Object.entries(cnt).filter(([o]) => o !== last).sort((a, b) => b[1] - a[1])[0];
    if (maxOwner && maxOwner[1] * 2 > rest.length - 1) pickFrom = pickFrom.filter((x) => x.owner === maxOwner[0]);
    const x = pickFrom[Math.floor(rng() * pickFrom.length)];
    out.push(x);
    rest = rest.filter((y) => y !== x);
  }
  return out;
}

/** 4択（正解1＋ダミー3）。同ジャンル・近い年代を優先 */
export function makeChoices(db, song, rng, n = 4) {
  const seen = new Set([norm(song.title)]);
  const score = (s) => (s.genre === song.genre ? 0 : 10) + Math.min(Math.abs(s.year - song.year), 30) / 3 + rng() * 6;
  // はずれの選択肢は同じ種類の曲から（普段の曲にボカロ・アニソンだけの曲を混ぜない・ボカロの問題はボカロ曲から・アニソンの問題はアニソンから）
  const group = song.vocaloid && !song.pool ? (s) => s.vocaloid : song.anime && !song.pool ? (s) => s.anime : (s) => s.pool || s.hit2026;
  const cands = db.songs
    .filter((s) => s.id !== song.id && s.artist !== song.artist && group(s))
    .map((s) => [score(s), s])
    .sort((a, b) => a[0] - b[0]);
  const out = [song.title];
  for (const [, s] of cands) {
    if (out.length >= n) break;
    const k = norm(s.title);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s.title);
  }
  return shuffle(out, rng);
}
const norm = (t) => t.toLowerCase().replace(/\s/g, '');

/** 経過秒 → ヒント段階 0..3 */
export function hintLevel(elapsed) {
  let lv = 0;
  for (const t of HINT_TIMES) if (elapsed >= t) lv++;
  return lv;
}

export function hintTexts(song, level, choices) {
  const out = [];
  if (level >= 1) out.push(`${Math.floor(song.year / 10) * 10}年代 / ${song.genre}`);
  // 曲名の文字数は出さない（4択と合わせると答えが分かってしまうため）
  if (level >= 2) out.push(`アーティスト頭文字「${[...song.artist][0]}」`);
  if (level >= 3 && choices) out.push(choices.map((c, i) => `${'ABCD'[i]}. ${c}`).join('\n'));
  return out;
}

export const isDouble = (qIndex, count) => qIndex >= count - DOUBLE_LAST;

/**
 * 得点
 * kind: 'correct' | 'artist' | 'wrong'
 */
/** 曲名の正解が1点になる時間帯（3つ目のヒント以降） */
export const isOnePointZone = (level) => LEVEL_POINTS[Math.min(level, LEVEL_POINTS.length - 1)] === 1;

export function calcPoints({ kind, level, qIndex, count, fx = null }) {
  if (kind === 'wrong') return 0; // お手つき減点はなし
  const mul = isDouble(qIndex, count) ? 2 : 1;
  if (kind === 'artist') return isOnePointZone(level) ? 1 * mul : 0; // アーティストだけ正解は、曲名が1点になってから（1点ゾーン）だけ1点
  const bonus = fx ? FX_BONUS : 0; // 変な音問題の正解は +1（横取りボーナスはなし）
  return (LEVEL_POINTS[Math.min(level, 3)] + bonus) * mul;
}

// ---- 変な音問題 ----
export const FX = { fast: { label: '早回し', rate: 1.5 }, slow: { label: 'スロー', rate: 0.7 }, reverse: { label: '逆再生', rate: 1 } };
export const FX_BONUS = 1;
export const FX_RATE = 0.25; // 「ときどき」で変な音になる割合

/**
 * この問題を変な音にするか
 * @param setting 'off' | 'some'（ときどき） | 'always'（毎回）
 * @returns 'fast' | 'slow' | 'reverse' | null
 */
export function pickFx(setting, rng) {
  if (!setting || setting === 'off') return null;
  const roll = rng();
  if (setting === 'some' && roll >= FX_RATE) return null;
  const kinds = Object.keys(FX);
  return kinds[Math.floor(rng() * kinds.length)];
}

export function totals(players, events) {
  const t = Object.fromEntries(players.map((p) => [p.id, 0]));
  for (const e of events) if (e.playerId in t) t[e.playerId] += e.delta;
  return t;
}

export function ranking(players, events) {
  const t = totals(players, events);
  return [...players].map((p) => ({ ...p, score: t[p.id] })).sort((a, b) => b.score - a.score);
}
