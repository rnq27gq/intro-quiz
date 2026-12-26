// アニソンの「年代をそろえる候補」の知名度を YouTube の再生数で確かめる（YouTube Data API v3）。
// 候補（tools/anime-popularity.json を作る check-popularity.mjs と同じ条件: Apple Music の年代別アニメ ベストにあり、
// アーティストのトップソング1位で、アーティストが普段のライブラリにいない曲）を「曲名 アーティスト」で検索し、
// 上位5件のうち曲名がタイトルに入っている動画の最大再生数を tools/anime-youtube.json に書く。
// 検索1回100ユニット（無料枠は1日10,000）。結果はキャッシュし、続きから取る。
// 使い方: NODE_USE_ENV_PROXY=1 node tools/fetch-youtube-anime.mjs   （API キーは Network secrets か環境変数 YT_API_KEY）
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalize } from '../js/match.js';
import { baseTitle } from './check-popularity.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'tools', 'anime-youtube.json');
const API = 'https://www.googleapis.com/youtube/v3';
const headers = process.env.YT_API_KEY ? { 'X-Goog-Api-Key': process.env.YT_API_KEY } : {};
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

async function api(path, params) {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`YouTube API ${res.status}: ${body?.error?.message || ''}`);
  return body;
}

/** amId の一覧（引数）を調べる */
export async function checkAnimeYoutube(list) {
  let out = {};
  try { out = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  for (const ap of list) {
    if (out[ap.amId]) continue;
    const artist = String(ap.artist).split(/\s*[,×&]\s*|\s+feat\.?\s+/i)[0];
    const j = await api('search', { part: 'snippet', q: `${ap.title} ${artist}`, type: 'video', maxResults: '5', regionCode: 'JP', relevanceLanguage: 'ja' });
    const t = baseTitle(ap.title);
    const hits = j.items.filter((it) => normalize(decode(it.snippet.title)).includes(t.slice(0, Math.max(2, Math.min(t.length, 8)))));
    let views = 0, video = '';
    if (hits.length) {
      const st = await api('videos', { part: 'statistics', id: hits.map((h) => h.id.videoId).join(',') });
      for (const v of st.items) if (+v.statistics.viewCount > views) { views = +v.statistics.viewCount; video = v.id; }
    }
    out[ap.amId] = { title: ap.title, artist: ap.artist, views, video };
    await writeFile(OUT, JSON.stringify(out, null, 1));
    console.log(`${ap.title} / ${ap.artist}: ${views.toLocaleString()}`);
  }
  return out;
}

async function main() {
  const list = JSON.parse(await readFile(join(ROOT, 'tools', 'anime-fill-candidates.json'), 'utf8'));
  await checkAnimeYoutube(list);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
