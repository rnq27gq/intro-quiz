import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { normalize, isMatch, judge } from '../js/match.js';
import { buildQuestions, makeChoices, makeRng, calcPoints, hintLevel, totals, spreadOwners, replaceArtists, artistChoices, hintTexts, pickFx, FX_RATE, artistList, candidates, VOCA_PICK } from '../js/game.js';

// ---- 判定 ----
const lemon = { title: 'Lemon', titleYomi: 'レモン', titleAliases: [], artist: '米津玄師', artistYomi: 'ヨネヅケンシ', artistAliases: ['米津'] };
const mrs = { title: 'ケセラセラ', titleYomi: '', titleAliases: [], artist: 'Mrs. GREEN APPLE', artistYomi: 'ミセスグリーンアップル', artistAliases: ['ミセス'] };
const banzai = { title: 'バンザイ 〜好きでよかった〜', titleYomi: 'バンザイスキデヨカッタ', titleAliases: [], artist: 'ウルフルズ', artistYomi: 'ウルフルズ', artistAliases: [] };
const pretender = { title: 'Pretender', titleYomi: 'プリテンダー', titleAliases: [], artist: 'Official髭男dism', artistYomi: 'オフィシャルヒゲダンディズム', artistAliases: ['ヒゲダン'] };

test('表記揺れ（ひらがな/カタカナ/英字/全角）で正解', () => {
  for (const s of ['lemon', 'LEMON', 'Ｌｅｍｏｎ', 'れもん', 'レモン', ' れ も ん ']) assert.equal(judge(lemon, { title: s }).result, 'correct', s);
  assert.equal(judge(mrs, { title: 'けせらせら' }).result, 'correct');
  assert.equal(judge(pretender, { title: 'ぷりてんだ' }).result, 'correct'); // 長音落ち
});

test('誤字の許容', () => {
  assert.equal(judge(pretender, { title: 'pretendor' }).result, 'correct'); // 9文字に1誤字
  assert.equal(judge(mrs, { title: 'けせらせれ' }).result, 'correct'); // 5文字に1誤字
  assert.equal(judge(lemon, { title: 'melon' }).result, 'wrong'); // 5文字に2誤字（入替）
  assert.equal(judge(lemon, { title: 'めろん' }).result, 'wrong'); // 3文字は完全一致のみ
});

test('副題省略・正解を含む入力', () => {
  assert.equal(judge(banzai, { title: 'バンザイ' }).result, 'correct');
  assert.equal(judge(lemon, { title: 'れもんです' }).result, 'correct');
  assert.equal(judge(lemon, { title: 'まりーごーるどかれもんかなあ' }).result, 'wrong'); // 羅列はNG
});

test('アーティストだけ一致 → artist、別名でもOK', () => {
  assert.equal(judge(lemon, { title: 'うまとしか', artist: 'よねづ' }).result, 'artist');
  assert.equal(judge(mrs, { artist: 'みせす' }).result, 'artist');
  assert.equal(judge(pretender, { artist: 'ひげだん' }).result, 'artist');
  assert.equal(judge(lemon, { title: '', artist: '' }).result, 'wrong');
});

test('normalize', () => {
  assert.equal(normalize('ヴァンパイア'), normalize('ばんぱいあ'));
  assert.equal(normalize("Don't Stop"), 'dontstop');
});

// ---- 出題 ----
function fakeDb() {
  const songs = [], artists = [];
  let n = 0;
  for (let a = 0; a < 20; a++) {
    const ids = [];
    for (let k = 0; k < 6; k++) {
      const id = 's' + n++;
      songs.push({ id, title: `曲${a}-${k}`, artist: `A${a}`, genre: a % 2 ? 'ロック' : 'J-POP', year: 1990 + a * 2 + k, pool: true, hit2026: k === 0 });
      ids.push(id);
    }
    artists.push({ name: `A${a}`, genre: 'x', songIds: ids });
  }
  return { songs, artists };
}
const players = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => ({ id, name: id }));
const picks = { p1: ['A0', 'A1'], p2: ['A2'], p3: ['A3', 'A4', 'A5'], p4: ['A6'], p5: ['A6', 'A7'] };

