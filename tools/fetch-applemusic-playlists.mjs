// Apple Music の公開プレイリストページから曲（ID・曲名・アーティスト）を取り出して tools/src-applemusic.tsv に追記する。
// 使い方: node tools/fetch-applemusic-playlists.mjs [src...]   （src を指定するとそのプレイリストだけ）
// 既に同じ src・ID の行があれば追記しない。続けて node tools/import-applemusic.mjs → node tools/build-songs.mjs
// プレイリストIDの代わりに 'artist:<アーティストID>:<曲数>' を書くと、アーティストページのトップソング（Apple Music での人気順）上位を取る
import { readFile, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PLAYLISTS } from './applemusic-playlists.mjs';
import { topSongsFrom } from './check-popularity.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSV = join(ROOT, 'tools', 'src-applemusic.tsv');
const only = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ページに埋め込まれた serialized-server-data から曲を取り出す */
/** アーティストページのトップソング（人気順）上位 n 曲。曲に artistName が無いのでアーティスト名は呼び出し側で付ける */
export function parseArtistTop(html, artist, n) {
  // 別バージョン（リミックス・録り直し・記念ミックス等）は除く
  const BAD = /(remix|mix\b|live|ライブ|inst|instrumental|karaoke|カラオケ|off vocal|acoustic|demo|reloaded|rerec|re-rec|anniversary|reunion|self cover|セルフカバー|ver\.|version|-side\)|adding)/i;
  return (topSongsFrom(html) || []).filter((t) => !BAD.test(t.title)).slice(0, n).map((t) => ({ ...t, artist }));
}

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

async function main() {
  const clean = (s) => String(s).replace(/[\t\r\n]+/g, ' ').trim();
  const existing = new Set((await readFile(TSV, 'utf8')).trim().split(/\r?\n/).map((l) => l.split('\t').slice(0, 2).join('\t')));
  let added = 0;
  for (const [src, name, pl] of PLAYLISTS) {
    if (only.length && !only.includes(src)) continue;
    const art = pl.match(/^artist:(\d+):(\d+)$/);
    const res = await fetch(art ? `https://music.apple.com/jp/artist/${art[1]}` : `https://music.apple.com/jp/playlist/${pl}`);
    if (!res.ok) { console.warn(`× ${name}: HTTP ${res.status}`); continue; }
    const tracks = art ? parseArtistTop(await res.text(), name, +art[2]) : parsePlaylist(await res.text());
    const lines = tracks.filter((t) => !existing.has(`${src}\t${t.id}`)).map((t) => [src, t.id, clean(t.title), clean(t.artist)].join('\t'));
    if (lines.length) await appendFile(TSV, lines.join('\n') + '\n');
    lines.forEach((l) => existing.add(l.split('\t').slice(0, 2).join('\t')));
    added += lines.length;
    console.log(`${name}: ${tracks.length}曲（追加 ${lines.length}）`);
    await sleep(1500);
  }
  console.log(`追加 合計 ${added} 行`);
}

// 読み込んだだけでは動かさない（node で直接実行した時だけ取り込む）
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
