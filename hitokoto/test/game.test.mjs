import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, parseWord, invalidReason, checkClues, judgeGuess, sameReason, romaji } from '../js/match.js';
import { makeRng, buildDeck, giversFor, cluesPerGiver, resolve, remaining, isOver, rating, wordsFor, WORDS_PER_CARD, clueSpeech, helperFor, total, sosBurn, canSos, sosOptions, pickAiClue } from '../js/game.js';

const db = JSON.parse(readFileSync(new URL('../data/words.json', import.meta.url), 'utf8'));
const ai = JSON.parse(readFileSync(new URL('../data/ai-clues.json', import.meta.url), 'utf8'));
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
  assert.equal(invalidReason('ゆきだるま', snow), 'お題と同じ言葉・同じ読み');
  assert.equal(invalidReason('雪', snow), 'お題の一部');
  assert.equal(invalidReason('だるま', snow), 'お題の一部');
  assert.equal(invalidReason('冬', snow), '');
  assert.equal(invalidReason('白い', snow), '');
  assert.equal(invalidReason('りんごジュース', W('りんご')), 'お題を含む言葉');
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

// ---- ヒントのルール（README「ヒントのルール」） ----
test('OK: 固有名詞・数字・略語・擬音語・記号', () => {
  for (const c of ['007', '$', '!', 'SNS', 'ニャー', 'ドラえもん', '100']) assert.equal(invalidReason(c, W('猫|ねこ')), '', c);
});

test('NG: 2単語・読みや文字数のヒント', () => {
  assert.equal(invalidReason('赤い 果物', W('りんご')), '2単語以上');
  for (const c of ['3文字', '三文字', '頭文字', 'りで始まる', '最後の字']) assert.equal(invalidReason(c, W('りんご')), '読み・文字数のヒント', c);
});

test('NG: お題そのもの・同じ読み・長音違い', () => {
  assert.equal(invalidReason('はし', W('箸|はし')), 'お題と同じ言葉・同じ読み');
  assert.equal(invalidReason('くも', W('雲|くも')), 'お題と同じ言葉・同じ読み');
  assert.equal(invalidReason('こーひー', W('コーヒー')), 'お題と同じ言葉・同じ読み');
});

test('NG: お題を含む・お題の一部', () => {
  assert.equal(invalidReason('電車', W('車|くるま')), 'お題を含む言葉');
  assert.equal(invalidReason('車', W('電車|でんしゃ')), 'お題の一部');
  assert.equal(invalidReason('カップラーメン', W('ラーメン')), 'お題を含む言葉');
  assert.equal(invalidReason('おばけやしき', W('おばけ')), 'お題を含む言葉');
});

test('NG: ローマ字・英語にしただけ', () => {
  assert.equal(romaji('らーめん'), 'raamen');
  assert.equal(romaji('しっぽ'), 'shippo');
  for (const [w, c] of [['バナナ', 'banana'], ['ピザ', 'pizza'], ['犬|いぬ', 'inu'], ['トマト', 'TOMATO'], ['ペンギン', 'penguin'], ['すし', 'sushi'], ['ラーメン', 'ramen']]) {
    assert.equal(invalidReason(c, W(w)), 'お題をローマ字・外国語にしただけ', `${w}←${c}`);
  }
});

test('誤判定しない: 偶然の読みの一致・関係ない英単語', () => {
  const ok = [['うし', 'ぼうし'], ['てんし', '自転車|じてんしゃ'], ['あい', 'アイロン'], ['いす', 'アイスクリーム'], ['ちょう', '出張|しゅっちょう'], ['はな', '歯|は'],
    ['しんかんせん', '進化|しんか'], ['しょうじ', '精進料理|しょうじんりょうり'], ['しょうじんりょうり', '障子|しょうじ'], ['cat', 'カニ'], ['car', 'カレー'], ['cake', '過去|かこ'], ['sea', '巣|す'], ['hat', 'ハト'], ['sushi', 'くし'], ['king', 'りんご'], ['ring', 'りんご']];
  for (const [c, w] of ok) assert.equal(invalidReason(c, W(w)), '', `${w}←${c}`);
});

