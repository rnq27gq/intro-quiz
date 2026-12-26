// Apple Music プレイリスト由来の曲（tools/src-applemusic.tsv）を取り込み、
// iTunes lookup（ID一括）で試聴URL等を取得し、kuromoji で読みを付けて tools/applemusic.json に出力する。
// 使い方: node tools/import-applemusic.mjs [--review]
//   --review: 読みの一覧を表示（誤読は tools/yomi-overrides.mjs に追記して再実行）
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import kuromoji from 'kuromoji';
import { TITLE_FIX, TITLE_YOMI, ARTIST_YOMI, ARTIST_ALIASES, ARTIST_FIX, SKIP_IDS } from './yomi-overrides.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'tools', 'src-applemusic.tsv');
const CACHE = join(ROOT, 'tools', 'applemusic-lookup-cache.json');
const OUT = join(ROOT, 'tools', 'applemusic.json');
const REVIEW = process.argv.includes('--review');
// 知名度の精査結果（tools/check-popularity.mjs が作る）。keep: false の曲は普段の出題に入れない
let POPULARITY = {};
try { POPULARITY = JSON.parse(await readFile(join(ROOT, 'tools', 'popularity.json'), 'utf8')); } catch {}
// アニソンモードに入れるか（tools/check-popularity.mjs が書く）
let ANIME_POP = {};
try { ANIME_POP = JSON.parse(await readFile(join(ROOT, 'tools', 'anime-popularity.json'), 'utf8')); } catch {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 定番（年代不問）と最新（Apple Music「2026年トップソング100：日本」）の区分
export const CLASSIC_SRC = ['90s', '00s', '10s', 'heisei', 'karaoke', 'pl2000', 'pl2010', 'pl2020'];
export const LATEST_SRC = ['top2026'];
const DECADE = { ani80s: 1980, ani90s: 1990, ani00s: 2000, ani10s: 2010, '90s': 1990, '00s': 2000, '10s': 2010, pl2000: 2000, pl2010: 2010, pl2020: 2020, drama10s: 2010, idol10s: 2010, love10s: 2010, movie10s: 2010 };
// 年別プレイリスト（tools/applemusic-playlists.mjs）: yYYYY =「邦楽 ヒッツ：YYYY年」、topYYYY =「YYYY年トップソング100：日本」
// ジャンル別の年別ヒッツ: rockYYYY / animeYYYY / hiphopYYYY。紅白: kNN（第NN回 = 1949+NN 年）
const hitYearOf = (src) => { const m = src.match(/^(?:y|rock|anime|hiphop|nico)(\d{4})$/); return m ? +m[1] : 0; };
const isVoc = (src) => /^(voc|nico)/.test(src); // ボカロ（追加オプションで入れた時だけ出題。定番・最新には入れない）。nicoYYYY = ニコニコ動画で100万再生以上・YYYY年投稿
const kohakuYearOf = (src) => (/^k\d+$/.test(src) ? 1949 + +src.slice(1) : 0);
export const isAnime = (src) => /^ani/.test(src); // アニソン（animeYYYY = アニメ ヒッツ年別、aniXXX = アニソンのベスト・プレイリスト）
const isAniOnly = (src) => /^ani(?!me\d)/.test(src); // アニソンモード用だけのプレイリスト（普段の出題には入れない）
const isClassic = (src) => !isVoc(src) && !isAniOnly(src) && (CLASSIC_SRC.includes(src) || src in DECADE || !!hitYearOf(src) || !!kohakuYearOf(src) || (/^top\d{4}$/.test(src) && !LATEST_SRC.includes(src)));

/** 表示用に曲名を整える（feat・リマスター・英訳サフィックス等を除去） */
export function cleanTitle(t) {
  const c = t
    .replace(/\s*[\(（\[<＜][^\)）\]>＞]*(remaster|feat|ver|version|mix|edit|single|bonus|prod\.|vs\.|&|『|主題歌|オリジナル|ヴァージョン|バージョン|日本語歌|リミックス|セルフカバー|独唱|with )[^\)）\]>＞]*[\)）\]>＞]/gi, '')
    .replace(/\s+(album mix|original duet version)$/i, '')
    .replace(/\s+-\s*(original version|[A-Za-z][A-Za-z0-9 '’.,!?&-]*)\s*-?$/i, '')
    .replace(/\s+\d{2}ver\.$/i, '')
    .replace(/\s+feat\..*$/i, '')
    .trim()
    // 「(feat. 初音ミク(CV:…))」のような二重かっこで閉じかっこだけ残ったものを消す
    .replace(/\s*[\)）]+$/, (m, i, all) => ((all.match(/[\(（]/g) || []).length < (all.match(/[\)）]/g) || []).length ? '' : m));
  return TITLE_FIX[c] ?? c;
}
const cleanArtist = (a) => a.replace(/\s*\(.*?\)\s*/g, ' ').trim();
// ボカロ曲の名義から歌声（初音ミク等）と feat. 以降を外し、ボカロPの名前にそろえる（「DECO*27 & 初音ミク」→「DECO*27」）
const VOICE = /^(初音ミク|鏡音リン|鏡音レン|巡音ルカ|重音テト|GUMI|IA|可不|音街ウナ|猫村いろは|雨衣|結月ゆかり|v flower|flower|KAITO|MEIKO|神威がくぽ|星界|裏命|知声|ずんだもん|足立レイ|歌愛ユキ)$/i;
export function vocaArtist(a) {
  const parts = a.replace(/\s+(feat|ft)\.?\s*.*$/i, '').split(/\s*(?:,|&|、)\s*/).map((x) => x.trim()).filter((x) => x && !VOICE.test(x));
  return parts.join(' & ') || a;
}

const tokenizer = await new Promise((res, rej) =>
  kuromoji.builder({ dicPath: join(ROOT, 'node_modules', 'kuromoji', 'dict') }).build((e, t) => (e ? rej(e) : res(t))));

/** 読み（カタカナ）。英字のみ・読み不要なら '' */
function yomi(text) {
  if (!/[぀-ヿ一-鿿]/.test(text)) return '';
  if (!/[一-鿿]/.test(text) && !/[a-z]/i.test(text)) return ''; // かなだけなら表記で足りる
  return tokenizer.tokenize(text).map((t) => (t.reading && t.reading !== '*' ? t.reading : t.surface_form)).join('').replace(/\s+/g, '');
}

function mapGenre(g, src) {
  if (!g) return 'J-POP';
  if (/anime|アニメ/i.test(g)) return 'アニソン';
  if (/rock|alternative|ロック|オルタナ/i.test(g)) return 'ロック';
  if (/hip-hop|rap|ヒップホップ/i.test(g)) return 'ヒップホップ';
  if (/r&b|soul/i.test(g)) return 'R&B';
  if (/dance|electronic|ダンス|エレクトロ/i.test(g)) return 'ダンス';
  if (/kayokyoku|歌謡/i.test(g)) return '歌謡曲';
  if (/enka|演歌/i.test(g)) return '演歌';
  if (/k-pop/i.test(g)) return 'K-POP';
  if (/idol|アイドル/i.test(g)) return 'アイドル';
  if (/children|童謡|キッズ/i.test(g)) return 'キッズ';
  return 'J-POP';
}

// ---- 読み込み ----
const rows = (await readFile(SRC, 'utf8')).trim().split(/\r?\n/).map((l) => l.split('\t'));
const byId = new Map();
for (const [src, id, title, artist] of rows) {
  if (SKIP_IDS.includes(id)) continue;
  if (!byId.has(id)) byId.set(id, { id, rawTitle: title, rawArtist: artist, src: [] });
  byId.get(id).src.push(src);
}

// ---- iTunes lookup（150件ずつ） ----
let cache = {};
try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch {}
const need = [...byId.keys()].filter((id) => !(id in cache));
for (let i = 0; i < need.length; i += 150) {
  const ids = need.slice(i, i + 150);
  const res = await fetch(`https://itunes.apple.com/lookup?id=${ids.join(',')}&country=JP&entity=song`);
  if (!res.ok) throw new Error('lookup failed ' + res.status);
  const json = await res.json();
  for (const id of ids) cache[id] = null;
  for (const r of json.results) {
    if (r.wrapperType !== 'track') continue;
    cache[String(r.trackId)] = { preview: r.previewUrl || null, artwork: r.artworkUrl100?.replace('100x100', '300x300'), releaseDate: r.releaseDate, genre: r.primaryGenreName, trackName: r.trackName, artistName: r.artistName };
  }
  console.log(`lookup ${Math.min(i + 150, need.length)}/${need.length}`);
  await sleep(3500);
}
await writeFile(CACHE, JSON.stringify(cache, null, 1));

// ---- 出力 ----
const out = [];
const miss = [];
for (const s of byId.values()) {
  const c = cache[s.id];
  if (!c?.preview) { miss.push(`${s.rawTitle} / ${s.rawArtist}`); continue; }
  const title = cleanTitle(s.rawTitle);
  const artist = s.src.every(isVoc) ? vocaArtist(cleanArtist(s.rawArtist)) : cleanArtist(s.rawArtist);
  let year = c.releaseDate ? +c.releaseDate.slice(0, 4) : 0;
  const dec = s.src.map((x) => DECADE[x]).find(Boolean);
  let yearApprox = false;
  if (dec && !(year >= dec && year < dec + 10)) { year = dec + 5; yearApprox = true; } // リマスター等で年がずれている
  // 年別ヒッツはその年のヒット。発売日がヒット年より後（リマスター・ベスト盤）や大きく前なら、ヒット年にする
  const hit = Math.min(...s.src.map(hitYearOf).filter(Boolean));
  if (Number.isFinite(hit) && !(year >= hit - 2 && year <= hit)) { year = hit; yearApprox = false; }
  const niche = POPULARITY[s.id]?.keep === false;
  const classic = !niche && s.src.some(isClassic);
  out.push({
    amId: s.id, title, titleYomi: TITLE_YOMI[title] ?? yomi(title), titleAliases: [],
    artist: ARTIST_FIX[artist] ?? artist, artistYomi: ARTIST_YOMI[artist] ?? yomi(artist), artistAliases: ARTIST_ALIASES[artist] || [],
    genre: s.src.every(isVoc) ? 'ボカロ' : mapGenre(c.genre, s.src), year, yearApprox, classic, latest: s.src.some((x) => LATEST_SRC.includes(x)), src: s.src,
    vocaloid: s.src.some(isVoc),
    anime: (s.src.some(isAnime) && ANIME_POP[s.id]?.keep) || undefined,
    niche: niche || undefined,
    kohaku: [...new Set(s.src.map(kohakuYearOf).filter(Boolean))].sort(),
    preview: c.preview, artwork: c.artwork,
  });
}
await writeFile(OUT, JSON.stringify(out, null, 1));
console.log(`出力 ${out.length}曲（定番 ${out.filter((s) => s.classic).length} / 最新 ${out.filter((s) => s.latest).length}）`);
if (miss.length) console.log(`試聴なし ${miss.length}件:\n` + miss.join('\n'));
if (REVIEW) {
  for (const s of out) console.log(`${s.title}【${s.titleYomi}】 / ${s.artist}【${s.artistYomi}】 ${s.year}${s.yearApprox ? '?' : ''} ${s.genre}`);
}
