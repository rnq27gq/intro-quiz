// 知名度の精査: 根拠が弱い曲（ジャンル別の年別ヒッツ・2010年代○○ベスト・最近の邦楽ヒッツ）を、
// Apple Music のアーティストページ「トップソング」（Apple Music での人気順）で確かめる。
// 結果は tools/popularity.json に書き、import-applemusic.mjs が「普段の出題に入れるか」に使う。
// 使い方: node tools/check-popularity.mjs   （プロキシ環境の Node は NODE_USE_ENV_PROXY=1 を付ける）
//
// アニソン（tools/anime-popularity.json）: 「ライブラリに入っている」「アニソンのプレイリスト2つ以上」
//   「アーティストが普段のライブラリにいて、トップソング上位 TOP_N 曲に入っている」のどれかならアニソンモードに入れる
// 判定:
//  - そのまま残す: 年間トップソング100・紅白・年代ベスト・平成/カラオケヒッツ・2012年以前の邦楽ヒッツ・2つ以上のプレイリスト
//  - 確かめる: それ以外。「アーティストが根拠の強い曲を持つ or 邦楽ヒッツ（年別）に入っている」かつ
//              「その曲がアーティストのトップソング上位 TOP_N 曲に入っている」なら残す。満たさなければ普段の出題から外す
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalize } from '../js/match.js';
import { ARTISTS } from './src-artists.mjs';
import { NEW_ARTISTS } from './src-artists-extra.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APPLE = join(ROOT, 'tools', 'applemusic.json');
const ID_CACHE = join(ROOT, 'tools', 'artist-id-cache.json');
const TOP_CACHE = join(ROOT, 'tools', 'artist-top-cache.json');
const OUT = join(ROOT, 'tools', 'popularity.json');
const ANIME_OUT = join(ROOT, 'tools', 'anime-popularity.json');
const SONGS = join(ROOT, 'data', 'songs.json');
export const TOP_N = 10;
export const ANIME_FILL_YT = 1500000; // アニソンの年代をそろえる時に足す曲の、YouTube の再生数の下限
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = async (p, d) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return d; } };

export const isVoc = (x) => /^(voc|nico)/.test(x);
export const strongSrc = (x) => /^(top\d{4}|k\d+|90s|00s|10s|heisei|karaoke|pl20\d0)$/.test(x) || (/^y\d{4}$/.test(x) && +x.slice(1) <= 2012);
const mainArtist = (a) => normalize(String(a).split(/\s*[,×]\s*|\s+&\s+|\s+feat\.?\s+/i)[0]);
/** 曲名の比較用（版表記・括弧を落とす） */
export const baseTitle = (t) => normalize(String(t).replace(/\s*[(（\[［【<＜].*?[)）\]］】>＞]/g, '').replace(/\s+-\s+.*$/, '').replace(/\s+[-－][^-－]+[-－]?$/, '').replace(/\s*[~〜～].*?[~〜～]\s*$/, ''));

/** Apple Music のアーティストページからトップソング（人気順）を取り出す。
 * 「TopSongs」の欄を探し、その中の曲を順に集める（欄の中が items 直下の場合と items[0].tracks の場合がある） */
export function topSongsFrom(html) {
  const m = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  const j = JSON.parse(m[1]);
  let sec = null;
  (function find(o) {
    if (sec || !o || typeof o !== 'object') return;
    if (typeof o.id === 'string' && /TopSongs/.test(o.id) && Array.isArray(o.items)) { sec = o; return; }
    for (const k in o) find(o[k]);
  })(j);
  if (!sec) return [];
  const out = [];
  const seen = new Set();
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    const id = o.contentDescriptor?.kind === 'song' && o.contentDescriptor.identifiers?.storeAdamID;
    if (id && o.title && !seen.has(id)) { seen.add(id); out.push({ id, title: o.title }); }
    for (const k in o) walk(o[k]);
  })(sec.items);
  return out;
}
export const parseTopSongs = (html) => topSongsFrom(html)?.map((t) => t.title) ?? null;