test('かぶり: 表記ゆれ・送り仮名・長音は同じ、別の言葉は別', () => {
  for (const [a, b] of [['いぬ', 'イヌ'], ['赤', '赤い'], ['走る', '走った'], ['あか', 'あかい'], ['ニャー', 'にゃあ'], ['ぼうし', 'ぼーし'], ['しっぽ', 'しつぽ'], ['Dog', 'dog']]) {
    assert.ok(sameReason(a, b), `${a}/${b}`);
  }
  for (const [a, b] of [['おばさん', 'おばあさん'], ['ゆき', 'ゆうき'], ['花', '花火'], ['雪', '雪だるま'], ['パン', 'パンダ'], ['さくら', 'さくらんぼ'], ['しんごう', 'しんぞう'], ['赤ちゃん', '赤ずきん'], ['犬', 'いぬ']]) {
    assert.equal(sameReason(a, b), '', `${a}/${b}`);
  }
});

test('同じ人の2つのヒント（3人プレイ）どうしはかぶり扱いしない', () => {
  const r = checkClues([{ by: 'a', text: '赤' }, { by: 'a', text: '赤い' }, { by: 'b', text: '丸い' }], W('りんご'));
  assert.deepEqual(r.map((c) => c.ok), [true, true, true]);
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
  const all = [...db.easy, ...db.normal, ...db.hard];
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
  assert.ok(db.easy.length >= 200 && db.normal.length >= 200 && db.hard.length >= 200, `${db.easy.length}/${db.normal.length}/${db.hard.length}`);
  assert.deepEqual(wordsFor(db, 'hard'), db.hard);
  assert.equal(wordsFor(db, 'mix').length, db.easy.length + db.normal.length);
});

test('読み上げる文: 人数・順番・消えた数。お題は含まない', () => {
  assert.deepEqual(clueSpeech('あお', ['赤い', '果物'], 2), [
    { text: 'あおさんへのヒントは、2つです', idx: -1 },
    { text: '1つめ。赤い', idx: 0 },
    { text: '2つめ。果物', idx: 1 },
    { text: 'かぶって消えたヒントは、2つです', idx: -1 },
  ]);
  assert.deepEqual(clueSpeech('あお', ['赤い'], 0).map((p) => p.text), ['あおさんへのヒントは、1つです', '赤い']);
  assert.deepEqual(clueSpeech('あお', [], 4), [{ text: 'あおさん、ヒントは全部消えてしまいました', idx: -1 }]);
});

test('運転手モード: 運転手は最後にヒント、助手席が代わりに入力・回答', () => {
  const ps = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const cfg = { driver: 'b', navi: 'c' };
  // 回答者 a → b(運転手) は最後
  const g0 = giversFor(ps, 0, 'b');
  assert.deepEqual(g0, ['c', 'd', 'e', 'b']);
  assert.equal(helperFor(cfg, 'a', g0), 'c', '助手席が代わりに入力');
  // 回答者が助手席 c → 運転手の直前の人（スマホを持っている人）が代わりに入力
  const g2 = giversFor(ps, 2, 'b');
  assert.deepEqual(g2, ['d', 'e', 'a', 'b']);
  assert.equal(helperFor(cfg, 'c', g2), 'a');
  // 回答者が運転手 → 助手席がスマホを持つ。ヒントの順番はそのまま
  const g1 = giversFor(ps, 1, 'b');
  assert.deepEqual(g1, ['c', 'd', 'e', 'a']);
  assert.equal(helperFor(cfg, 'b', g1), 'c');
  // 運転手なし
  assert.deepEqual(giversFor(ps, 0, ''), ['b', 'c', 'd', 'e']);
  assert.equal(helperFor({ driver: '' }, 'a', g0), '');
});

