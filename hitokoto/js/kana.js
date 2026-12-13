// アプリ内キーボード（予測変換で前の人の言葉が見えないように、スマホのキーボードを使わない）
// 配列と、濁点・半濁点・小さい字の付け外し（DOMに依存しない）

// 印ごとの対応表（[付ける前, 付けた後]）
const PAIRS = {
  '゛': [...'かきくけこさしすせそたちつてとはひふへほう'].map((c, i) => [c, 'がぎぐげござじずぜぞだぢづでどばびぶべぼゔ'[i]]),
  '゜': [...'はひふへほ'].map((c, i) => [c, 'ぱぴぷぺぽ'[i]]),
  小: [...'あいうえおつやゆよわ'].map((c, i) => [c, 'ぁぃぅぇぉっゃゅょゎ'[i]]),
};

const toHira = (c) => (/[ァ-ヶ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 0x60) : c);
const toKata = (c) => (/[ぁ-ゖ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 0x60) : c);
export const kata = (s) => [...s].map(toKata).join('');

/**
 * 最後の1文字に ゛ ゜ 小 を付ける／外す（もう一度押すと元に戻る）
 * 例: か+゛→が、が+゛→か、ば+゜→ぱ、つ+小→っ。カタカナはカタカナのまま
 */
export function applyMark(text, mark) {
  if (!text) return text;
  const last = text.slice(-1);
  const isKata = /[ァ-ヶ]/.test(last);
  const h = toHira(last);
  const pairs = PAIRS[mark] || [];
  let out = null;
  for (const [a, b] of pairs) {
    if (h === a) out = b;
    else if (h === b) out = a;
  }
  // 濁点の文字に ゜（ば→ぱ）、半濁点の文字に ゛（ぱ→ば）
  if (out == null && mark === '゜') out = { ば: 'ぱ', び: 'ぴ', ぶ: 'ぷ', べ: 'ぺ', ぼ: 'ぽ' }[h] ?? null;
  if (out == null && mark === '゛') out = { ぱ: 'ば', ぴ: 'び', ぷ: 'ぶ', ぺ: 'べ', ぽ: 'ぼ' }[h] ?? null;
  if (out == null) return text;
  return text.slice(0, -1) + (isKata ? toKata(out) : out);
}

// 50音の配列（列ごと。'' は空き）。左から あ か さ た な は ま や ら わ
export const KANA_ROWS = [
  ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ'],
  ['い', 'き', 'し', 'ち', 'に', 'ひ', 'み', '', 'り', 'を'],
  ['う', 'く', 'す', 'つ', 'ぬ', 'ふ', 'む', 'ゆ', 'る', 'ん'],
  ['え', 'け', 'せ', 'て', 'ね', 'へ', 'め', '', 'れ', 'ー'],
  ['お', 'こ', 'そ', 'と', 'の', 'ほ', 'も', 'よ', 'ろ', '・'],
];
export const ABC_ROWS = [
  [...'1234567890'],
  [...'QWERTYUIOP'],
  [...'ASDFGHJKL&'],
  [...'ZXCVBNM!?$'],
  ['-', '.', '#', '%', '+', '@', '/', '(', ')', "'"],
];
export const MODES = ['hira', 'kata', 'abc'];
export const MODE_LABEL = { hira: 'ひらがな', kata: 'カタカナ', abc: 'ABC・123' };
export const MAX_LEN = 20;
