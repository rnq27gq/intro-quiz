// tools/ai-clues.txt → data/ai-clues.json（お題ごとの AI ヒント候補）
import { readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('..', import.meta.url);
const db = JSON.parse(readFileSync(new URL('data/words.json', dir), 'utf8'));
const full = new Map([...db.easy, ...db.normal, ...db.hard].map((w) => [w.split('|')[0], w]));
const map = {};
for (const line of readFileSync(new URL('tools/ai-clues.txt', dir), 'utf8').split('\n')) {
  if (!line.trim() || line.startsWith('#')) continue;
  const i = line.indexOf(':');
  const shown = line.slice(0, i).trim();
  const word = full.get(shown);
  if (!word) throw new Error('お題にない: ' + shown);
  if (map[word]) throw new Error('重複: ' + word);
  map[word] = line.slice(i + 1).split(',').map((s) => s.trim()).filter(Boolean);
}
const out = '{\n' + Object.entries(map).map(([w, cs]) => `  ${JSON.stringify(w)}: ${JSON.stringify(cs)}`).join(',\n') + '\n}\n';
writeFileSync(new URL('data/ai-clues.json', dir), out);
const lack = [...full.values()].filter((w) => !map[w]);
if (lack.length) throw new Error('候補なし: ' + lack.join(' '));
console.log(Object.keys(map).length, '語');
