// 文字の正規化・ヒントのかぶり／無効判定・回答の判定（DOMに依存しない）
//
// ヒントのルール（README「ヒントのルール」と同じ）
//   OK: 1単語。固有名詞・数字・略語・擬音語・記号もOK（例: 007、$、SNS、ニャー）
//   無効: お題そのもの／同じ読みの言葉、お題の一部・お題を含む言葉（同じ仲間の言葉）、
//         お題を外国語にしただけ、作った言葉、読み方や文字数についてのヒント、2単語以上
//   かぶり: 同じ言葉は全部消える。表記ゆれ（いぬ/イヌ）・送り仮名や活用違い（赤/赤い）・
//           長音や小さい字の違い（にゃー/にゃあ）も同じ言葉とみなす。漢字とかな（犬/いぬ）・書き間違いは人が判断

const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ', ゕ: 'か', ゖ: 'け' };

/** 比較用に正規化: 全角半角・大文字小文字・カタカナ→ひらがな・空白や記号を除去 */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・･.,、。!！?？「」『』()（）\[\]【】"'`~〜\-_/]/g, '');
}

/** ゆるい比較用: 長音・小さい字の違いを無視（にゃー = にゃあ、ぼうし = ぼーし、しっぽ = しつぽ） */
export function loose(s) {
  const n = normalize(s).replace(/[ぁぃぅぇぉっゃゅょゎゕゖ]/g, (c) => SMALL[c]);
  // 「ー」は直前の母音に置き換わる（にゃー→nyaa）。おう/えい は おお/ええ と同じ扱い。おばさん/おばあさん は別の言葉のまま
  return romaji(n).replace(/ou/g, 'oo').replace(/ei/g, 'ee');
}

/** お題文字列 "表記|よみ" を {text, yomi} に */
export function parseWord(raw) {
  const [text, yomi] = String(raw).split('|');
  return { text, yomi: yomi || text };
}

const isHan = (s) => /^\p{Script=Han}+$/u.test(s);
const isLatin = (s) => /^[a-z]+$/.test(s);

/** 編集距離（短い文字列用） */
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

// ひらがな → ローマ字（外国語にしただけのヒントを見つけるため。ヘボン式ざっくり）
const ROMA = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', しゃ: 'sha', しゅ: 'shu', しょ: 'sho', ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo', みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo', びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo', てぃ: 'ti', でぃ: 'di', ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo', ゔぁ: 'va', ゔぃ: 'vi', ゔ: 'vu', しぇ: 'she', じぇ: 'je', ちぇ: 'che', つぁ: 'tsa',
};
const KANA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
const KROM = 'a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa o n ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po'.split(' ');
export function romaji(hira) {
  let out = '';
  const s = normalize(hira);
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (ROMA[two]) { out += ROMA[two]; i++; continue; }
    const c = s[i];
    if (c === 'っ') { out += '*'; continue; } // 次の子音を重ねる（下で処理）
    if (c === 'ー') { out += out.slice(-1); continue; }
    const k = KANA.indexOf(c);
    out += k >= 0 ? KROM[k] : c;
  }
  return out.replace(/\*(.)/g, '$1$1');
}
/** 外国語とローマ字のゆるい比較用: 子音のゆれ（c/k, l/r, v/b, ph/f）と母音の重なりを吸収 */
const latinKey = (s) => s.replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/ck|c|q/g, 'k').replace(/l/g, 'r').replace(/v/g, 'b')
  .replace(/x/g, 'ks').replace(/(.)\1+/g, '$1');

/** お題の比較キー（表記・よみ） */
const keys = (word) => [...new Set([normalize(word.text), normalize(word.yomi)])].filter(Boolean);

const SOUND_HINT = /(\d+|[一二三四五六七八九十]+)(文字|もじ)|頭文字|(最初|最後)の(文字|字)|で(始|はじ)まる|で(終|お)わる|(逆|さか)さ?から読|ローマ字で/;

/**
 * ヒントが無効な理由（無効でなければ ''）
 * お題と比べて機械的にわかるものだけ。作った言葉・外国語（英語以外や意訳）・同音異義語（漢字）は確認画面で人が消す
 */
