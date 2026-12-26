// 曲マスタ → data/songs.json
//  1. 手書き（src-artists / src-artists-extra / src-hits2026）: iTunes Search API で試聴URLを解決
//  2. Apple Music プレイリスト由来（tools/applemusic.json。先に import-applemusic.mjs を実行）を統合
// 使い方: node tools/build-songs.mjs        （キャッシュ済みはスキップ）
//         node tools/build-songs.mjs --retry （失敗分だけ再検索）
import { EN_TITLE_YOMI } from './title-yomi-en.mjs';
import { EN_ARTIST_YOMI } from './artist-yomi-en.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ARTISTS } from './src-artists.mjs';
import { HITS_2026 } from './src-hits2026.mjs';
import { EXTRA_SONGS, NEW_ARTISTS } from './src-artists-extra.mjs';
import { normalize, isMatch } from '../js/match.js';
import kuromoji from 'kuromoji';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'tools', 'itunes-cache.json');
const OUT = join(ROOT, 'data', 'songs.json');
const RETRY = process.argv.includes('--retry');
const OFFLINE = process.argv.includes('--offline'); // キャッシュだけで出力（確認用）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 曲リスト組み立て（重複は統合） ----
const songs = new Map();
const keyOf = (artist, title) => normalize(artist.split(',')[0]) + '|' + normalize(title);
// Apple Music 側は「A & B」表記が多いので、先頭アーティストのキーでも照合する
const mainArtist = (a) => a.split(/\s*[,×]\s*|\s+&\s+/)[0];
const appleKeys = (a) => [keyOf(a.artist, a.title), keyOf(mainArtist(a.artist), a.title)];

// 手書き: 既存アーティストに追加曲を足し、新規アーティストを加える
const ALL_ARTISTS = [...ARTISTS, ...NEW_ARTISTS].map(([n, y, al, g, list]) => [n, y, al, g, [...list, ...(EXTRA_SONGS[n] || [])]]);
const unknownExtra = Object.keys(EXTRA_SONGS).filter((n) => !ALL_ARTISTS.some((a) => a[0] === n));
if (unknownExtra.length) throw new Error('EXTRA_SONGS のアーティスト名が不一致: ' + unknownExtra.join(', '));

// Apple Music 由来（試聴URL取得済み）
let apple = [];
try { apple = JSON.parse(await readFile(join(ROOT, 'tools', 'applemusic.json'), 'utf8')); } catch { console.warn('applemusic.json なし（import-applemusic.mjs 未実行）'); }
const appleByKey = new Map(apple.flatMap((a) => appleKeys(a).map((k) => [k, a])));

const artists = [];
for (const [name, yomi, aliases, genre, list] of ALL_ARTISTS) {
  const ids = [];
  for (const [title, titleYomi, year, titleAliases = []] of list) {
    const key = keyOf(name, title);
    if (!songs.has(key)) {
      songs.set(key, { id: '', title, titleYomi: titleYomi || '', titleAliases, artist: name, artistYomi: yomi, artistAliases: aliases, genre, year, pool: true, hit2026: false });
    }
    ids.push(key);
  }
  artists.push({ name, yomi, aliases, genre, keys: ids });
}
for (const [title, titleYomi, artist, artistYomi, artistAliases, year, titleAliases = []] of HITS_2026) {
  const key = keyOf(artist, title);
  const s = songs.get(key);
  // Billboard JAPAN 年間チャート曲は通常の出題対象に（「最新ヒット」は Apple Music 年間トップ100で決める）
  if (!s) songs.set(key, { id: '', title, titleYomi: titleYomi || '', titleAliases, artist, artistYomi, artistAliases, genre: 'J-POP', year, pool: true, hit2026: false });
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
  const ap = appleByKey.get(key);
  if (ap) { cache[key] = { preview: ap.preview, artwork: ap.artwork, itTitle: ap.title, itArtist: ap.artist }; continue; }
  if (OFFLINE) continue;
  const mainArtist = s.artist.split(',')[0];
  let r = pick(await search(`${mainArtist} ${s.title}`), s);
  await sleep(3200);
  if (!r) { r = pick(await search(s.title), s); await sleep(3200); }
  cache[key] = r ? { preview: r.previewUrl, artwork: r.artworkUrl100.replace('100x100', '300x300'), itTitle: r.trackName, itArtist: r.artistName } : { preview: null };
  console.log(`${done}/${list.length} ${r ? 'OK ' : 'NG '} ${s.artist} / ${s.title}${r ? '  → ' + r.trackName + ' / ' + r.artistName : ''}`);
  await writeFile(CACHE, JSON.stringify(cache, null, 1));
}

