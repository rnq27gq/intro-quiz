// ボカロ曲の YouTube 再生数を集める（YouTube Data API v3・公式）。
//  投稿年ごとに「歌声の名前（初音ミク|GUMI|…）」で再生数の多い順に検索し、動画の再生数・チャンネル名を
//  tools/youtube-vocaloid.json に書く。曲との突き合わせ（チャンネルがボカロP本人か）は fetch-niconico-vocaloid.mjs で行う。
// API キーはコードにもコマンドにも書かない。クラウド環境の「Network secrets」に
//  www.googleapis.com / ヘッダー X-Goog-Api-Key で保存しておくと、通信に自動で付く。
//  手元で動かすときは環境変数 YT_API_KEY を使う。
// 無料枠は1日10,000ユニット（検索1回100・動画の詳細50本ごとに1）。途中で止まっても tools/youtube-cache.json から続きをやる。
// 使い方: NODE_USE_ENV_PROXY=1 node tools/fetch-youtube-vocaloid.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'tools', 'youtube-vocaloid.json');
const CACHE = join(ROOT, 'tools', 'youtube-cache.json');
const API = 'https://www.googleapis.com/youtube/v3';
const VOICES = '初音ミク|鏡音リン|鏡音レン|巡音ルカ|GUMI|重音テト|可不|IA|flower|結月ゆかり|星界|音街ウナ|裏命|歌愛ユキ|知声';
const YEARS = Array.from({ length: 2026 - 2008 + 1 }, (_, i) => 2008 + i);
const PAGES = 5; // 年ごとに上位250本（19年×5回＝検索95回 ≒ 9,500ユニット）
const MIN_VIEWS = 1000000; // これ未満の動画は書かない
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = process.env.YT_API_KEY ? { 'X-Goog-Api-Key': process.env.YT_API_KEY } : {};

async function api(path, params) {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`YouTube API ${res.status}: ${body?.error?.message || ''}`);
  return body;
}

async function main() {
  let cache = { searches: {}, stats: {} };
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch {}
  const save = () => writeFile(CACHE, JSON.stringify(cache));
  try {
    // 1. 投稿年ごとに、歌声の名前で再生数の多い順に検索
    for (const y of YEARS) {
      let token = '';
      for (let p = 0; p < PAGES; p++) {
        const key = `${y}:${p}`;
        if (!cache.searches[key]) {
          const j = await api('search', {
            part: 'snippet', q: VOICES, type: 'video', order: 'viewCount', maxResults: '50', regionCode: 'JP', relevanceLanguage: 'ja',
            publishedAfter: `${y}-01-01T00:00:00Z`, publishedBefore: `${y + 1}-01-01T00:00:00Z`, ...(token ? { pageToken: token } : {}),
          });
          cache.searches[key] = { next: j.nextPageToken || '', items: j.items.map((it) => ({ id: it.id.videoId, title: it.snippet.title, channel: it.snippet.channelTitle, year: y })) };
          await save();
          await sleep(300);
        }
        token = cache.searches[key].next;
        console.log(`検索 ${y}年 ${p + 1}/${PAGES}（${cache.searches[key].items.length}本）`);
        if (!token) break;
      }
    }
    // 2. 再生数（50本ずつ）
    const items = Object.values(cache.searches).flatMap((s) => s.items);
    const ids = [...new Set(items.map((v) => v.id))].filter((id) => !(id in cache.stats));
    for (let i = 0; i < ids.length; i += 50) {
      const j = await api('videos', { part: 'statistics', id: ids.slice(i, i + 50).join(',') });
      for (const v of j.items) cache.stats[v.id] = +v.statistics.viewCount || 0;
      for (const id of ids.slice(i, i + 50)) if (!(id in cache.stats)) cache.stats[id] = 0;
      await save();
    }
  } catch (e) {
    await save();
    console.error(String(e.message || e));
    console.error('途中で止まりました（1日の上限なら、日本時間の午後4〜5時ごろに回復します）。もう一度実行すると続きから取ります');
    process.exitCode = 1;
    return;
  }
  const seen = new Set();
  const videos = Object.values(cache.searches).flatMap((s) => s.items)
    .filter((v) => !seen.has(v.id) && seen.add(v.id))
    .map((v) => ({ ...v, views: cache.stats[v.id] || 0 }))
    .filter((v) => v.views >= MIN_VIEWS)
    .sort((a, b) => b.views - a.views);
  await writeFile(OUT, JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), videos }, null, 1));
  console.log(`YouTube の動画 ${videos.length}本（${MIN_VIEWS / 10000}万回以上）→ tools/youtube-vocaloid.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