test('得意アーティストモード: 全問が選んだアーティストの曲・人ごとにほぼ均等・重複なし・持ち主連続なし', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const db = fakeDb();
    const q = buildQuestions(db, { mode: 'artist', count: 30, players, picks }, makeRng(seed));
    assert.equal(q.length, 30);
    assert.equal(new Set(q.map((x) => x.songId)).size, 30);
    assert.ok(q.every((x) => x.owner && picks[x.owner].includes(db.songs.find((s) => s.id === x.songId).artist)), `seed${seed} 全体の曲が混ざった`);
    for (const p of players) assert.ok(q.filter((x) => x.owner === p.id).length >= 3, `seed${seed} ${p.id}`);
    for (let i = 1; i < q.length; i++) assert.notEqual(q[i].owner, q[i - 1].owner, `seed${seed} 連続`);
  }
});

test('得意アーティストモード: 曲が足りなければ問題数を減らす・同じ人の中ではアーティストを交互に', () => {
  const db = fakeDb();
  const two = [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }];
  const q = buildQuestions(db, { mode: 'artist', count: 30, players: two, picks: { a: ['A0'], b: ['A1'] } }, makeRng(1));
  assert.equal(q.length, 12); // 6曲 × 2組しかない
  const mine = q.filter((x) => x.owner === 'a');
  assert.equal(mine.length, 6);
  const q2 = buildQuestions(db, { mode: 'artist', count: 4, players: [two[0]], picks: { a: ['A0', 'A1'] } }, makeRng(2));
  const artists = q2.map((x) => db.songs.find((s) => s.id === x.songId).artist);
  assert.deepEqual(new Set(artists).size, 2); // 4問で2組とも出る
});

test('持ち主の曲は選んだアーティストのもの', () => {
  const db = fakeDb();
  const q = buildQuestions(db, { mode: 'artist', count: 30, players, picks }, makeRng(7));
  for (const x of q) if (x.owner) assert.ok(picks[x.owner].includes(db.songs.find((s) => s.id === x.songId).artist));
});

test('2026モード・ミックス・年代フィルタ・除外', () => {
  const db = fakeDb();
  const h = buildQuestions(db, { mode: 'hits', count: 30 }, makeRng(1));
  assert.equal(h.length, 20); // hit2026 は20曲しかない
  assert.ok(h.every((x) => db.songs.find((s) => s.id === x.songId).hit2026));
  const m = buildQuestions(db, { mode: 'mix', count: 30, yearMin: 2010 }, makeRng(2));
  assert.equal(m.length, 30);
  assert.ok(m.every((x) => db.songs.find((s) => s.id === x.songId).year >= 2010));
  const r = buildQuestions(db, { mode: 'mix', count: 10, yearMin: 2000, yearMax: 2009 }, makeRng(4));
  assert.ok(r.length > 0 && r.every((x) => { const y = db.songs.find((s) => s.id === x.songId).year; return y >= 2000 && y <= 2009; }));
  const ex = new Set(db.songs.slice(0, 100).map((s) => s.id));
  const m2 = buildQuestions(db, { mode: 'mix', count: 20, exclude: ex }, makeRng(3));
  assert.ok(m2.every((x) => !ex.has(x.songId)));
});

test('spreadOwners: 偏りが大きくても可能な限り連続させない', () => {
  const items = [...Array(10)].map(() => ({ owner: 'a' })).concat([...Array(10)].map(() => ({ owner: null })));
  const out = spreadOwners(items, makeRng(5));
  for (let i = 1; i < out.length; i++) if (out[i].owner) assert.notEqual(out[i].owner, out[i - 1].owner);
});

test('4択: 4つ・正解1つ・重複なし', () => {
  const db = fakeDb();
  for (const s of db.songs.slice(0, 30)) {
    const c = makeChoices(db, s, makeRng(1));
    assert.equal(c.length, 4);
    assert.equal(c.filter((t) => t === s.title).length, 1);
    assert.equal(new Set(c).size, 4);
  }
});

