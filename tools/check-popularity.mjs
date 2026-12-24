// 知名度の精査: 根拠が弱い曲（ジャンル別の年別ヒッツ・2010年代○○ベスト・最近の邦楽ヒッツ）を、
// Apple Music のアーティストページ「トップソング」（Apple Music での人気順）で確かめる。
// 結果は tools/popularity.json に書き、import-applemusic.mjs が「普段の出題に入れるか」に使う。
// 使い方: node tools/check-popularity.mjs   （プロキシ環境の Node は NODE_USE_ENV_PROXY=1 を付ける）
//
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
export const TOP_N = 10;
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

  // アーティストID（iTunes lookup、150件ずつ）
  const ids = await readJson(ID_CACHE, {});
  const need = toFetch.map((a) => a.amId).filter((id) => !(id in ids));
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
  const artistIds = [...new Set(toFetch.map((a) => ids[a.amId]).filter(Boolean))].filter((id) => !(id in tops));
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
