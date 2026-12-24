// ゲーム進行のルール（DOMに依存しない）
import { parseWord, normalize } from './match.js';

export const WORDS_PER_CARD = 5;

/** 再現できる乱数（中断・再開しても同じ山札になるように） */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 難易度に合うお題（"表記|よみ" の配列） */
export function wordsFor(db, level) {
  if (level === 'easy') return db.easy;
  if (level === 'normal') return db.normal;
  if (level === 'hard') return db.hard;
  return [...db.easy, ...db.normal]; // ミックス = かんたん＋ふつう
}

/**
 * 山札を作る。1枚のカードに5つのお題。出題済み(exclude)は後回し
 * @returns {{cards:string[][], pool:string[]}} pool: 入れ替え用の残り
 */
export function buildDeck(words, { cards, exclude = new Set(), rng }) {
  const uniq = [...new Set(words)];
  const fresh = shuffle(uniq.filter((w) => !exclude.has(parseWord(w).text)), rng);
  const used = shuffle(uniq.filter((w) => exclude.has(parseWord(w).text)), rng);
  const all = [...fresh, ...used];
  const deck = [];
  for (let i = 0; i < cards; i++) deck.push(all.slice(i * WORDS_PER_CARD, (i + 1) * WORDS_PER_CARD));
  return { cards: deck, pool: all.slice(cards * WORDS_PER_CARD) };
}

/** 回答者以外を、回答者の次の席から順に（スマホを回す順）。運転手がいれば一番最後 */
export function giversFor(players, guesserIdx, driverId = '') {
  const n = players.length;
  const ids = Array.from({ length: n - 1 }, (_, i) => players[(guesserIdx + 1 + i) % n].id);
  if (!driverId || !ids.includes(driverId)) return ids;
  return [...ids.filter((id) => id !== driverId), driverId];
}

/**
 * 運転手の代わりにスマホを操作する人（運転手がいない、またはこの問題に関係しなければ ''）
 * - 運転手がヒントを出す番: 助手席の人。助手席の人が回答者なら、運転手の直前にヒントを書いた人（スマホを持っている人）
 * - 運転手が回答者の番: 助手席の人
 */
export function helperFor(config, guesserId, givers) {
  const { driver, navi } = config;
  if (!driver) return '';
  if (driver === guesserId) return navi || givers[0] || '';
  if (!givers.includes(driver)) return '';
  if (navi && navi !== guesserId && navi !== driver) return navi;
  return givers[givers.length - 2] || '';
}

/** 1人あたりのヒント数（3人のときは2つずつ書かないとヒントが少なすぎる） */
export const cluesPerGiver = (config) => config.perGiver || (config.players.length <= 3 ? 2 : 1);

/**
 * 1問の結果を反映（ゲーム状態をそのまま書き換える）
 * - ok: 成功 +1
 * - pass: そのカードだけ捨てる
 * - ng: そのカード＋山札の次の1枚も捨てる。次が無い（最後のカード）なら成功を1枚減らす
 * @returns {{lostCard:boolean, lostPoint:boolean}}
 */
export function resolve(game, result) {
  let lostCard = false;
  let lostPoint = false;
  game.idx += 1;
  if (result === 'ok') game.success += 1;
  if (result === 'ng') {
    if (game.idx < game.cards.length) {
      game.idx += 1;
      lostCard = true;
    } else if (game.success > 0) {
      game.success -= 1;
      lostPoint = true;
    }
  }
  game.turn += 1;
  return { lostCard, lostPoint };
}

export const remaining = (game) => Math.max(0, game.cards.length - game.idx);
/** 最初のカードの枚数（SOSで捨てたカードも数える） */
export const total = (game) => game.cards.length + (game.burned?.length || 0);

// ---------------- AI（6人目）のヒント ----------------
/** AIのヒント候補から1つ（候補が無いお題なら ''） */
export function pickAiClue(cands, rng = Math.random) {
  if (!cands?.length) return '';
  return cands[Math.floor(rng() * cands.length)];
}

// ---------------- 回答者の助け舟（SOS）※このアプリ独自のルール ----------------
export const SOS_TYPES = ['ai', 'revive', 'len'];

/** SOSを使えるか: 山札に次のカードがあること（使うと1枚捨てる） */
export const canSos = (game) => remaining(game) >= 2;

/** SOSで山札の次の1枚を捨てる */
export function sosBurn(game) {
  if (!canSos(game)) return false;
  game.burned = game.burned || [];
  game.burned.push(...game.cards.splice(game.idx + 1, 1));
  return true;
}

/**
 * この問題で使えるSOSの中身（使えないものは null）
 * @param cur 今の問題（checked: 確認後のヒント、aiClue: 出したAIのヒント、sos: 使ったSOS）
 * @param cands このお題のAIヒント候補
 */
export function sosOptions(cur, cands = []) {
  const used = new Set((cur.sos || []).map((x) => x.type));
  const shown = new Set([...(cur.checked || []).map((x) => normalize(x.text)), normalize(cur.aiClue || '')]);
  const ai = cands.find((t) => !shown.has(normalize(t))) || null;
  // 復活できるのは「かぶり」で消えたものだけ（お題そのものなどのルール違反は戻さない）
  const rv = (cur.checked || []).find((x) => !x.ok && /^かぶり/.test(x.reason || ''));
  const yomi = [...parseWord(cur.word).yomi.replace(/[^\p{Script=Hiragana}\p{Script=Katakana}ー]/gu, '')].length;
  return {
    ai: used.has('ai') ? null : ai,
    revive: used.has('revive') || !rv ? null : { text: rv.text, by: rv.by },
    len: used.has('len') || !yomi ? null : `ひらがなで${yomi}文字`,
  };
}
export const isOver = (game) => remaining(game) === 0;

/** 結果のひとこと（カード枚数が違っても同じ基準になるよう割合で） */
export function rating(success, total) {
  const r = total ? success / total : 0;
  if (success === total && total > 0) return 'パーフェクト！ 以心伝心のチーム';
  if (r >= 12 / 13) return 'ほぼ満点！ すばらしい';
  if (r >= 11 / 13) return 'お見事！ 息ぴったり';
  if (r >= 9 / 13) return 'いい感じ！ かなり通じ合ってる';
  if (r >= 7 / 13) return 'まずまず。次はもっといける';
  if (r >= 4 / 13) return 'これから伸びるチーム';
  return 'ドンマイ！ もう一回やろう';
}

/**
 * 回答者に読み上げる文（1文ずつ。idx は画面のヒントの番号、前置き・締めは -1）
 * @param {string[]} clues 残ったヒント
 * @param {number} removed 消えたヒントの数
 */
export function clueSpeech(name, clues, removed) {
  if (!clues.length) return [{ text: `${name}さん、ヒントは全部消えてしまいました`, idx: -1 }];
  return [
    { text: `${name}さんへのヒントは、${clues.length}つです`, idx: -1 },
    ...clues.map((t, i) => ({ text: clues.length > 1 ? `${i + 1}つめ。${t}` : t, idx: i })),
    ...(removed ? [{ text: `かぶって消えたヒントは、${removed}つです`, idx: -1 }] : []),
  ];
}