// ---- 得点 ----
test('得点: 段階・ラスト5問2倍・△（横取り・お手つき減点はなし）', () => {
  const base = { qIndex: 0, count: 30, owner: null, playerId: 'p1' };
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 0 }), 3);
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 1 }), 2);
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 3 }), 1);
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 0, owner: 'p2' }), 3); // 他人の得意曲でも同じ点
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 0, owner: 'p1' }), 3);
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 0, qIndex: 25 }), 6); // 2倍
  assert.equal(calcPoints({ ...base, kind: 'correct', level: 0, qIndex: 24 }), 3);
  assert.equal(calcPoints({ ...base, kind: 'artist', level: 0 }), 0); // アーティストだけは1点ゾーンから
  assert.equal(calcPoints({ ...base, kind: 'artist', level: 1 }), 0);
  assert.equal(calcPoints({ ...base, kind: 'artist', level: 2 }), 1);
  assert.equal(calcPoints({ ...base, kind: 'artist', level: 3 }), 1);
  assert.equal(calcPoints({ ...base, kind: 'artist', level: 2, qIndex: 25 }), 2); // 2倍
  assert.equal(calcPoints({ ...base, kind: 'wrong', level: 0 }), 0);
  assert.equal(calcPoints({ ...base, kind: 'wrong', level: 0, wrongPenalty: true }), 0); // 古い設定が残っていても減点しない
  assert.deepEqual(totals(players.slice(0, 2), [{ playerId: 'p1', delta: 3 }, { playerId: 'p1', delta: -1 }, { playerId: 'p2', delta: 2 }]), { p1: 2, p2: 2 });
});

test('ヒント段階', () => {
  assert.deepEqual([0, 7.9, 8, 14, 15, 22, 29].map(hintLevel), [0, 0, 1, 1, 2, 3, 3]);
});

// ---- 実データ ----
const dataPath = new URL('../data/songs.json', import.meta.url);
test('実データ: 全曲の表記・読み・別名がセルフマッチ、4択が作れる', { skip: !existsSync(dataPath) }, () => {
  const db = JSON.parse(readFileSync(dataPath, 'utf8'));
  for (const s of db.songs) {
    for (const t of [s.title, s.titleYomi, ...s.titleAliases].filter(Boolean)) assert.equal(judge(s, { title: t }).result, 'correct', `${s.title}: ${t}`);
    for (const a of [s.artist, s.artistYomi, ...s.artistAliases].filter(Boolean)) assert.ok(judge(s, { artist: a }).artistOk, `${s.artist}: ${a}`);
    assert.equal(makeChoices(db, s, makeRng(1)).length, 4);
  }
  const q = buildQuestions(db, { mode: 'artist', count: 30, players, picks: Object.fromEntries(players.map((p, i) => [p.id, [db.artists[i * 3].name, db.artists[i * 3 + 1].name]])) }, makeRng(1));
  assert.equal(q.length, 30);
  assert.ok(db.songs.filter((s) => s.hit2026).length >= 30, '2026ヒットが30曲以上');
});

// ---- 音声回答 ----
import { judgeSpoken } from '../js/match.js';
test('音声回答: アーティスト名や前後の言葉が付いても判定', () => {
  assert.equal(judgeSpoken(lemon, ['米津玄師のレモン']).result, 'correct');
  assert.equal(judgeSpoken(lemon, ['えーっとレモンかな']).result, 'correct');
  assert.equal(judgeSpoken(lemon, ['メロン', 'レモン']).result, 'correct'); // 2番目の候補で一致
  assert.equal(judgeSpoken(pretender, ['ヒゲダンのプリテンダー']).result, 'correct');
  assert.equal(judgeSpoken(lemon, ['米津玄師']).result, 'artist');
  assert.equal(judgeSpoken(mrs, ['ミセスの青と夏']).result, 'artist');
  assert.equal(judgeSpoken(lemon, ['マリーゴールド']).result, 'wrong');
  assert.equal(judgeSpoken(lemon, []).result, 'wrong');
  assert.equal(judgeSpoken(lemon, ['マリーゴールド']).heard, 'マリーゴールド');
});

