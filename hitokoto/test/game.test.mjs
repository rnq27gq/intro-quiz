import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, parseWord, invalidReason, checkClues, judgeGuess } from '../js/match.js';
import { makeRng, buildDeck, giversFor, cluesPerGiver, resolve, remaining, isOver, rating, wordsFor, WORDS_PER_CARD } from '../js/game.js';

const db = JSON.parse(readFileSync(new URL('../data/words.json', import.meta.url), 'utf8'));
const W = (raw) => parseWord(raw);

// ---- 正規化・判定 ----
test('正規化: 全角半角・カタカナ・大文字・空白', () => {
  assert.equal(normalize('リンゴ'), 'りんご');
  assert.equal(normalize(' Ｒ ｉ ｎ ｇ ｏ '), 'ringo');
  assert.equal(normalize('Wi-Fi'), 'wifi');
});

test('回答の判定: 表記・よみ・カタカナ・語尾', () => {
  const dog = W('犬|いぬ');
  for (const g of ['犬', 'いぬ', 'イヌ', ' いぬです', '犬かな']) assert.ok(judgeGuess(g, dog), g);
  assert.ok(!judgeGuess('ねこ', dog));
  assert.ok(!judgeGuess('', dog));
  assert.ok(judgeGuess('ぱんだ', W('パンダ')), '「だ」で終わるお題');
  assert.ok(judgeGuess('パンダだ', W('パンダ')));
});

test('ヒントの無効判定', () => {
  const snow = W('雪だるま|ゆきだるま');
  assert.equal(invalidReason('', snow), '空欄');
  assert.equal(invalidReason('ゆきだるま', snow), 'お題そのもの');
  assert.equal(invalidReason('雪', snow), 'お題の一部');
  assert.equal(invalidReason('だるま', snow), 'お題の一部');
  assert.equal(invalidReason('冬', snow), '');
  assert.equal(invalidReason('白い', snow), '');
  assert.equal(invalidReason('りんごジュース', W('りんご')), 'お題を含む');
  assert.equal(invalidReason('ご', W('りんご')), '', 'かな1文字は一部扱いしない');
});

test('ヒントのかぶりは全部消える（表記揺れも同じ扱い）', () => {
  const r = checkClues([
    { by: 'a', text: '赤い' }, { by: 'b', text: '果物' }, { by: 'c', text: 'アカイ' }, { by: 'd', text: '赤い ' }, { by: 'e', text: '' },
  ], W('りんご'));
  // 「赤い」と「赤い 」はかぶり。「アカイ」は漢字と比較できないので残る（確認画面で手動で消す）
  assert.deepEqual(r.map((c) => c.ok), [false, true, true, false, false]);
  assert.deepEqual(r.map((c) => c.reason), ['かぶり', '', '', 'かぶり', '空欄']);
});

// ---- 進行 ----
const newGame = (cards = 13) => ({ cards: Array.from({ length: cards }, () => []), idx: 0, success: 0, turn: 0 });

test('正解・パス・不正解のカード処理', () => {
  const g = newGame(13);
  resolve(g, 'ok');
  assert.deepEqual([g.success, remaining(g)], [1, 12]);
  resolve(g, 'pass');
  assert.deepEqual([g.success, remaining(g)], [1, 11]);
  const r = resolve(g, 'ng');
  assert.deepEqual([g.success, remaining(g), r.lostCard], [1, 9, true], '不正解は次のカードも失う');
  assert.equal(g.turn, 3);
});

test('最後のカードで不正解なら成功が1つ減る（0未満にはならない）', () => {
  const g = newGame(2);
  resolve(g, 'ok');
  const r = resolve(g, 'ng');
  assert.deepEqual([g.success, isOver(g), r.lostPoint], [0, true, true]);
  const h = newGame(1);
  const r2 = resolve(h, 'ng');
  assert.deepEqual([h.success, r2.lostPoint], [0, false]);
});

test('ヒントを書く順番と人数', () => {
  const ps = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  assert.deepEqual(giversFor(ps, 0), ['b', 'c', 'd', 'e']);
  assert.deepEqual(giversFor(ps, 3), ['e', 'a', 'b', 'c']);
  assert.equal(cluesPerGiver({ players: ps }), 1);
  assert.equal(cluesPerGiver({ players: ps.slice(0, 3) }), 2);
  assert.equal(cluesPerGiver({ players: ps, perGiver: 2 }), 2);
});

test('山札: 重複なし・出題済みは後回し・同じシードで同じ山札', () => {
  const words = wordsFor(db, 'mix');
  const used = new Set(words.slice(0, words.length - 70).map((w) => parseWord(w).text));
  const d1 = buildDeck(words, { cards: 13, exclude: used, rng: makeRng(1) });
  const flat = d1.cards.flat();
  assert.equal(d1.cards.length, 13);
  assert.ok(d1.cards.every((c) => c.length === WORDS_PER_CARD));
  assert.equal(new Set(flat).size, flat.length);
  assert.ok(flat.every((w) => !used.has(parseWord(w).text)), '未出題が十分あれば未出題だけ');
  assert.deepEqual(buildDeck(words, { cards: 13, exclude: used, rng: makeRng(1) }).cards, d1.cards);
  // 全部出題済みでもゲームは作れる
  const all = new Set(words.map((w) => parseWord(w).text));
  assert.equal(buildDeck(words, { cards: 13, exclude: all, rng: makeRng(2) }).cards.flat().length, 65);
});

test('評価のひとこと', () => {
  assert.match(rating(13, 13), /パーフェクト/);
  assert.match(rating(12, 13), /ほぼ満点/);
  assert.match(rating(0, 13), /ドンマイ/);
});

// ---- お題データ ----
test('お題データ: 重複なし・よみはひらがな・自分自身がヒントで無効になる', () => {
  const all = [...db.easy, ...db.normal];
  const texts = all.map((w) => parseWord(w).text);
  const dup = texts.filter((t, i) => texts.indexOf(t) !== i);
  assert.deepEqual(dup, [], '重複');
  for (const raw of all) {
    const w = parseWord(raw);
    assert.ok(w.text, raw);
    if (raw.includes('|')) assert.match(w.yomi, /^[ぁ-ゖー]+$/u, `よみはひらがな: ${raw}`);
    else assert.doesNotMatch(raw, /\p{Script=Han}/u, `漢字にはよみが必要: ${raw}`);
    assert.ok(judgeGuess(w.text, w) && judgeGuess(w.yomi, w), raw);
    assert.notEqual(invalidReason(w.yomi, w), '', raw);
  }
  assert.ok(db.easy.length >= 200 && db.normal.length >= 200, `${db.easy.length}/${db.normal.length}`);
});
