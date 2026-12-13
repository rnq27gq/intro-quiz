// 文字の正規化・ヒントのかぶり／無効判定・回答の判定（DOMに依存しない）

/** 比較用に正規化: 全角半角・大文字小文字・カタカナ→ひらがな・空白や記号を除去 */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・･.,、。!！?？「」『』()（）\[\]【】"'`~〜\-_/]/g, '');
}

/** お題文字列 "表記|よみ" を {text, yomi} に */
export function parseWord(raw) {
  const [text, yomi] = String(raw).split('|');
  return { text, yomi: yomi || text };
}

/** お題の比較キー（表記・よみ） */
const keys = (word) => [...new Set([normalize(word.text), normalize(word.yomi)])].filter(Boolean);

/** ヒントが無効か: 空・お題そのもの・お題を含む／お題の一部（2文字以上） */
export function invalidReason(clue, word) {
  const c = normalize(clue);
  if (!c) return '空欄';
  for (const k of keys(word)) {
    if (c === k) return 'お題そのもの';
    if (c.includes(k)) return 'お題を含む';
    if (c.length >= 2 && k.includes(c)) return 'お題の一部';
  }
  // 漢字1文字でもお題の表記に含まれていれば同じ言葉の仲間とみなす（例: 雪だるま ← 雪）
  if (/^\p{Script=Han}+$/u.test(c) && normalize(word.text).includes(c)) return 'お題の一部';
  return '';
}

/**
 * ヒント一覧を自動チェック
 * @param {{by:string,text:string}[]} clues
 * @returns {{by:string,text:string,ok:boolean,reason:string}[]} reason: '' | 'かぶり' | invalidReason
 */
export function checkClues(clues, word) {
  const count = {};
  for (const c of clues) {
    const k = normalize(c.text);
    if (k) count[k] = (count[k] || 0) + 1;
  }
  return clues.map((c) => {
    const inv = invalidReason(c.text, word);
    const reason = inv || (count[normalize(c.text)] > 1 ? 'かぶり' : '');
    return { ...c, ok: !reason, reason };
  });
}

/** 回答が正解か（表記かよみと一致。「〜です」などの語尾は許す） */
export function judgeGuess(guess, word) {
  const g = normalize(guess);
  if (!g) return false;
  const ks = keys(word);
  return ks.includes(g) || ks.includes(g.replace(/(です|かな|でしょう|だと思う|だ)$/, ''));
}