await writeFile(CACHE, JSON.stringify(cache, null, 1));

// ---- Apple Music 由来の統合 ----
// 既存アーティストの曲ならそのアーティストに所属、そうでなければ新規（3曲以上で選択肢に出す）
const artistIndex = new Map();
for (const a of artists) for (const n of [a.name, a.yomi, ...a.aliases]) if (n) artistIndex.set(normalize(n), a);
const appleGroups = new Map();
// ボカロだけの曲は、同じ曲名の別バージョン（歌ってみた等）を1曲にまとめる（先に出てきた方を残す）
const vocTitles = new Set();
let nicheSkipped = 0;
let appleAdded = 0, appleDup = 0;
for (const ap of apple) {
  const [key, key2] = appleKeys(ap);
  // 表記違いの同じアーティスト（「レディー・ガガ」と「Lady Gaga」など）は、読みで見つけた側の名前でも重複を確かめる
  const owner0 = artistIndex.get(normalize(ap.artist)) || artistIndex.get(normalize(mainArtist(ap.artist)));
  const exist = songs.get(key) || songs.get(key2) || (owner0 && songs.get(keyOf(owner0.name, ap.title)));
  if (exist) { // 手書き・ほかの版と重複: 年間トップ100入りなら最新ヒット扱いに、紅白で歌われた年はまとめる
    if (ap.latest) exist.hit2026 = true;
    if (ap.kohaku?.length) exist.kohaku = [...new Set([...(exist.kohaku || []), ...ap.kohaku])].sort();
    if (ap.vocaloid) exist.vocaloid = true;
    if (ap.anime) exist.anime = true;
    if (ap.classic || ap.latest) exist.pool = true;
    appleDup++;
    continue;
  }
  // 知名度の精査で外した曲（tools/popularity.json）は出力しない（ボカロとしても入っている曲は除く）
  if (ap.niche && !ap.vocaloid && !ap.anime) { nicheSkipped++; continue; }
  if (!ap.classic && !ap.latest && !ap.vocaloid && !ap.anime) { nicheSkipped++; continue; } // アニソンのプレイリストだけで知名度の根拠がない曲など
  if (ap.vocaloid && !ap.classic && !ap.latest) {
    const t = normalize(ap.title);
    if (vocTitles.has(t)) { appleDup++; continue; }
    vocTitles.add(t);
  }
  const main = mainArtist(ap.artist);
  const owner = artistIndex.get(normalize(ap.artist)) || artistIndex.get(normalize(main));
  const s = {
    id: '', title: ap.title, titleYomi: ap.titleYomi, titleAliases: ap.titleAliases,
    artist: owner ? owner.name : ap.artist, artistYomi: owner ? owner.yomi : ap.artistYomi,
    artistAliases: owner ? owner.aliases : ap.artistAliases, genre: owner ? owner.genre : ap.genre,
    year: ap.year, yearApprox: ap.yearApprox || undefined, pool: !!(ap.classic || ap.latest), hit2026: !!ap.latest,
    vocaloid: ap.vocaloid || undefined,
    anime: ap.anime || undefined,
    kohaku: ap.kohaku?.length ? ap.kohaku : undefined,
  };
  songs.set(key, s);
  cache[key] = { preview: ap.preview, artwork: ap.artwork };
  if (owner) owner.keys.push(key);
  else {
    const g = appleGroups.get(normalize(ap.artist)) || { name: ap.artist, yomi: ap.artistYomi, aliases: ap.artistAliases, genres: [], keys: [] };
    g.genres.push(ap.genre);
    g.keys.push(key);
    appleGroups.set(normalize(ap.artist), g);
  }
  appleAdded++;
}
for (const g of appleGroups.values()) {
  if (g.keys.length < 3) continue;
  const genre = Object.entries(g.genres.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1])[0][0];
  artists.push({ name: g.name, yomi: g.yomi, aliases: g.aliases, genre, keys: g.keys });
}
console.log(`Apple Music 由来: 追加 ${appleAdded}曲 / 手書きと重複 ${appleDup}曲 / 知名度の精査で外した ${nicheSkipped}曲`);
const list2 = [...songs.entries()];

