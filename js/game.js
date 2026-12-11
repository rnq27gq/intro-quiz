// 出題リスト生成・ヒント・4択・得点計算（純関数。rng を注入してテスト可能に）

export const HINT_TIMES = [8, 15, 22]; // 秒: 年代ジャンル / 頭文字+文字数 / 4択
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
export function artistChoices(db, rng, n = 8, yearMin = 0, yearMax = 0) {
  const ok = db.artists.filter((a) => a.songIds.some((id) => yearOk(byId(db, id), yearMin, yearMax)));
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

/**
 * 出題リスト生成
 * @param db {artists, songs}
 * @param opt {mode:'artist'|'hits'|'mix', count, players:[{id}], picks:{[playerId]:[artistName]}, yearMin, yearMax, exclude:Set<id>}
 * @returns [{songId, owner: playerId|null}]
 */
export function buildQuestions(db, opt, rng) {
  const { mode, count = 30, players = [], picks = {}, yearMin = 0, yearMax = 0 } = opt;
  const exclude = opt.exclude || new Set();
  const used = new Set();
  const avail = (s) => !used.has(s.id) && !exclude.has(s.id);
  // 除外しすぎて足りない時は除外を無視するためのフォールバック
  const takeFrom = (cands, n) => {
    let list = shuffle(cands.filter(avail), rng);
    if (list.length < n) list = list.concat(shuffle(cands.filter((s) => !used.has(s.id) && exclude.has(s.id)), rng));
    const got = list.slice(0, n);
    got.forEach((s) => used.add(s.id));
    return got;
  };

  if (mode === 'hits') {
    return takeFrom(db.songs.filter((s) => s.hit2026), count).map((s) => ({ songId: s.id, owner: null }));
  }

  const pool = db.songs.filter((s) => s.pool && yearOk(s, yearMin, yearMax));

  if (mode === 'mix') {
    const byDecade = {};
    for (const s of shuffle(pool, rng)) (byDecade[Math.floor(s.year / 10) * 10] ||= []).push(s);
    const decades = shuffle(Object.keys(byDecade), rng);
    const out = [];
    while (out.length < count && decades.some((d) => byDecade[d].length)) {
      for (const d of decades) {
        const s = byDecade[d].find(avail);
        if (s) { used.add(s.id); out.push(s); byDecade[d] = byDecade[d].filter((x) => x !== s); }
        if (out.length >= count) break;
      }
      if (!decades.some((d) => byDecade[d].some(avail))) break;
    }
    return shuffle(out, rng).map((s) => ({ songId: s.id, owner: null }));
  }

  // artist（得意アーティスト）モード: 全体の2/3を各プレイヤーの選択から均等に、残りを全体プールから
  const perPlayer = players.length ? Math.floor((count * 2) / 3 / players.length) : 0;
  const items = [];
  // 候補が少ない人から先に確保（同じアーティストを選んだ人同士の取り合い対策）
  const candsOf = (p) => { const names = new Set(picks[p.id] || []); return pool.filter((s) => names.has(s.artist)); };
  const order = shuffle(players, rng).map((p) => [p, candsOf(p)]).sort((a, b) => a[1].length - b[1].length);
  for (const [p, cands] of order) {
    const got = takeFrom(cands, perPlayer);
    got.forEach((s) => items.push({ songId: s.id, owner: p.id }));
  }
  takeFrom(pool, count - items.length).forEach((s) => items.push({ songId: s.id, owner: null }));
  return spreadOwners(items, rng);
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
  const cands = db.songs
    .filter((s) => s.id !== song.id && s.artist !== song.artist)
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
  if (level >= 2) out.push(`アーティスト頭文字「${[...song.artist][0]}」 / 曲名 ${[...song.title.replace(/\s/g, '')].length}文字`);
  if (level >= 3 && choices) out.push(choices.map((c, i) => `${'ABCD'[i]}. ${c}`).join('\n'));
  return out;
}

export const isDouble = (qIndex, count) => qIndex >= count - DOUBLE_LAST;

/**
 * 得点
 * kind: 'correct' | 'artist' | 'wrong'
 */
export function calcPoints({ kind, level, qIndex, count, owner, playerId, wrongPenalty }) {
  if (kind === 'wrong') return wrongPenalty ? -1 : 0;
  const mul = isDouble(qIndex, count) ? 2 : 1;
  if (kind === 'artist') return 1 * mul;
  const steal = owner && owner !== playerId ? 1 : 0;
  return (LEVEL_POINTS[Math.min(level, 3)] + steal) * mul;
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