export function invalidReason(clue, word) {
  const raw = String(clue ?? '').normalize('NFKC').trim();
  if (!raw) return '空欄';
  if (SOUND_HINT.test(raw)) return '読み・文字数のヒント';
  if (/\s/.test(raw)) return '2単語以上';
  const c = normalize(raw);
  if (!c) return ''; // 記号だけ（$ や ! など）はOK
  const lc = loose(raw);
  // お題をローマ字・英語にしただけ（例: バナナ←banana、ピザ←pizza、ライオン←lion）。
  // 発音が離れた英語（cake・coffee 等）や英語以外は誤判定を避けるため機械では見ない → 確認画面で人が消す
  if (isLatin(c) && c.length >= 3) {
    const rr = romaji(word.yomi);
    const r = latinKey(rr);
    const l = latinKey(c);
    if (c === rr || c === rr.replace(/(.)\1+/g, '$1') || (l === r && l.length >= 4) || (Math.min(l.length, r.length) >= 6 && distance(l, r) <= 1)) return 'お題をローマ字・外国語にしただけ';
  }
  const t = normalize(word.text);
  const y = normalize(word.yomi);
  if (c === t || c === y || (!isLatin(c) && lc.length >= 2 && (lc === loose(t) || lc === loose(y)))) return 'お題と同じ言葉・同じ読み';
  // お題を含む言葉（例: 車→電車、ラーメン→カップラーメン、おばけ→おばけやしき）
  // かなだけの一致は偶然が多い（ウシ→ぼうし、てんし→じてんしゃ）ので、4文字以上か、3文字で頭が同じ時だけ
  const hasHan = (x) => /\p{Script=Han}/u.test(x);
  const kanaHit = (big, small) => (small.length >= 4 && big.includes(small)) || (small.length === 3 && big.startsWith(small));
  if (hasHan(t) ? c.includes(t) : isLatin(t) ? t.length >= 4 && c.includes(t) : kanaHit(c, t)) return 'お題を含む言葉';
  // 漢字のお題の読みとの一致は偶然が多い（しんかんせん←進化＝しんか）ので5文字以上
  if (y !== t && y.length >= 5 && c.includes(y)) return 'お題を含む言葉';
  // お題の一部（例: 電車←車、雪だるま←だるま、目覚まし時計←時計）
  //   漢字のお題の「読み」とかなのヒントの一致は偶然が多い（ちょう→しゅっちょう）ので5文字以上
  for (const k of y !== t ? [t, y] : [t]) {
    const min = k === y && y !== t ? 5 : 3; // しょうじ←精進料理 のような偶然を避ける
    if (hasHan(c) ? k.includes(c) : isLatin(c) ? c.length >= 4 && k.includes(c) : c.length >= min && (k.startsWith(c) || k.endsWith(c)) && k !== c) return 'お題の一部';
  }
  // 漢字1文字でもお題の表記に含まれていれば同じ仲間の言葉（例: 雪だるま←雪）
  if (isHan(c) && normalize(word.text).includes(c)) return 'お題の一部';
  return '';
}

/** 2つのヒントが「同じ言葉」とみなされるか（理由。違えば ''） */
export function sameReason(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return na === nb && String(a).trim() === String(b).trim() && String(a).trim() ? 'かぶり' : '';
  if (na === nb) return 'かぶり';
  const la = loose(a);
  const lb = loose(b);
  if (la === lb) return 'かぶり（表記ちがい）';
  // 送り仮名・活用違い（赤/赤い、走る/走った）: 漢字部分が同じで、残りがひらがなだけ
  //   残りが3文字以上なら別の言葉（雪/雪だるま、赤ちゃん/赤ずきん）
  const stem = (x) => { const m = String(x).normalize('NFKC').trim().match(/^(.*\p{Script=Han})([\u3041-\u3096]{0,2})$/u); return m ? m[1] : ''; };
  const sa = stem(a);
  if (sa && sa === stem(b)) return 'かぶり（同じ仲間の言葉）';
  // ひらがなの語尾違い（あか/あかい、きれい/きれいな）
  const [s, l] = na.length <= nb.length ? [na, nb] : [nb, na];
  if (s.length >= 2 && l.startsWith(s) && /^(い|な|く|しい|かった|って|った)$/.test(l.slice(s.length))) return 'かぶり（同じ仲間の言葉）';
  return '';
}

/**
 * ヒント一覧を自動チェック
 * @param {{by:string,text:string}[]} clues
 * @returns {{by:string,text:string,ok:boolean,reason:string}[]}
 */
export function checkClues(clues, word) {
  return clues.map((c, i) => {
    const inv = invalidReason(c.text, word);
    let reason = inv;
    if (!reason) {
      for (let j = 0; j < clues.length && !reason; j++) {
        if (j !== i && clues[j].by !== c.by) reason = sameReason(c.text, clues[j].text);
        // 同じ人の2つのヒント（3人プレイ）どうしは比べない
      }
    }
    return { ...c, ok: !reason, reason };
  });
}

/** 回答が正解か（表記かよみと一致。長音・小さい字の違いと「〜です」などの語尾は許す） */
export function judgeGuess(guess, word) {
  const g = normalize(guess);
  if (!g) return false;
  const ks = keys(word);
  const g2 = g.replace(/(です|かな|でしょう|だと思う|だ)$/, '');
  return ks.includes(g) || ks.includes(g2) || ks.some((k) => k.length >= 3 && (loose(k) === loose(g) || loose(k) === loose(g2)));
}