async function main() {
  const apple = await readJson(APPLE, []);
  // アーティストの「存在感」: 根拠の強い曲を持つ、または邦楽ヒッツ（年別）に入っている
  const present = new Set([...ARTISTS, ...NEW_ARTISTS].flatMap(([n, y, al]) => [n, y, ...al].filter(Boolean).map(normalize)));
  for (const ap of apple) if (ap.src.some((x) => strongSrc(x) || /^y\d{4}$/.test(x))) present.add(mainArtist(ap.artist));

  const decide = {};
  const toFetch = [];
  for (const ap of apple) {
    const src = ap.src.filter((x) => !isVoc(x));
    if (!src.length) continue; // ボカロだけの曲は別扱い（もともと普段の出題に入れない）
    if (src.some(strongSrc) || new Set(src).size >= 2) continue; // そのまま残す
    if (!present.has(mainArtist(ap.artist))) { decide[ap.amId] = { keep: false, reason: 'アーティストに知名度の根拠がない' }; continue; }
    toFetch.push(ap);
  }

  // ---- アニソンモード（aniXXX / animeYYYY）: 「ライブラリに入っている」「アニソンのプレイリスト2つ以上」「アーティストのトップソング上位」のどれか ----
  const isAni = (x) => /^ani/.test(x);
  const songKey = (title, artist) => baseTitle(title) + '|' + mainArtist(artist);
  let poolKeys = new Set();
  const poolArtists = new Set(present);
  try { for (const x of JSON.parse(await readFile(SONGS, 'utf8')).songs.filter((x) => x.pool)) { poolKeys.add(songKey(x.title, x.artist)); poolArtists.add(mainArtist(x.artist)); } } catch {}
  const animeAps = apple.filter((ap) => ap.src.some(isAni));
  const aniLists = new Map();
  for (const ap of animeAps) { const k = songKey(ap.title, ap.artist); const set = aniLists.get(k) || new Set(); ap.src.filter(isAni).forEach((x) => set.add(x)); aniLists.set(k, set); }
  const animeDecide = {};
  const animeFetch = [];
  const animeFill = []; // 年代をそろえる候補（Apple Music の年代別アニメ ベストにあり、アーティストが普段のライブラリにいない曲）
  for (const ap of animeAps) {
    const k = songKey(ap.title, ap.artist);
    const libSrc = ap.src.some((x) => !/^ani(?!me\d)/.test(x) && !isVoc(x)) && decide[ap.amId]?.keep !== false;
    if (poolKeys.has(k) || libSrc) animeDecide[ap.amId] = { keep: true, reason: 'ライブラリに入っている' };
    else if (aniLists.get(k).size >= 2) animeDecide[ap.amId] = { keep: true, reason: `アニソンのプレイリスト ${aniLists.get(k).size}つ` };
    // アニソン歌手やキャラクターのユニットは自分のトップソングがアニメの曲ばかりなので、アーティストが普段のライブラリにもいる時だけトップソングで見る
    else if (poolArtists.has(mainArtist(ap.artist))) animeFetch.push(ap);
    else {
      animeDecide[ap.amId] = { keep: false, reason: 'アーティストが普段のライブラリにいない' };
      if (ap.src.some((x) => /^ani(80|90|00|10)s$/.test(x))) animeFill.push(ap);
    }
  }
  const fetchAll = [...new Map([...toFetch, ...animeFetch, ...animeFill].map((a) => [a.amId, a])).values()];

  // アーティストID（iTunes lookup、150件ずつ）
  const ids = await readJson(ID_CACHE, {});
  const need = fetchAll.map((a) => a.amId).filter((id) => !(id in ids));
  for (let i = 0; i < need.length; i += 150) {
    const chunk = need.slice(i, i + 150);
    const res = await fetch(`https://itunes.apple.com/lookup?id=${chunk.join(',')}&country=JP`);
    if (!res.ok) throw new Error('lookup ' + res.status);
    for (const id of chunk) ids[id] = null;
    for (const r of (await res.json()).results) if (r.wrapperType === 'track') ids[String(r.trackId)] = r.artistId;
    console.log(`artistId ${Math.min(i + 150, need.length)}/${need.length}`);
    await sleep(3500);
  }
  await writeFile(ID_CACHE, JSON.stringify(ids));

  // トップソング（アーティストページ）
  const tops = await readJson(TOP_CACHE, {});
  const artistIds = [...new Set(fetchAll.map((a) => ids[a.amId]).filter(Boolean))].filter((id) => !(id in tops));
  let done = 0;
  for (const id of artistIds) {
    try {
      const res = await fetch(`https://music.apple.com/jp/artist/${id}`);
      tops[id] = res.ok ? parseTopSongs(await res.text()) : null;
    } catch { tops[id] = null; }
    if (++done % 25 === 0) { console.log(`top songs ${done}/${artistIds.length}`); await writeFile(TOP_CACHE, JSON.stringify(tops)); }
    await sleep(1200);
  }
  await writeFile(TOP_CACHE, JSON.stringify(tops));

  const rankOf = (ap) => {
    const top = tops[ids[ap.amId]];
    if (!top || !top.length) return null;
    const t = baseTitle(ap.title);
    return top.findIndex((x) => { const b = baseTitle(x); return b === t || (t.length >= 3 && (b.startsWith(t) || t.startsWith(b))); });
  };
  for (const ap of animeFetch) {
    const rank = rankOf(ap);
    animeDecide[ap.amId] = rank === null ? { keep: false, reason: 'トップソングを取れなかった' }
      : rank >= 0 && rank < TOP_N ? { keep: true, reason: `アーティストのトップソング ${rank + 1}位` }
      : { keep: false, reason: rank >= 0 ? `トップソング ${rank + 1}位（${TOP_N}位より下）` : 'トップソングに入っていない' };
  }
  // 2020年代は特に有名な曲（年間トップソング100・紅白）だけ
  const strongKeys = new Set(apple.filter((a) => a.src.some((x) => /^(top20\d\d|k\d+)$/.test(x))).map((a) => songKey(a.title, a.artist)));
  for (const ap of animeAps) {
    if (animeDecide[ap.amId]?.keep && ap.year >= 2020 && !strongKeys.has(songKey(ap.title, ap.artist))) animeDecide[ap.amId] = { keep: false, reason: '2020年代は特に有名な曲（年間トップソング100・紅白）だけ' };
  }
  // 中間の年代（1990〜2010年代）の曲数をそろえる: 足りない年代を、Apple Music の年代別アニメ ベストで
  // アーティストのトップソング1位の曲から、プレイリストの並び順に補う
  const decOf = (ap) => { const m = ap.src.map((x) => x.match(/^ani(80|90|00|10)s$/)).find(Boolean); return m ? { 80: 1980, 90: 1990, '00': 2000, 10: 2010 }[m[1]] : Math.floor(ap.year / 10) * 10; };
  const count = {};
  const keptKeys = new Set();
  for (const ap of animeAps) {
    if (!animeDecide[ap.amId]?.keep) continue;
    const k = songKey(ap.title, ap.artist);
    if (keptKeys.has(k)) continue;
    keptKeys.add(k);
    count[decOf(ap)] = (count[decOf(ap)] || 0) + 1;
  }
  const MID = [1990, 2000, 2010];
  const target = Math.max(...MID.map((d) => count[d] || 0));
  const order = new Map((await readFile(join(ROOT, 'tools', 'src-applemusic.tsv'), 'utf8')).trim().split(/\r?\n/).map((l, i) => [l.split('\t').slice(0, 2).join('\t'), i]));
  const pos = (ap) => Math.min(...ap.src.map((x) => order.get(`${x}\t${ap.amId}`) ?? Infinity));
  // 補う候補は YouTube の再生数（tools/fetch-youtube-anime.mjs → tools/anime-youtube.json）が ANIME_FILL_YT 以上の曲だけ（マイナーな曲を入れない）
  const fillCands = animeFill.filter((a) => rankOf(a) === 0 && MID.includes(decOf(a)) && (count[decOf(a)] || 0) < target);
  await writeFile(join(ROOT, 'tools', 'anime-fill-candidates.json'), JSON.stringify(fillCands.map((a) => ({ amId: a.amId, title: a.title, artist: a.artist })), null, 1));
  const yt = await readJson(join(ROOT, 'tools', 'anime-youtube.json'), {});
  for (const ap of fillCands.filter((a) => (yt[a.amId]?.views || 0) >= ANIME_FILL_YT).sort((a, b) => pos(a) - pos(b))) {
    const d = decOf(ap);
    const k = songKey(ap.title, ap.artist);
    if (!MID.includes(d) || (count[d] || 0) >= target || keptKeys.has(k)) continue;
    keptKeys.add(k);
    count[d] = (count[d] || 0) + 1;
    animeDecide[ap.amId] = { keep: true, reason: `${d}年代を補う（アーティストのトップソング1位）` };
  }
  console.log('アニソンの年代別', JSON.stringify(count), '（そろえる目安', target, '曲）');
  await writeFile(ANIME_OUT, JSON.stringify(animeDecide, null, 1));
  const aKept = Object.values(animeDecide).filter((d) => d.keep).length;
  console.log(`アニソン ${Object.keys(animeDecide).length}曲: 残す ${aKept} / 外す ${Object.keys(animeDecide).length - aKept}`);

  for (const ap of toFetch) {
    const top = tops[ids[ap.amId]];
    if (!top || !top.length) { decide[ap.amId] = { keep: false, reason: 'トップソングを取れなかった' }; continue; }
    const t = baseTitle(ap.title);
    const rank = top.findIndex((x) => { const b = baseTitle(x); return b === t || (t.length >= 3 && (b.startsWith(t) || t.startsWith(b))); });
    decide[ap.amId] = rank >= 0 && rank < TOP_N
      ? { keep: true, reason: `アーティストのトップソング ${rank + 1}位` }
      : { keep: false, reason: rank >= 0 ? `トップソング ${rank + 1}位（${TOP_N}位より下）` : 'トップソングに入っていない' };
  }
  await writeFile(OUT, JSON.stringify(decide, null, 1));
  const kept = Object.values(decide).filter((d) => d.keep).length;
  console.log(`確かめた ${Object.keys(decide).length}曲: 残す ${kept} / 外す ${Object.keys(decide).length - kept}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
