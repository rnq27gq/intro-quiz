// 曲マスタ（手書き）→ iTunes Search API で試聴URLを解決 → data/songs.json
// 使い方: node tools/build-songs.mjs        （キャッシュ済みはスキップ）
//         node tools/build-songs.mjs --retry （失敗分だけ再検索）
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ARTISTS } from './src-artists.mjs';
import { HITS_2026 } from './src-hits2026.mjs';
import { normalize, isMatch } from '../js/match.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'tools', 'itunes-cache.json');
const OUT = join(ROOT, 'data', 'songs.json');
const RETRY = process.argv.includes('--retry');
const OFFLINE = process.argv.includes('--offline'); // キャッシュだけで出力（確認用）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 曲リスト組み立て（重複は統合） ----
const songs = new Map();
const keyOf = (artist, title) => normalize(artist.split(',')[0]) + '|' + normalize(title);

const artists = [];
for (const [name, yomi, aliases, genre, list] of ARTISTS) {
  const ids = [];
  for (const [title, titleYomi, year, titleAliases = []] of list) {
    const key = keyOf(name, title);
    if (!songs.has(key)) {
      songs.set(key, { id: '', title, titleYomi: titleYomi || '', titleAliases, artist: name, artistYomi: yomi, artistAliases: aliases, genre, year, pool: true, hit2026: false });
    }
    ids.push(key);
  }
  artists.push({ name, yomi, genre, keys: ids });
}
for (const [title, titleYomi, artist, artistYomi, artistAliases, year, titleAliases = []] of HITS_2026) {
  const key = keyOf(artist, title);
  const s = songs.get(key);
  if (s) s.hit2026 = true;
  else songs.set(key, { id: '', title, titleYomi: titleYomi || '', titleAliases, artist, artistYomi, artistAliases, genre: '2026ヒット', year, pool: false, hit2026: true });
}

// ---- iTunes 解決 ----
let cache = {};
try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch {}

const BAD = /(instrumental|inst\.|karaoke|カラオケ|off vocal|オフボーカル|live|ライブ|remix|acoustic|demo|tv size|tv ver|short ver|music box|first take|オルゴール|cover)/i;

async function search(term) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=JP&entity=song&limit=25`;
  for (let i = 0; i < 4; i++) {
    const res = await fetch(url);
    if (res.ok) return (await res.json()).results || [];
    await sleep(15000 * (i + 1)); // 403/429 = レート制限
  }
  throw new Error('iTunes API failed: ' + term);
}

function pick(results, s) {
  const artistC = [s.artist, s.artistYomi, ...s.artistAliases, ...s.artist.split(/,\s*/)];
  const ok = results.filter((r) => r.previewUrl && !BAD.test(r.trackName) && (
    artistC.some((a) => normalize(r.artistName).includes(normalize(a))) || isMatch(r.artistName, artistC)
  ));
  const nt = normalize(s.title);
  const exact = ok.find((r) => normalize(r.trackName) === nt);
  if (exact) return exact;
  const start = ok.find((r) => normalize(r.trackName).startsWith(nt) || isMatch(r.trackName, [s.title, s.titleYomi, ...s.titleAliases]));
  return start || null;
}

const list = [...songs.entries()];
let done = 0, fail = [];
for (const [key, s] of list) {
  done++;
  const c = cache[key];
  if (c && (c.preview || !RETRY)) continue;
  if (OFFLINE) continue;
  const mainArtist = s.artist.split(',')[0];
  let r = pick(await search(`${mainArtist} ${s.title}`), s);
  await sleep(3200);
  if (!r) { r = pick(await search(s.title), s); await sleep(3200); }
  cache[key] = r ? { preview: r.previewUrl, artwork: r.artworkUrl100.replace('100x100', '300x300'), itTitle: r.trackName, itArtist: r.artistName } : { preview: null };
  console.log(`${done}/${list.length} ${r ? 'OK ' : 'NG '} ${s.artist} / ${s.title}${r ? '  → ' + r.trackName + ' / ' + r.artistName : ''}`);
  await writeFile(CACHE, JSON.stringify(cache, null, 1));
}

// ---- 出力 ----
function stableId(key) {
  let h = 0x811c9dc5;
  for (const ch of key) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return 's' + h.toString(36);
}
const out = [];
let n = 0;
for (const [key, s] of list) {
  const c = cache[key];
  if (!c?.preview) { fail.push(`${s.artist} / ${s.title}`); continue; }
  if (!s.titleYomi && !/^[぀-ヿー\s]+$/.test(s.title)) console.warn('読みなし(カナ以外):', s.title);
  s.id = stableId(key); // データを作り直しても変わらないID（「知らない曲」記録用）
  n++;
  out.push({ ...s, preview: c.preview, artwork: c.artwork, key });
}
const idByKey = Object.fromEntries(out.map((s) => [s.key, s.id]));
const artistsOut = artists
  .map((a) => ({ name: a.name, yomi: a.yomi, genre: a.genre, songIds: a.keys.map((k) => idByKey[k]).filter(Boolean) }))
  .filter((a) => a.songIds.length >= 2);
for (const s of out) delete s.key;

await writeFile(OUT, JSON.stringify({ builtAt: new Date().toISOString(), artists: artistsOut, songs: out }, null, 0));
console.log(`\n出力: ${out.length}曲 / アーティスト${artistsOut.length}組 / 2026ヒット${out.filter((s) => s.hit2026).length}曲`);
if (fail.length) console.log(`\n解決失敗 ${fail.length}件:\n` + fail.join('\n'));
