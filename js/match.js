// 回答テキストの正規化と曖昧一致判定（ブラウザ/Node 共通の純関数）

const SMALL_KANA = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ッ: 'ツ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ' };

export function normalize(s) {
  if (!s) return '';
  let t = String(s).normalize('NFKC').toLowerCase();
  // ひらがな → カタカナ
  t = t.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  // 表記揺れ吸収
  t = t.replace(/ヴァ/g, 'バ').replace(/ヴィ/g, 'ビ').replace(/ヴェ/g, 'ベ').replace(/ヴォ/g, 'ボ').replace(/ヴ/g, 'ブ').replace(/[ァィゥェォャュョッヮヵヶ]/g, (c) => SMALL_KANA[c]);
  t = t.replace(/ヲ/g, 'オ').replace(/ヅ/g, 'ズ').replace(/ヂ/g, 'ジ');
  // 空白・記号・長音を除去
  t = t.replace(/[\s　ー〜~\-‐‑–—―・･.,、。!?'"`’“”&＆:;\/\\()（）［］\[\]「」『』【】*＊…♪☆★#=_+]/g, '');
  return t;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/** 正解の長さに応じた許容誤字数 */
export function allowedErrors(len) {
  if (len <= 3) return 0;
  if (len <= 7) return 1;
  return Math.floor(len * 0.2);
}

/** 副題（〜…〜, (…)）を落とした表記も候補に加える */
function expand(cands) {
  const out = new Set();
  for (const c of cands) {
    if (!c) continue;
    out.add(c);
    const base = String(c).split(/\s*[（(〜~～\[]/)[0];
    if (base && base !== c) out.add(base);
  }
  return [...out];
}

/**
 * @param partial true なら前方一致も許す（アーティストの「よねづ」「ばっく」等）
 */
export function isMatch(input, candidates, partial = false, slack = 4) {
  const n = normalize(input);
  if (!n) return false;
  for (const c of expand(candidates)) {
    const nc = normalize(c);
    if (!nc) continue;
    if (n === nc) return true;
    // 「レモンです」のように正解を含む入力（羅列による総当たりは長さで防ぐ）
    if (nc.length >= 2 && n.includes(nc) && n.length <= nc.length + slack) return true;
    if (levenshtein(n, nc) <= allowedErrors(nc.length)) return true;
    if (partial && n.length >= Math.max(3, Math.ceil(nc.length * 0.4)) && nc.startsWith(n)) return true;
  }
  return false;
}

export function titleCandidates(song) {
  return [song.title, song.titleYomi, ...(song.titleAliases || [])];
}
export function artistCandidates(song) {
  return [song.artist, song.artistYomi, ...(song.artistAliases || [])];
}

/**
 * 回答判定
 * @returns {{titleOk:boolean, artistOk:boolean, result:'correct'|'artist'|'wrong'}}
 */
export function judge(song, { title = '', artist = '' } = {}) {
  const titleOk = isMatch(title, titleCandidates(song));
  const artistOk = isMatch(artist, artistCandidates(song), true);
  return { titleOk, artistOk, result: titleOk ? 'correct' : artistOk ? 'artist' : 'wrong' };
}

/**
 * 音声認識の結果（候補の文字列いくつか）で判定する。
 * 「米津玄師のレモン」「えーっとレモンかな」のように、アーティスト名や前後の言葉が付いても拾う。
 * @param alts 認識候補（確からしい順）
 * @returns {{titleOk:boolean, artistOk:boolean, result:'correct'|'artist'|'wrong', heard:string}}
 */
export function judgeSpoken(song, alts = []) {
  const titles = titleCandidates(song);
  const artists = expand(artistCandidates(song)).map(normalize).filter((a) => a.length >= 2);
  let artistOk = false;
  let artistHeard = '';
  for (const raw of alts) {
    const n = normalize(raw);
    if (!n) continue;
    // アーティスト名が含まれていれば取り除いて、残りを曲名として判定
    let rest = n;
    const a = artists.find((x) => n.includes(x));
    if (a) {
      artistOk = true;
      artistHeard ||= raw;
      rest = n.replace(a, '').replace(/^ノ|ノ$/g, '');
    }
    if (isMatch(rest, titles, false, 8) || isMatch(n, titles, false, 8)) {
      return { titleOk: true, artistOk, result: 'correct', heard: raw };
    }
    if (!a && isMatch(n, artistCandidates(song), true)) { artistOk = true; artistHeard ||= raw; }
  }
  const heard = artistHeard || alts.find((x) => x && x.trim()) || '';
  return { titleOk: false, artistOk, result: artistOk ? 'artist' : 'wrong', heard };
}
