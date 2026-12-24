// Apple Music の公開プレイリストページから曲（ID・曲名・アーティスト）を取り出して tools/src-applemusic.tsv に追記する。
// 使い方: node tools/fetch-applemusic-playlists.mjs [src...]   （src を指定するとそのプレイリストだけ）
// 既に同じ src・ID の行があれば追記しない。続けて node tools/import-applemusic.mjs → node tools/build-songs.mjs
import { readFile, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PLAYLISTS } from './applemusic-playlists.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSV = join(ROOT, 'tools', 'src-applemusic.tsv');
const only = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ページに埋め込まれた serialized-server-data から曲を取り出す */
export function parsePlaylist(html) {
  const m = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('serialized-server-data が見つかりません');
  const out = new Map();
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.contentDescriptor?.kind === 'song' && o.title && o.artistName) {
      const id = o.contentDescriptor.identifiers?.storeAdamID;
      if (id && !out.has(id)) out.set(id, { id, title: o.title, artist: o.artistName });
    }
    for (const k in o) walk(o[k]);
  })(JSON.parse(m[1]));
  return [...out.values()];
}

const clean = (s) => String(s).replace(/[\t\r\n]+/g, ' ').trim();
const existing = new Set((await readFile(TSV, 'utf8')).trim().split(/\r?\n/).map((l) => l.split('\t').slice(0, 2).join('\t')));
let added = 0;
for (const [src, name, pl] of PLAYLISTS) {
  if (only.length && !only.includes(src)) continue;
  const res = await fetch(`https://music.apple.com/jp/playlist/${pl}`);
  if (!res.ok) { console.warn(`× ${name}: HTTP ${res.status}`); continue; }
  const tracks = parsePlaylist(await res.text());
  const lines = tracks.filter((t) => !existing.has(`${src}\t${t.id}`)).map((t) => [src, t.id, clean(t.title), clean(t.artist)].join('\t'));
  if (lines.length) await appendFile(TSV, lines.join('\n') + '\n');
  lines.forEach((l) => existing.add(l.split('\t').slice(0, 2).join('\t')));
  added += lines.length;
  console.log(`${name}: ${tracks.length}曲（追加 ${lines.length}）`);
  await sleep(1500);
}
console.log(`追加 合計 ${added} 行`);