// ---- 出力 ----
function stableId(key) {
  let h = 0x811c9dc5;
  for (const ch of key) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return 's' + h.toString(36);
}
// ---- 漢字の別名（「HANABI」に「花火」と答えても正解にする） ----
// kuromoji の辞書（IPADIC）を読みから逆に引き、曲名の読みと同じ読みの普通名詞を別名に足す（よく使われる順に最大3つ）
const kanjiByReading = await (async () => {
  const tk = await new Promise((res, rej) => kuromoji.builder({ dicPath: join(ROOT, 'node_modules', 'kuromoji', 'dict') }).build((e, t) => (e ? rej(e) : res(t))));
  const tid = tk.token_info_dictionary;
  const map = new Map();
  let empty = 0;
  for (let id = 0; id < tid.dictionary.buffer.length; id += 10) { // 1項目 10バイト（左ID・右ID・コスト・素性の位置）
    const f = tid.getFeatures(String(id));
    if (!f) { if (++empty > 100) break; continue; }
    empty = 0;
    const [surface, pos, pos2, , , , , , reading] = f.split(',');
    if (pos !== '名詞' || pos2 === '固有名詞' || !/[一-鿿]/.test(surface) || !reading || reading === '*') continue;
    const cost = tid.dictionary.getShort(id + 4);
    if (!map.has(reading)) map.set(reading, new Map());
    const m = map.get(reading);
    if (!m.has(surface) || m.get(surface) > cost) m.set(surface, cost);
  }
  return map;
})();
function kanjiAliases(s) {
  // 読みは長音「ー」も含めて完全一致で引く（normalize は「ー」を消すので「ハニー」が「埴(ハニ)」に当たってしまう）
  const reading = String(s.titleYomi || s.title).replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/[\s　]/g, '');
  if (!/^[ァ-ヺー]+$/.test(reading)) return [];
  const m = kanjiByReading.get(reading);
  if (!m) return [];
  const have = new Set([s.title, ...(s.titleAliases || [])].map(normalize));
  return [...m.entries()].sort((a, b) => a[1] - b[1]).map(([w]) => w).filter((w) => !have.has(normalize(w))).slice(0, 3);
}
let kanjiAdded = 0;

const out = [];
let n = 0;
for (const [key, s] of list2) {
  const c = cache[key];
  if (!c?.preview) { fail.push(`${s.artist} / ${s.title}`); continue; }
  if (s.genre === 'アニソン' && (s.pool || s.vocaloid)) s.anime = true; // Apple Music のジャンルが「アニメ」の曲もアニソン
  const enYomi = !s.titleYomi && EN_TITLE_YOMI[s.title];
  if (enYomi) s.titleYomi = enYomi; // 英字の曲名のカナ読み（「スピカ」で SPiCa を正解に）
  if (!s.artistYomi && EN_ARTIST_YOMI[s.artist]) s.artistYomi = EN_ARTIST_YOMI[s.artist]; // 英字のアーティスト名のカナ読み
  if (!s.titleYomi && !/^[぀-ヿー\s]+$/.test(s.title)) console.warn('読みなし(カナ以外):', s.title);
  s.id = stableId(key); // データを作り直しても変わらないID（「知らない曲」記録用）
  n++;
  const ka = enYomi ? [] : kanjiAliases(s); // 英語のカナ読みからは漢字の別名を作らない（EYE→アイ→愛 にしない）
  if (ka.length) { s.titleAliases = [...(s.titleAliases || []), ...ka]; kanjiAdded++; }
  out.push({ ...s, preview: c.preview, artwork: c.artwork, key });
}
const idByKey = Object.fromEntries(out.map((s) => [s.key, s.id]));
const artistsOut = artists
  .map((a) => ({ name: a.name, yomi: a.yomi || EN_ARTIST_YOMI[a.name] || '', genre: a.genre, songIds: a.keys.map((k) => idByKey[k]).filter(Boolean) }))
  .filter((a) => a.songIds.length >= 2);
for (const s of out) delete s.key;

await writeFile(OUT, JSON.stringify({ builtAt: new Date().toISOString(), artists: artistsOut, songs: out }, null, 0));
console.log(`漢字の別名を足した曲: ${kanjiAdded}曲`);
console.log(`\n出力: ${out.length}曲 / アーティスト${artistsOut.length}組 / 最新ヒット${out.filter((s) => s.hit2026).length}曲`);
if (fail.length) console.log(`\n解決失敗 ${fail.length}件:\n` + fail.join('\n'));