// ---- アーティストの偏り対策 ----
const realDb = JSON.parse(readFileSync(new URL('../data/songs.json', import.meta.url)));
const artistOf = (db, q) => db.songs.find((s) => s.id === q.songId).artist;
const maxCount = (db, qs) => Math.max(...Object.values(qs.reduce((c, q) => ((c[artistOf(db, q)] = (c[artistOf(db, q)] || 0) + 1), c), {})));

test('同じアーティストは上限まで（実データの2026トップ100・ミックス）', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const h = buildQuestions(realDb, { mode: 'hits', count: 30, maxPerArtist: 2 }, makeRng(seed));
    assert.equal(h.length, 30);
    assert.ok(maxCount(realDb, h) <= 2, `hits seed${seed}`);
    const m = buildQuestions(realDb, { mode: 'mix', count: 30, maxPerArtist: 1 }, makeRng(seed));
    assert.equal(m.length, 30);
    assert.ok(maxCount(realDb, m) <= 1, `mix seed${seed}`);
  }
});

test('上限で足りない時は妥協して問題数を確保', () => {
  const db = fakeDb(); // hit2026 は20組×1曲
  const h = buildQuestions(db, { mode: 'mix', count: 30, maxPerArtist: 1 }, makeRng(1)); // 20組しかない
  assert.equal(h.length, 30);
});

test('除外アーティストは出さない（全モード・選択肢も）', () => {
  const exA = new Set(['Mrs. GREEN APPLE', 'HANA']);
  for (const mode of ['hits', 'mix']) {
    const q = buildQuestions(realDb, { mode, count: 30, excludeArtists: exA }, makeRng(9));
    assert.equal(q.length, 30);
    assert.ok(q.every((x) => !exA.has(artistOf(realDb, x))), mode);
  }
  for (let seed = 1; seed <= 20; seed++) assert.ok(artistChoices(realDb, makeRng(seed), 8, 0, 0, exA).every((n) => !exA.has(n)));
});

test('ゲーム途中の除外: まだ出ていない問題だけ差し替え', () => {
  const q = buildQuestions(realDb, { mode: 'hits', count: 30 }, makeRng(5));
  const from = 10;
  const target = artistOf(realDb, q.find((x, i) => i >= from));
  const exA = new Set([target]);
  const { questions, replaced } = replaceArtists(realDb, q, from, { mode: 'hits', excludeArtists: exA, maxPerArtist: 2 }, makeRng(6));
  assert.ok(replaced >= 1);
  assert.equal(questions.length, 30);
  assert.deepEqual(questions.slice(0, from), q.slice(0, from)); // 出題済みはそのまま
  assert.ok(questions.slice(from).every((x) => !exA.has(artistOf(realDb, x))));
  assert.equal(new Set(questions.map((x) => x.songId)).size, 30); // 重複なし
});

test('ヒント2はアーティスト頭文字だけ（曲名の文字数は出さない）', () => {
  const h = hintTexts(lemon, 2, null);
  assert.equal(h.length, 2);
  assert.equal(h[1], 'アーティスト頭文字「米」');
  assert.ok(!h.join('').includes('文字数') && !/\d+文字/.test(h.join('')));
});

test('変な音問題: 設定ごとの出方と得点', () => {
  const rng = makeRng(3);
  assert.equal(pickFx('off', rng), null);
  for (let i = 0; i < 50; i++) assert.ok(['fast', 'slow', 'reverse'].includes(pickFx('always', rng)));
  let n = 0;
  for (let i = 0; i < 4000; i++) if (pickFx('some', rng)) n++;
  assert.ok(Math.abs(n / 4000 - FX_RATE) < 0.03, `ときどき ${n / 4000}`);
  const base = { kind: 'correct', level: 0, qIndex: 0, count: 30 };
  assert.equal(calcPoints({ ...base }), 3);
  assert.equal(calcPoints({ ...base, fx: 'reverse' }), 4); // +1
  assert.equal(calcPoints({ ...base, fx: 'fast', qIndex: 29 }), 8); // ラスト5問は2倍
  assert.equal(calcPoints({ ...base, kind: 'artist', level: 2, fx: 'fast' }), 1); // アーティストだけは対象外
});

