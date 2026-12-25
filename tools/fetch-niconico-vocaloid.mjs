// ボカロ曲を「ニコニコ動画・YouTube の再生数」で選ぶ。
//  1. ニコニコ動画 スナップショット検索API v2（公式・キー不要）で、タグ「VOCALOID」・再生数 MIN_VIEWS 以上の動画を全部取る
//  2. 元の曲（オリジナル曲）の動画だけに絞り、タグから曲名を取り出す（ニコカラ・カバー・演奏してみた・メドレー等は除く）
//  3. iTunes Search API で同じ曲名・タグにあるボカロPの曲を探し（歌ってみた等のカバーは取らない）、試聴できる曲だけ
//     tools/src-applemusic.tsv に 'nicoYYYY'（YYYY = ニコニコ動画の投稿年）として書く。元のボカロの行は入れ替える
// 使い方: node tools/fetch-niconico-vocaloid.mjs   （プロキシ環境の Node は NODE_USE_ENV_PROXY=1 を付ける）
// 結果の一覧（再生数・投稿年・見つかった曲）は tools/niconico-vocaloid.json
// 入れる基準: ニコニコ動画 NICO_VIEWS_BY_YEAR（投稿年ごと）以上 または YouTube（tools/youtube-vocaloid.json があれば）YT_VIEWS 以上
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalize } from '../js/match.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSV = join(ROOT, 'tools', 'src-applemusic.tsv');
const CACHE = join(ROOT, 'tools', 'niconico-itunes-cache.json');
const OUT = join(ROOT, 'tools', 'niconico-vocaloid.json');
export const MIN_VIEWS = 1000000; // 候補として取る下限（YouTube で基準を満たせば入る曲もここから拾う）
// ニコニコ動画の再生数の基準（投稿年ごと）。いま20代後半の人が中高生だった 2010〜2014年を手厚く
export const NICO_VIEWS_BY_YEAR = [
  [2007, 3000000], // 〜2009年: 300万回以上
  [2010, 2000000], // 2010〜2014年: 200万回以上
  [2015, 4000000], // 2015〜2020年: 400万回以上
  [2021, 5000000], // 2021年〜: 500万回以上
];
export const nicoMin = (year) => NICO_VIEWS_BY_YEAR.filter(([y]) => year >= y).at(-1)?.[1] ?? NICO_VIEWS_BY_YEAR[0][1];
export const USE_YOUTUBE = false; // YouTube の再生数は基準に使わない（2026-12 に外した。使うなら true）
export const YT_VIEWS = 10000000; // USE_YOUTUBE のとき: または YouTube（ボカロP本人のチャンネル）でこれ以上なら入れる
const YT = join(ROOT, 'tools', 'youtube-vocaloid.json'); // tools/fetch-youtube-vocaloid.mjs の結果
const FROM = '2007-08-31T00:00:00+09:00'; // 初音ミク発売日
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'intro-quiz-app';

// ボカロ（歌声）の名前は曲名でもボカロPでもない
const VOICES = /^(vocaloid|初音ミク|鏡音リン|鏡音レン|鏡音リン・レン|巡音ルカ|gumi|メグッポイド|ia|重音テト|kaito|meiko|flower|v_flower|v4flower|結月ゆかり|神威がくぽ|one|心華|fukase|mayu|音街ウナ|歌愛ユキ|初音ミクv3|初音ミクappend|鏡音|lily|蒼姫ラピス|猫村いろは|seeu|cul|ずんだもん|可不|知声|裏命|星界|v_flower|vflower|kafu|重音テトsv|初音ミクnt|初音ミクv4x|鏡音リンレン|gumi(english)?|可不\(kafu\)|星界\(sekai\)|足立レイ|小春六花|夏色花梨|花隈千冬|ia(rocks)?)$/i;
const NONORIG = /(ニコカラ|演奏してみた|歌ってみた|踊ってみた|弾いてみた|叩いてみた|メドレー|english|原創|mmd|アレンジ|remix|リミックス|ラジオ音源|カラオケ|mad|カバー|cover|utau|手描き|手書き|自己解釈|つくってみた|作ってみた|off ?vocal|on ?vocal|full ?ver|完全版|ライブ|live)/i;
const META = /オリジナル|入り$|リンク$|配信中|pv|^mv$|名曲|収録曲|文化財|歌ってみろ|絵師|動画|うp主|作者|^音楽$|ニコニコ|^ボカロ|vocaloid/i;
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const tagBase = (t) => decode(t).replace(/_/g, ' ').replace(/[（(][^（()）]*[）)]$/, '').trim();