// ---- アプリ内キーボード ----
test('キーボード: 濁点・半濁点・小さい字の付け外し（カタカナはカタカナのまま）', async () => {
  const { applyMark, kata, KANA_ROWS, ABC_ROWS } = await import('../js/kana.js');
  const cases = [['か', '゛', 'が'], ['が', '゛', 'か'], ['は', '゜', 'ぱ'], ['ば', '゜', 'ぱ'], ['ぱ', '゛', 'ば'], ['ぱ', '゜', 'は'], ['う', '゛', 'ゔ'],
    ['つ', '小', 'っ'], ['っ', '小', 'つ'], ['や', '小', 'ゃ'], ['あ', '゛', 'あ'], ['ん', '小', 'ん'], ['', '゛', ''],
    ['ハ', '゜', 'パ'], ['ツ', '小', 'ッ'], ['てれひ', '゛', 'てれび'], ['A', '゛', 'A']];
  for (const [t, m, want] of cases) assert.equal(applyMark(t, m), want, `${t}+${m}`);
  assert.equal(kata('きゃっと'), 'キャット');
  assert.ok(KANA_ROWS.every((r) => r.length === 10) && ABC_ROWS.every((r) => r.length === 10));
  // 50音がすべて入力できる（濁点・小さい字は付け外しで）
  const keys = new Set(KANA_ROWS.flat());
  for (const c of 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんー') assert.ok(keys.has(c), c);
});

// ---- AI（6人目）のヒント ----
test('AIのヒント: 全お題に3つずつ・かなだけ・ルール違反なし・お題のよみを含まない', () => {
  const all = [...db.easy, ...db.normal, ...db.hard];
  assert.deepEqual(Object.keys(ai).sort(), [...new Set(all)].sort());
  for (const raw of all) {
    const w = W(raw);
    const cs = ai[raw];
    assert.equal(cs.length, 3, raw);
    assert.equal(new Set(cs.map(normalize)).size, 3, `${raw} 候補が重複`);
    for (const c of cs) {
      assert.match(c, /^[\p{Script=Hiragana}\p{Script=Katakana}ーA-Z0-9]+$/u, `${raw}: ${c}`);
      assert.equal(invalidReason(c, w), '', `${raw}: ${c}`);
      const n = normalize(c);
      const y = normalize(w.yomi);
      assert.ok(!(n.length >= 2 && y.includes(n)) && !n.includes(y), `${raw}: ${c} はお題のよみと重なる`);
    }
  }
});

test('AIのヒント: 人のヒントとかぶれば両方消える', () => {
  const w = W('犬|いぬ');
  const r = checkClues([{ by: 'p1', text: 'ワン' }, { by: 'p2', text: 'さんぽ' }, { by: 'ai', text: 'わん' }], w);
  assert.deepEqual(r.map((x) => x.ok), [false, true, false]);
  assert.equal(pickAiClue(['a', 'b', 'c'], () => 0.99), 'c');
  assert.equal(pickAiClue(undefined), '');
});

// ---- SOS ----
test('SOS: 使うと山札の次の1枚を捨てる。最後のカードでは使えない。合計枚数は変わらない', () => {
  const g = { cards: [['a'], ['b'], ['c']], idx: 0, success: 0, turn: 0 };
  assert.ok(canSos(g));
  assert.ok(sosBurn(g));
  assert.deepEqual(g.cards, [['a'], ['c']]);
  assert.deepEqual(g.burned, [['b']]);
  assert.equal(remaining(g), 2);
  assert.equal(total(g), 3);
  resolve(g, 'ok');
  assert.equal(remaining(g), 1);
  assert.ok(!canSos(g));
  assert.ok(!sosBurn(g));
  assert.equal(total(g), 3);
  assert.equal(total({ cards: [[1], [2]] }), 2); // 古い保存データ（burned なし）
});

test('SOS: 追加のAIヒント・かぶりだけ復活・文字数。使ったものは出ない', () => {
  const cur = {
    word: '犬|いぬ',
    aiClue: 'ワン',
    checked: [
      { by: 'p1', text: 'さんぽ', ok: false, reason: 'かぶり' },
      { by: 'p2', text: 'さんぽ', ok: false, reason: 'かぶり' },
      { by: 'p3', text: 'いぬ', ok: false, reason: 'お題と同じ言葉・同じ読み' },
      { by: 'ai', text: 'ワン', ok: true, reason: '' },
    ],
    sos: [],
  };
  let o = sosOptions(cur, ['わん', 'さんぽ', 'ほえる']);
  assert.equal(o.ai, 'ほえる'); // 出たもの・消えたものと同じ候補は使わない
  assert.deepEqual(o.revive, { text: 'さんぽ', by: 'p1' });
  assert.equal(o.len, 'ひらがなで2文字');
  cur.sos = [{ type: 'ai', text: 'ほえる' }, { type: 'len', text: o.len }];
  o = sosOptions(cur, ['わん', 'さんぽ', 'ほえる']);
  assert.equal(o.ai, null);
  assert.equal(o.len, null);
  assert.ok(o.revive);
  // ルール違反で消えたものは復活しない
  cur.checked = cur.checked.filter((x) => x.reason !== 'かぶり');
  assert.equal(sosOptions(cur, []).revive, null);
  assert.equal(sosOptions({ word: 'Wi-Fi|わいふぁい', checked: [] }).len, 'ひらがなで5文字');
  assert.equal(sosOptions({ word: '東京タワー|とうきょうたわー', checked: [] }).len, 'ひらがなで8文字');
});