test('紅白モード: 指定の開催年に紅白で歌われた曲だけ', () => {
  const q = buildQuestions(realDb, { mode: 'kohaku', count: 30, kohakuMin: 2024, kohakuMax: 2026, maxPerArtist: 2 }, makeRng(4));
  assert.equal(q.length, 30);
  for (const x of q) {
    const s = realDb.songs.find((t) => t.id === x.songId);
    assert.ok(s.kohaku.some((y) => y >= 2024 && y <= 2026), s.title);
  }
  const only2026 = candidates(realDb, { mode: 'kohaku', kohakuMin: 2026, kohakuMax: 2026 });
  assert.ok(only2026.length >= 40 && only2026.every((s) => s.kohaku.includes(2026)));
});

test('得意アーティストの全件リスト: 年代で絞り込み・除外・曲の多い順', () => {
  const all = artistList(realDb);
  assert.equal(all.length, realDb.artists.filter((a) => a.songIds.some((id) => realDb.songs.find((s) => s.id === id)?.pool)).length); // ボカロだけのアーティストは除く
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].n >= all[i].n);
  const exA = new Set([all[0].name]);
  assert.ok(!artistList(realDb, { excludeArtists: exA }).some((a) => a.name === all[0].name));
  const old = artistList(realDb, { yearMin: 1970, yearMax: 1989 });
  assert.ok(old.length > 0 && old.length < all.length);
});

test('漢字の別名: 英字・かなの曲名に漢字で答えても正解（実データ）', () => {
  const find = (t, a) => realDb.songs.find((s) => s.title === t && s.artist === a);
  const hanabi = find('HANABI', 'Mr.Children');
  assert.equal(judge(hanabi, { title: '花火' }).result, 'correct');
  assert.equal(judgeSpoken(hanabi, ['花火']).result, 'correct');
  assert.equal(judge(hanabi, { title: 'はなび' }).result, 'correct');
  assert.equal(judge(hanabi, { title: '花見' }).result, 'wrong');
  const s = realDb.songs.find((x) => x.title === 'TSUNAMI');
  assert.equal(judge(s, { title: '津波' }).result, 'correct');
  // 長音を落とした読みで別の漢字に当たらない（「ハニー」→「埴」など）
  for (const x of realDb.songs) for (const a of x.titleAliases || []) assert.notEqual(a, '埴', x.title);
});