/** ニコニコ動画の検索APIから、ボカロタグで再生数 MIN_VIEWS 以上の動画を全部 */
export async function fetchVideos() {
  const all = [];
  for (let offset = 0; ; offset += 100) {
    const q = new URLSearchParams({
      q: 'VOCALOID', targets: 'tagsExact', fields: 'contentId,title,viewCounter,startTime,tags',
      'filters[viewCounter][gte]': String(MIN_VIEWS), 'filters[startTime][gte]': FROM,
      _sort: '-viewCounter', _limit: '100', _offset: String(offset), _context: UA,
    });
    const res = await fetch(`https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search?${q}`, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error('niconico ' + res.status);
    const j = await res.json();
    all.push(...j.data);
    console.log(`ニコニコ動画 ${all.length}/${j.meta.totalCount}`);
    if (all.length >= j.meta.totalCount || !j.data.length) break;
    await sleep(1000);
  }
  return all;
}

/** 元の曲の動画だけにして、曲名の候補（タグのうちタイトルに出てくるもの・珍しい順）を付ける */
export function extractSongs(videos) {
  const freq = {};
  for (const d of videos) for (const t of new Set(d.tags.split(' '))) freq[t] = (freq[t] || 0) + 1;
  const isOrig = (d) => d.tags.split(' ').some((t) => /オリジナル曲/.test(t) || /^VOCALOID(伝説|神話|殿堂)入り$/.test(t)) || /オリジナル/.test(d.title);
  const songs = [];
  for (const d of videos) {
    const title = decode(d.title);
    if (NONORIG.test(title) || !isOrig(d)) continue;
    const nt = normalize(title);
    const tags = d.tags.split(' ').filter(Boolean);
    const cands = tags
      .map((t) => ({ t, base: tagBase(t) }))
      .filter((c) => c.base && !VOICES.test(c.base) && !META.test(c.base) && normalize(c.base) && nt.includes(normalize(c.base)))
      .sort((a, b) => (freq[a.t] - freq[b.t]) || (normalize(b.base).length - normalize(a.base).length));
    if (!cands.length) continue;
    songs.push({
      video: d.contentId, views: d.viewCounter, year: +d.startTime.slice(0, 4), title,
      names: [...new Set(cands.map((c) => c.base))], // 曲名の候補
      people: [...new Set(tags.map(tagBase).filter((t) => t && !VOICES.test(t) && !META.test(t)))], // ボカロPの候補（タグ）
    });
  }
  return songs;
}

const BAD = /(remix|mix\b|inst|instrumental|karaoke|カラオケ|off vocal|live|ライブ|acoustic|cover|カバー|歌ってみた|music box|オルゴール|piano ver)/i;
// 比べる前に版表記を落とす（「ヒバナ -Reloaded-」「〜」付き副題・feat.・括弧）
const cleanTrack = (t) => String(t).replace(/\s*[(（\[［【].*?[)）\]］】]/g, '').replace(/\s+-\s+.*$/, '').replace(/\s+[-－][^-－]+[-－]?$/, '').replace(/\s*[~〜～].*?[~〜～]?$/, '').replace(/\s+feat\..*$/i, '').trim();
// Apple Music 側の名義がタグと違うボカロP（ryo → supercell など）
// ニコニコのタグ（カタカナ表記など） → Apple Music の名義
const ALIAS = { ryo: 'supercell', ryosupercell: 'supercell', kz: 'livetune', kzlivetune: 'livetune', 'ハチ': '米津玄師', 'ナブナ': 'n-buna', 'ギガ': 'Giga', 'バルーン': 'バルーン', 'クワガタ': 'クワガタP', 'ピノキオ': 'ピノキオピー', 'ナユタン星人': 'ナユタン星人', 'じん': 'じん', 'ゆよゆっぺ': 'ゆよゆっぺ', 'トラボルタ': 'トラボルタ', 'ラマーズ': 'ラマーズP', 'ハヤシケイ': 'LIQ' };
// タグにボカロPが無い有名曲（曲名 → Apple Music の名義）
const SONG_ARTIST = { 'メルト': 'supercell', 'ワールドイズマイン': 'supercell', 'ブラック★ロックシューター': 'supercell', '恋は戦争': 'supercell' };
// 曲データのアーティストの読み（DECO*27 → デコニーナ 等）。タグのカタカナ表記と名義を突き合わせるのに使う
import { readFileSync } from 'node:fs';
const YOMI = (() => { try { const db = JSON.parse(readFileSync(join(ROOT, 'data', 'songs.json'), 'utf8')); return new Map(db.songs.map((s) => [normalize(s.artist), normalize(s.artistYomi || '')])); } catch { return new Map(); } })();
const stripP = (p) => p.replace(/(p|ｐ|ピー)$/i, '');
// 歌っている人の欄にボカロの名前（feat. 初音ミク 等）があれば元の曲とみなす（歌ってみた等の人間のカバーには付かない）
// プロセカのユニット等、ボカロPの曲を人間が歌い直した版の名義（元の曲ではないので選ばない）
const COVER_ARTIST = /(25時、ナイトコードで。|Leo\/need|MORE MORE JUMP！|Vivid BAD SQUAD|ワンダーランズ×ショウタイム)/;
const VOICE_IN_ARTIST = /(初音ミク|hatsune miku|鏡音|巡音|gumi|megpoid|\bia\b|重音テト|kaito|meiko|flower|結月ゆかり|神威がくぽ|可不|音街ウナ)/i;

/** iTunes で同じ曲名・ボカロPの曲を探す */
async function search(term, cache) {
  if (!cache[term]) {
    // 回数制限（403/429）で断られたら待ってやり直す。断られた結果は保存しない
    for (let i = 0; i < 4 && !cache[term]; i++) {
      const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=JP&entity=song&limit=50`).catch(() => null);
      if (res?.ok) cache[term] = (await res.json()).results.map((r) => ({ id: r.trackId, title: r.trackName, artist: r.artistName, preview: !!r.previewUrl }));
      else { delete cache[term]; await sleep(60000); }
    }
    await sleep(3200); // iTunes は約20回/分まで
  }
  return cache[term] || [];
}

// ボカロが歌った歌ってみた等でも、元が人間の歌手の曲（ボカロの元曲ではない）
const NOT_VOCALOID = new Set(['粉雪', '名前のない怪物']);

async function findTrack(song, cache) {
  if (song.names.some((n) => NOT_VOCALOID.has(n) || /another story/i.test(n))) return null; // 別バージョン（金曜日のおはよう -another story- 等）
  const people = song.people.map((p) => normalize(p)).filter((p) => p.length >= 2);
  const fixed = song.names.map((n) => SONG_ARTIST[n]).filter(Boolean).map(normalize);
  const names = [...new Set([...fixed, ...people.flatMap((p) => [p, stripP(p), ALIAS[p] && normalize(ALIAS[p]), ALIAS[stripP(p)] && normalize(ALIAS[stripP(p)])])].filter((x) => x && x.length >= 2))];
  // 歌っている人がタグのボカロP（名義・読み・末尾のPを外した形）と一致する時だけ元の曲とみなす
  const okArtist = (a) => {
    const parts = String(a).split(/\s*[,&×]\s*|\s+feat\.?\s+/i).map(normalize).filter(Boolean);
    return parts.some((na) => { const y = YOMI.get(na); return names.some((p) => na === p || na.includes(p) || (p.length >= 3 && p.includes(na)) || (y && (y === p || y === stripP(p)))); });
  };
  // 同じ曲が複数あれば、歌唱欄にボカロの名前がある方（元のボカロ版）を優先
  const pick = (list, name) => list.filter((r) => r.preview && !BAD.test(r.title) && normalize(cleanTrack(r.title)) === normalize(name) && okArtist(r.artist) && !COVER_ARTIST.test(r.artist))
    .sort((x, y) => (VOICE_IN_ARTIST.test(y.artist + y.title) ? 1 : 0) - (VOICE_IN_ARTIST.test(x.artist + x.title) ? 1 : 0))[0];
  // 1. 曲名だけで（見つかってもボカロ版でなければ、2. でボカロ版を探して替える）
  let first = null;
  for (const name of song.names) {
    const hit = pick(await search(name, cache), name);
    if (hit && VOICE_IN_ARTIST.test(hit.artist + hit.title)) return { name, ...hit };
    if (hit && !first) first = { name, ...hit };
  }
  const who = [...song.names.map((n) => SONG_ARTIST[n]).filter(Boolean), ...song.people.filter((p) => !song.names.includes(p))].slice(0, 3);
  for (const name of song.names.slice(0, 2)) {
    for (const p of who) {
      const q = ALIAS[normalize(p)] || ALIAS[stripP(normalize(p))] || p;
      const hit = pick(await search(`${name} ${q}`, cache), name);
      if (hit && (!first || VOICE_IN_ARTIST.test(hit.artist + hit.title))) return { name, ...hit };
    }
  }
  return first;
}

/** 曲の YouTube 再生数（同じ曲名がタイトルにあり、チャンネル名がタグのボカロPと合う動画のうち最大） */
export function youtubeViews(song, ytVideos) {
  const names = song.names.map(normalize).filter((n) => n.length >= 2);
  const people = [...song.people, ...song.names.map((n) => SONG_ARTIST[n]).filter(Boolean)].map(normalize).filter((p) => p.length >= 2)
    .flatMap((p) => [p, stripP(p), ALIAS[p] && normalize(ALIAS[p]), ALIAS[stripP(p)] && normalize(ALIAS[stripP(p)])]).filter((x) => x && x.length >= 2);
  let best = 0;
  for (const v of ytVideos) {
    const title = decode(v.title), t = normalize(title), ch = normalize(decode(v.channel));
    // ボカロP名（チャンネル名と同じもの）は曲名の候補にしない（「DECO*27 - モニタリング」を DECO*27 の別の曲と取り違えない）
    // 曲名は一番目の候補（タイトルにあるタグのうち一番珍しいもの）だけで見る（「重音テトSV」等の共通のタグで取り違えない）
    if (NONORIG.test(title) || !names.slice(0, 1).some((n) => t.includes(n) && !ch.includes(n) && !n.includes(ch))) continue;
    if (!people.some((p) => ch.includes(p) || (ch.length >= 3 && p.includes(ch)) || YOMI.get(ch) === p)) continue;
    best = Math.max(best, v.views);
  }
  return best;
}

async function main() {
  const videos = await fetchVideos();
  let ytVideos = [];
  if (USE_YOUTUBE) try { ytVideos = JSON.parse(await readFile(YT, 'utf8')).videos; console.log(`YouTube の動画 ${ytVideos.length}本`); } catch { console.log('YouTube の再生数なし（ニコニコ動画だけで選ぶ）'); }
  else console.log('ニコニコ動画の再生数だけで選ぶ');
  const songs = extractSongs(videos)
    .map((s) => ({ ...s, yt: ytVideos.length ? youtubeViews(s, ytVideos) : 0 }))
    .filter((s) => s.views >= nicoMin(s.year) || s.yt >= YT_VIEWS);
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch {}
  const found = [], miss = [];
  const seen = new Set();
  let i = 0;
  for (const s of songs) {
    i++;
    const t = await findTrack(s, cache);
    if (i % 20 === 0) { console.log(`iTunes ${i}/${songs.length}`); await writeFile(CACHE, JSON.stringify(cache)); }
    if (!t) { miss.push(s); continue; }
    const k = normalize(t.name);
    if (seen.has(k)) continue; // 同じ曲の別動画
    seen.add(k);
    found.push({ ...s, track: t });
  }
  await writeFile(CACHE, JSON.stringify(cache));
  await writeFile(OUT, JSON.stringify({ nicoViewsByYear: NICO_VIEWS_BY_YEAR, ytViews: YT_VIEWS, found: found.map((f) => ({ song: f.track.name, artist: f.track.artist, views: f.views, yt: f.yt || undefined, year: f.year, video: f.video, trackId: f.track.id })), miss: miss.map((m) => ({ title: m.title, views: m.views, yt: m.yt || undefined, year: m.year, names: m.names })) }, null, 1));
  // 取り込み用の行（元のボカロの行 voc*/nico* は入れ替える）
  const clean = (x) => String(x).replace(/[\t\r\n]+/g, ' ').trim();
  const rows = (await readFile(TSV, 'utf8')).trim().split(/\r?\n/).filter((l) => !/^(voc|nico)/.test(l));
  rows.push(...found.map((f) => [`nico${f.year}`, f.track.id, clean(f.track.title), clean(f.track.artist)].join('\t')));
  await writeFile(TSV, rows.join('\n') + '\n');
  console.log(`ニコニコ動画 ${videos.length}本 → 元の曲 ${songs.length}曲 → Apple Music で見つかった ${found.length}曲（見つからない ${miss.length}曲）`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