test('ボカロ曲: ふだんは出ない（出題・4択・アーティスト一覧）。追加オプションで候補に入る', () => {
  const vocOnly = new Set(realDb.songs.filter((s) => s.vocaloid && !s.pool).map((s) => s.id));
  assert.ok(vocOnly.size > 100);
  for (const mode of ['artist', 'mix', 'hits', 'kohaku']) {
    for (let seed = 1; seed <= 5; seed++) {
      const q = buildQuestions(realDb, { mode, count: 30, players, picks: {} }, makeRng(seed));
      assert.ok(q.every((x) => !vocOnly.has(x.songId)), `${mode} seed${seed}`);
    }
  }
  // オプションを入れると、ミックス・得意アーティストの候補に入る（2026トップ100・紅白には入らない）
  assert.equal(candidates(realDb, { mode: 'mix', includeVoca: true }).filter((s) => vocOnly.has(s.id)).length, vocOnly.size);
  assert.equal(candidates(realDb, { mode: 'hits', includeVoca: true }).filter((s) => vocOnly.has(s.id)).length, 0);
  assert.equal(candidates(realDb, { mode: 'kohaku', includeVoca: true }).filter((s) => vocOnly.has(s.id)).length, 0);
  let seen = 0;
  for (let seed = 1; seed <= 5; seed++) seen += buildQuestions(realDb, { mode: 'mix', count: 30, includeVoca: true, yearMin: 2008 }, makeRng(seed)).filter((x) => vocOnly.has(x.songId)).length;
  assert.ok(seen > 0, 'ミックスにボカロ曲が混ざる');
  // 4択のはずれ: 普段の曲 → ボカロだけの曲を含まない / ボカロの曲 → ボカロ曲から
  const vocTitles = new Set(realDb.songs.filter((s) => vocOnly.has(s.id)).map((s) => s.title));
  const normal = realDb.songs.find((s) => s.pool && !s.vocaloid);
  for (let seed = 1; seed <= 20; seed++) assert.ok(makeChoices(realDb, normal, makeRng(seed)).every((t) => t === normal.title || !vocTitles.has(t) || realDb.songs.some((s) => s.title === t && s.pool)));
  const voc = realDb.songs.find((s) => vocOnly.has(s.id));
  const vc = makeChoices(realDb, voc, makeRng(2));
  assert.equal(vc.length, 4);
  assert.ok(vc.every((t) => realDb.songs.some((s) => s.title === t && s.vocaloid)));
  // 得意アーティストの一覧: ボカロだけのボカロPは、オプションを入れた時だけ出る
  const vocOnlyArtists = realDb.artists.filter((a) => a.songIds.every((id) => vocOnly.has(id)));
  assert.ok(vocOnlyArtists.length > 0);
  const off = new Set(artistList(realDb).map((a) => a.name));
  const on = new Set(artistList(realDb, { includeVoca: true }).map((a) => a.name));
  assert.ok(vocOnlyArtists.every((a) => !off.has(a.name) && on.has(a.name)));
});

test('得意アーティスト「ボカロ（全般）」: オプションを入れた時だけ選べて、選ぶとボカロ曲が得意曲になる', () => {
  assert.ok(!artistList(realDb).some((a) => a.name === VOCA_PICK));
  const on = artistList(realDb, { includeVoca: true });
  assert.equal(on[0].name, VOCA_PICK); // 先頭に出る
  assert.equal(on[0].n, realDb.songs.filter((s) => s.vocaloid).length);
  const two = [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }];
  const q = buildQuestions(realDb, { mode: 'artist', count: 30, players: two, picks: { a: [VOCA_PICK], b: ['嵐'] }, includeVoca: true, maxPerArtist: 2 }, makeRng(3));
  const mine = q.filter((x) => x.owner === 'a').map((x) => realDb.songs.find((s) => s.id === x.songId));
  assert.equal(mine.length, 15); // 30問を2人で半分ずつ
  assert.ok(mine.every((s) => s.vocaloid));
});

test('版の番号: index.html と js/app.js の ?v= がそろっている（ずれると古いファイルが使われ続ける）', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const vs = new Set([...html.matchAll(/\?v=([0-9a-z]+)/g), ...app.matchAll(/\.js\?v=([0-9a-z]+)/g)].map((m) => m[1]));
  assert.equal(vs.size, 1, [...vs].join(', '));
});

// ---- 知名度の精査ツール ----
test('知名度の精査: 曲名の比較と、根拠が強い元', async () => {
  const { baseTitle, strongSrc } = await import('../tools/check-popularity.mjs');
  assert.equal(baseTitle('ヒバナ -Reloaded-'), baseTitle('ヒバナ'));
  assert.equal(baseTitle('モザイクロール (feat. GUMI)'), baseTitle('モザイクロール'));
  assert.equal(baseTitle('Lemon - Single'), 'lemon');
  for (const x of ['top2024', 'k77', 'y2005', 'heisei', 'karaoke', '90s']) assert.ok(strongSrc(x), x);
  for (const x of ['y2019', 'rock2023', 'anime2022', 'idol10s', 'vocbest']) assert.ok(!strongSrc(x), x);
});

test('英字の曲名はカナ読みでも正解（KING ← きんぐ）、読みの無い英字の曲は出題対象に無い', () => {
  const db = JSON.parse(readFileSync(new URL('../data/songs.json', import.meta.url)));
  const king = db.songs.find((s) => s.title === 'KING');
  assert.equal(judge(king, { title: 'きんぐ' }).result, 'correct');
  assert.equal(judgeSpoken(king, ['キング']).result, 'correct');
  const noYomi = db.songs.filter((s) => (s.pool || s.vocaloid || s.anime) && /[A-Za-z]/.test(s.title) && !s.titleYomi && !(s.titleAliases || []).some((a) => /^[ァ-ヿぁ-ゖー・\s]+$/.test(a)));
  assert.deepEqual(noYomi.map((s) => s.title), []);
  // アーティスト名も（Orangestar ← おれんじすたー）
  const orange = db.songs.find((s) => s.artist === 'Orangestar');
  assert.equal(judge(orange, { artist: 'おれんじすたー' }).artistOk, true);
  const noArtistYomi = db.songs.filter((s) => (s.pool || s.vocaloid || s.anime) && /[A-Za-z]/.test(s.artist) && !s.artistYomi && !(s.artistAliases || []).some((a) => /^[ァ-ヿぁ-ゖー・\s]+$/.test(a)));
  assert.deepEqual([...new Set(noArtistYomi.map((s) => s.artist))], []);
});

test('アニソンモード: アニソンの曲だけ・年代の範囲・アニソンだけの曲は普段のモードに出ない・4択はアニソンから', () => {
  const db = JSON.parse(readFileSync(new URL('../data/songs.json', import.meta.url)));
  const anime = candidates(db, { mode: 'anime' });
  assert.ok(anime.length >= 200, `アニソン ${anime.length}曲`);
  assert.ok(anime.every((s) => s.anime));
  assert.ok(candidates(db, { mode: 'anime', yearMin: 2010, yearMax: 2019 }).every((s) => s.year >= 2010 && s.year <= 2019));
  const mix = new Set(candidates(db, { mode: 'mix' }).map((s) => s.id));
  assert.ok(anime.filter((s) => !s.pool).every((s) => !mix.has(s.id)));
  const only = anime.find((s) => !s.pool);
  const ch = makeChoices(db, only, makeRng(3));
  assert.ok(ch.every((t) => db.songs.some((s) => s.title === t && s.anime)), ch.join(','));
  const qs = buildQuestions(db, { mode: 'anime', count: 30, players: [{ id: 'p0' }] }, makeRng(5));
  assert.equal(qs.length, 30);
  assert.ok(qs.every((q) => db.songs.find((s) => s.id === q.songId).anime));
});

test('得意アーティスト: ボカロ（全般）は選んだアーティスト1組分として交互に出る・同じボカロPは続かない', () => {
  const db = JSON.parse(readFileSync(new URL('../data/songs.json', import.meta.url)));
  const by = (id) => db.songs.find((s) => s.id === id);
  const others = ['米津玄師', 'YOASOBI'];
  let voca = 0, other = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const qs = buildQuestions(db, { mode: 'artist', count: 30, players: [{ id: 'p0' }, { id: 'p1' }], picks: { p0: [VOCA_PICK, ...others], p1: ['あいみょん'] }, includeVoca: true, maxPerArtist: 2 }, makeRng(seed));
    const mine = qs.filter((q) => q.owner === 'p0').map((q) => by(q.songId));
    for (const s of mine) others.includes(s.artist) ? other++ : voca++;
    const per = {};
    for (const s of mine.filter((s) => !others.includes(s.artist))) per[s.artist] = (per[s.artist] || 0) + 1;
    assert.ok(Math.max(0, ...Object.values(per)) <= 1, `同じボカロPが1ゲームに複数: ${JSON.stringify(per)}`);
  }
  assert.ok(voca > other * 0.3 && voca < other, `ボカロ ${voca} / ほか ${other}`); // 3組のうち1組分くらい
});
