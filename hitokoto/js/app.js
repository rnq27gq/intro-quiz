// 画面遷移とゲーム進行（スマホ1台を回して遊ぶ）
import * as G from './game.js?v=20261213h';
import { parseWord, checkClues, judgeGuess, invalidReason } from './match.js?v=20261213h';
import * as S from './store.js?v=20261213h';
import * as V from './voice.js?v=20261213h';
import * as K from './kana.js?v=20261213h';

const $app = document.getElementById('app');
let db = null;
let aiDb = {}; // お題ごとのAIヒント候補（Claudeが事前に作成）
let st = null; // 永続化する状態
let resumeData = null;
const ui = { menu: false, rules: false, sos: false, toastTimer: 0, kb: { mode: 'hira', target: 'clue:0' }, vals: { key: '', clue: [], guess: '' } };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const save = () => S.saveState(st);
const players = () => st.config.players;
const pname = (id) => (id === 'ai' ? '🤖 AI' : players().find((p) => p.id === id)?.name || '?');
const game = () => st.game;
const cur = () => st.game.cur;
const guesser = () => players()[game().turn % players().length];
const word = () => parseWord(cur().word);
const LEVELS = { easy: 'かんたん', normal: 'ふつう', hard: 'むずかしい', mix: 'ミックス' };
// 運転手モード: 運転手はスマホを見ない。助手席（など）が代わりに操作する
const driverId = () => st.config.driver || '';
const isDriver = (id) => !!id && id === driverId();
const helper = () => G.helperFor(st.config, guesser().id, cur().givers);

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  clearTimeout(ui.toastTimer);
  ui.toastTimer = setTimeout(() => t.remove(), 2600);
}

// ---------------- 初期化 ----------------
function defaultConfig() {
  const names = S.loadNames();
  const n = names.length >= 3 ? names.length : 5;
  return { players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: names[i] || '' })), cards: 13, level: 'mix', perGiver: 0, speak: 'auto', rate: 1, ai: 'on', sos: 'on' };
}

async function init() {
  try {
    [db, aiDb] = await Promise.all([
      fetch('data/words.json', { cache: 'no-cache' }).then((r) => r.json()),
      fetch('data/ai-clues.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({})), // 読めなくても遊べる
    ]);
  } catch {
    $app.innerHTML = '<p class="loading">お題データを読み込めませんでした。電波の良い所で再読み込みしてください。</p>';
    return;
  }
  const saved = S.loadState();
  if (saved?.screen === 'play' && saved.game) resumeData = saved;
  st = { screen: 'setup', config: saved?.config || defaultConfig() };
  render();
}

// ---------------- 描画 ----------------
function render() {
  const fn = { setup: vSetup, play: vPlay, end: vEnd }[st.screen];
  $app.innerHTML = fn() + (ui.menu ? vMenu() : '') + (ui.rules ? vRules() : '') + (ui.sos && st.screen === 'play' ? vSos() : '');
  window.scrollTo(0, 0);
  const f = $app.querySelector('[autofocus]');
  if (f) f.focus(); // タップの処理中に同期でフォーカス（iPhoneでキーボードを出すため）
}

function segBtns(act, curV, opts) {
  return `<div class="seg">${opts.map(([v, label]) => `<button data-act="${act}" data-v="${v}" class="${String(curV) === String(v) ? 'sel' : ''}">${label}</button>`).join('')}</div>`;
}

function vSetup() {
  const c = st.config;
  const used = S.loadUsed().size;
  const total = db.easy.length + db.normal.length + db.hard.length;
  const auto = c.players.length <= 3 ? 2 : 1;
  return `<div class="screen">
    <div class="top"><h1>💬 ひとことヒント</h1><button class="small ghost" data-act="rules">ルール</button></div>
    <div class="sub">みんなで1人にお題を当てさせる協力ゲーム。お題 <b style="color:var(--text)">${total}</b> 語</div>
    ${resumeData ? `<button class="mid big" data-act="resume">▶ 中断したゲームを再開（成功 ${resumeData.game.success}・残り${G.remaining(resumeData.game)}枚）</button>` : ''}
    <div class="card"><h2>プレイヤー（${c.players.length}人）<span class="sub" style="font-weight:400">座っている順に。この順でスマホを回します</span></h2>
      <div class="grid2">${c.players.map((p, i) => `<input type="text" data-name="${i}" value="${esc(p.name)}" placeholder="プレイヤー${i + 1}" maxlength="8">`).join('')}</div>
      <div class="row" style="margin-top:8px"><button class="small" data-act="delPlayer" ${c.players.length <= 3 ? 'disabled' : ''}>− 減らす</button><button class="small" data-act="addPlayer" ${c.players.length >= 8 ? 'disabled' : ''}>＋ 増やす</button></div>
    </div>
    ${vDriver()}
    <div class="card"><h2>カードの枚数</h2>${segBtns('setCards', c.cards, [[8, '8枚'], [13, '13枚'], [20, '20枚']])}
      <p class="sub" style="margin:6px 0 0">標準は13枚（5人で約20〜30分が目安）</p></div>
    <div class="card"><h2>お題の難しさ</h2>${segBtns('setLevel', c.level, Object.entries(LEVELS))}
      <p class="sub" style="margin:6px 0 0">${c.level === 'easy' ? '食べ物・動物・身の回りの物など（子どもも一緒に）' : c.level === 'normal' ? '行事・場所・気持ち・日本の文化など（少し考える）' : c.level === 'hard' ? '気持ち・社会・科学・歴史・四字熟語やことわざなど（大人向け）' : 'かんたんとふつうを混ぜて出題（むずかしいは入りません）'}</p></div>
    <div class="card"><h2>入力のしかた</h2>${segBtns('setKb', c.kb || 'app', [['app', 'アプリのキーボード'], ['phone', 'スマホのキーボード']])}
      <p class="sub" style="margin:6px 0 0">${(c.kb || 'app') === 'app'
        ? 'おすすめ。予測変換が出ないので<b>前の人のヒントがバレません</b>。ひらがな・カタカナ・英数字で書きます（漢字は使えません）'
        : '⚠ スマホのキーボードは、予測変換・変換候補に<b>前の人が書いた言葉が出てしまう</b>ことがあります（アプリからは止められません）。漢字も使えます'}</p></div>
    <div class="card"><h2>🤖 AIもヒントを出す（${c.players.length + 1}人目）</h2>${segBtns('setAi', useAi() ? 'on' : 'off', [['on', 'あり'], ['off', 'なし']])}
      <p class="sub" style="margin:6px 0 0">${useAi() ? 'お題ごとに、AI（Claude）が<b>前もって考えておいたヒント</b>から1つを、もう1人の参加者として出します（通信なし）。<b>人のヒントとかぶれば、AIのも人のも消えます</b>' : 'AIのヒントなしで、人のヒントだけで遊びます'}</p></div>
    <div class="card"><h2>🆘 回答者の助け舟（SOS）</h2>${segBtns('setSos', useSos() ? 'on' : 'off', [['on', 'あり'], ['off', 'なし']])}
      <p class="sub" style="margin:6px 0 0">${useSos() ? '回答者がお手上げの時に、1問につき3種類まで: <b>AIの追加ヒント</b>・<b>かぶって消えたヒントを1つ復活</b>・<b>答えの文字数</b>。<span class="warn">1回使うごとに山札が1枚減ります</span>（このアプリ独自のルール）' : '助け舟なし（本来のルール）'}</p></div>
    <div class="card"><h2>1人が書くヒントの数</h2>${segBtns('setPer', c.perGiver || 0, [[0, `自動（${auto}つ）`], [1, '1つ'], [2, '2つ']])}
      <p class="sub" style="margin:6px 0 0">3人で遊ぶときは自動で2つずつ（ヒントが少なくなりすぎないように）</p></div>
    <div class="card"><h2>ヒントの読み上げ（回答者に向けて）</h2>
      ${V.canSpeak() ? `${segBtns('setSpeak', c.speak || 'auto', [['auto', '自動で読む'], ['button', 'ボタンで読む'], ['off', 'なし']])}
      ${c.speak === 'off' ? '' : `<div class="sub" style="margin:8px 0 4px">速さ</div>${segBtns('setRate', c.rate || 1, [[0.8, 'ゆっくり'], [1, 'ふつう'], [1.25, 'はやい']])}
      <button class="small" data-act="testSpeak" style="margin-top:8px;width:100%">🔊 試しに読む</button>`}
      <p class="sub" style="margin:6px 0 0">回答者がヒントを見る時に、残ったヒントを1つずつ読み上げます（お題は読みません）。iPhoneはマナーモードだと鳴らないことがあります</p>`
      : '<p class="sub">この端末・ブラウザは読み上げに対応していません</p>'}</div>
    <button class="primary big" data-act="start">ゲーム開始</button>
    <div class="card"><h2>出題の記録</h2>
      <p class="sub" style="margin:0 0 8px">出たお題は次のゲームで後回しになります（出題済み ${used} / ${total} 語）</p>
      <button class="small" data-act="resetUsed" ${used ? '' : 'disabled'} style="width:100%">出題済みをリセット</button>
      <button class="small" data-act="updateApp" style="margin-top:8px;width:100%">🔄 アプリを最新版に更新</button>
    </div>
  </div>`;
}

// ---------------- アプリ内キーボード ----------------
// スマホのキーボードは予測変換・変換候補に前の人の言葉が出るので、アプリの中のキーボードで入力する
const useAppKb = () => (st.config.kb || 'app') === 'app';

/** 入力欄の中身を画面ごとに用意（別の人・別の問題になったら空にする） */
function initVals(key) {
  if (ui.vals.key === key) return;
  ui.vals = { key, clue: [], guess: '' };
  ui.kb.target = key.endsWith('-g') ? 'guess:0' : 'clue:0';
}
const getVal = (target) => { const [kind, i] = target.split(':'); return kind === 'guess' ? ui.vals.guess : ui.vals.clue[+i] || ''; };
function setVal(target, v) { const [kind, i] = target.split(':'); if (kind === 'guess') ui.vals.guess = v; else ui.vals.clue[+i] = v; }

function vField(kind, i, autofocus) {
  const target = `${kind}:${i}`;
  const ph = kind === 'guess' ? '答え' : 'ヒント';
  if (!useAppKb()) {
    // スマホのキーボード: 効く端末では自動修正・予測を切る（日本語の変換候補は止められない）
    return `<input type="text" ${kind === 'guess' ? 'id="guess"' : `data-clue="${i}"`} maxlength="${K.MAX_LEN}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" placeholder="${ph}" ${autofocus ? 'autofocus' : ''}>`;
  }
  const v = getVal(target);
  return `<div class="kbfield ${ui.kb.target === target ? 'on' : ''}" data-act="kbFocus" data-v="${target}"><span class="kbv">${esc(v)}</span><i class="caret"></i><span class="ph">${v ? '' : ph}</span></div>`;
}

function vKeyboard() {
  const m = ui.kb.mode;
  const rows = m === 'abc' ? K.ABC_ROWS : K.KANA_ROWS.map((r) => r.map((c) => (m === 'kata' ? K.kata(c) : c)));
  const next = K.MODES[(K.MODES.indexOf(m) + 1) % K.MODES.length];
  return `<div class="kb" id="kb">
    ${rows.map((r) => `<div class="kr">${r.map((c) => (c ? `<button class="k" data-act="kbKey" data-v="${esc(c)}">${esc(c)}</button>` : '<span></span>')).join('')}</div>`).join('')}
    <div class="kr ctl">
      <button class="k mode" data-act="kbMode">${K.MODE_LABEL[next].replace('・', '<br>')}</button>
      ${['゛', '゜', '小'].map((x) => `<button class="k" data-act="kbMark" data-v="${x}" ${m === 'abc' ? 'disabled' : ''}>${x}</button>`).join('')}
      <button class="k" data-act="kbClear">全消</button>
      <button class="k del" data-act="kbDel">⌫</button>
    </div>
  </div>`;
}

/** 文字を1つ変える（画面全体は描き直さない: スクロール位置が飛ばないように） */
function kbEdit(fn) {
  const t = ui.kb.target;
  const v = fn(getVal(t));
  setVal(t, v);
  const el = $app.querySelector(`.kbfield[data-v="${t}"]`);
  if (el) { el.querySelector('.kbv').textContent = v; el.querySelector('.ph').textContent = v ? '' : t.startsWith('guess') ? '答え' : 'ヒント'; }
}
function redrawKb() { const el = document.getElementById('kb'); if (el) el.outerHTML = vKeyboard(); }

/** 運転手・助手席の設定 */
function vDriver() {
  const c = st.config;
  const nm = (p, i) => esc(p.name || `プレイヤー${i + 1}`);
  const others = c.players.map((p, i) => [p.id, nm(p, i)]).filter(([id]) => id !== c.driver);
  return `<div class="card"><h2>🚗 運転手（車で遊ぶとき）</h2>
    ${segBtns('setDriver', c.driver || '', [['', 'なし'], ...c.players.map((p, i) => [p.id, nm(p, i)])])}
    ${c.driver ? `<div class="sub" style="margin:8px 0 4px">助手席（運転手の代わりにスマホを操作）</div>${segBtns('setNavi', c.navi || '', others)}
      <p class="sub" style="margin:6px 0 0">運転手はスマホを見ません。<br>
      ・ヒントを出す番: 運転手は<b>一番最後</b>。助手席の人がお題を小声で伝え、運転手が言ったヒントを代わりに入力（助手席の人が回答者の時は、直前にヒントを書いた人）<br>
      ・回答する番: ヒントを自動で読み上げ、運転手が<b>口で答えた</b>ものを助手席の人が入力<br>
      ・正解発表も読み上げます</p>` : '<p class="sub" style="margin:6px 0 0">運転する人を選ぶと、その人はスマホを見ずに遊べるルールになります</p>'}
  </div>`;
}

function vRules() {
  return `<div class="overlay" data-act="closeRules"><div class="sheet" data-stop>
    <h2 style="color:var(--text);font-size:18px">遊び方</h2>
    <ol class="rules">
      <li><b>回答者</b>が1〜5の番号を選ぶ（お題は見ない）</li>
      <li>スマホを隣の人へ。回答者以外は順番に<b>お題を見て、ヒントを1単語だけ</b>こっそり入力して次の人へ</li>
      <li>全員書けたら、回答者以外で確認。<b>同じヒントはすべて消えます</b>（自動）。お題そのもの・お題の一部・同じ読みの言葉・作った言葉も消す（タップで消す／戻す）</li>
      <li>残ったヒントだけ回答者に見せて、<b>答えは1回だけ</b></li>
    </ol>
    <table class="tbl">
      <tr><td>◯ 正解</td><td>成功 +1</td></tr>
      <tr><td>パス</td><td>そのカードだけ捨てる</td></tr>
      <tr><td>✕ 不正解</td><td>そのカード＋山札の次の1枚も捨てる（最後のカードなら成功 −1）</td></tr>
    </table>
    <p class="sub">山札がなくなったら終了。成功の枚数がチームの得点です。</p>
    <h2 style="color:var(--text);font-size:16px;margin-top:6px">🚗 運転手がいる時</h2>
    <ul class="rules"><li>運転手はスマホを見ない・さわらない</li>
      <li>ヒントを出す番は<b>一番最後</b>。助手席の人がお題を小声で伝え、運転手が言ったヒントを代わりに入力。<b>その間、回答者は耳をふさぐ</b>（イヤホンで音楽など）</li>
      <li>回答する番は、ヒントを読み上げ → 運転手は<b>口で答える</b> → 助手席の人が入力</li></ul>
    <h2 style="color:var(--text);font-size:16px;margin-top:6px">🤖 AIのヒント（設定で あり の時）</h2>
    <ul class="rules"><li>お題ごとにAI（Claude）が前もって考えたヒントから1つ、もう1人の参加者として加わります</li>
      <li>人と同じルールで判定。<b>人のヒントとかぶれば、AIのも人のも消えます</b></li></ul>
    <h2 style="color:var(--text);font-size:16px;margin-top:6px">🆘 助け舟（設定で あり の時・このアプリ独自）</h2>
    <ul class="rules"><li>回答者がお手上げの時、1問につき3種類まで: AIの追加ヒント／かぶって消えたヒントを1つ戻す／答えの文字数</li>
      <li><b>1回使うごとに山札が1枚減ります</b>（最後のカードでは使えません）</li></ul>
    <h2 style="color:var(--text);font-size:16px;margin-top:6px">ヒントのルール</h2>
    ${vClueRules(true)}
    <p class="sub">ヒントを書く人どうしの相談・ジェスチャー・表情でのヒントは禁止。回答者が答えるまでお題を口に出さない。</p>
    <button class="primary" data-act="closeRules">閉じる</button>
  </div></div>`;
}

/** ヒントのルール（ヒント入力画面とルール画面で共通） */
function vClueRules(full = false) {
  const body = `<b class="okc">OK</b>: 1単語だけ。固有名詞・数字・略語・擬音語・記号もOK（例: 007、$、SNS、ニャー）
    <br><b class="ngc">NG（無効）</b>:
    <ul><li>お題そのもの・同じ読みの別の言葉（お題「箸」に「橋」）</li>
    <li>お題の一部・お題を含む言葉・同じ仲間の言葉（お題「雪だるま」に「雪」、「王女」に「王子」）</li>
    <li>お題を外国語やローマ字にしただけ（お題「犬」に「ドッグ」「inu」）</li>
    <li>作った言葉・2単語以上（「赤い果物」）</li><li>読み方や文字数のヒント（「3文字」「りで始まる」）</li></ul>
    <b class="warn">かぶり</b>: ほかの人と同じヒントは<b>全部</b>消える。表記ゆれ（犬/いぬ/イヌ）・送り仮名や活用の違い（赤/赤い）・書き間違いも同じ扱い`;
  return full ? `<div class="card mini">${body}</div>` : `<details class="card mini"><summary>ヒントのルール（OK・NG）</summary>${body}</details>`;
}

// ---------------- プレイ ----------------
function vHeader() {
  const g = game();
  return `<div class="top"><span class="qno">第${g.turn + 1}問</span>
    <span class="sub">成功 <b class="okc">${g.success}</b>・残り <b style="color:var(--text)">${G.remaining(g)}</b>枚</span>
    <button class="small ghost" data-act="menu">≡</button></div>`;
}

function vPlay() {
  const c = cur();
  const gname = esc(guesser().name);
  const head = vHeader();
  switch (c.phase) {
    case 'pick':
      return `<div class="screen">${head}
        <div class="card center"><div class="sub">回答者</div><div class="who">${gname} さん</div></div>
        <p class="center lead">${isDriver(guesser().id) ? `🚗 運転手の${gname}さんが番号を<b>口で</b>言って、${esc(pname(helper()))}さんがタップ` : `${gname}さん、番号を1つ選んでください`}<br><span class="sub">（お題は表示されません）</span></p>
        <div class="nums">${[1, 2, 3, 4, 5].map((n) => `<button class="big" data-act="pickNum" data-v="${n - 1}">${n}</button>`).join('')}</div>
        <div class="grow"></div>
        <p class="sub center">次は ${esc(pname(c.givers[0]))} さんにスマホを渡します</p>
      </div>`;
    case 'handoff': {
      const byId = c.givers[c.gi];
      const by = pname(byId);
      if (isDriver(byId)) {
        const h = esc(pname(helper()));
        return `<div class="screen cover">${head}
        <div class="grow"></div>
        <div class="pass">📱 → <b>${h}</b> さん<br><span class="sub">🚗 ${esc(by)}さん（運転手）の代わり</span></div>
        <p class="center lead"><b>${h}</b> さんがスマホを持って、運転手の${esc(by)}さんのヒントを入力します</p>
        <p class="center warn" style="margin:0">🙉 ${gname}さん（回答者）は耳をふさいで！<br><span class="sub">イヤホンで音楽を聞くなど。お題もヒントも小声で</span></p>
        <p class="center sub">ヒント ${c.gi + 1} / ${c.givers.length} 人目（最後）</p>
        <div class="grow"></div>
        <button class="primary huge" data-act="showWord">${h}です<small>タップしてお題を見る</small></button>
        ${c.gi > 0 ? `<button class="small ghost" data-act="backGiver">← ${esc(pname(c.givers[c.gi - 1]))}さんの入力をやり直す</button>` : ''}
      </div>`;
      }
      return `<div class="screen cover">${head}
        <div class="grow"></div>
        <div class="pass">📱 → <b>${esc(by)}</b> さん</div>
        <p class="center lead"><b>${esc(by)}</b> さんにスマホを渡してください<br><span class="warn">${gname}さん（回答者）は見ないで！</span></p>
        <p class="center sub">ヒント ${c.gi + 1} / ${c.givers.length} 人目</p>
        <div class="grow"></div>
        <button class="primary huge" data-act="showWord">${esc(by)}です<small>タップしてお題を見る</small></button>
        ${c.gi > 0 ? `<button class="small ghost" data-act="backGiver">← ${esc(pname(c.givers[c.gi - 1]))}さんの入力をやり直す</button>` : ''}
      </div>`;
    }
    case 'clue': {
      const w = word();
      const by = pname(c.givers[c.gi]);
      const k = G.cluesPerGiver(st.config);
      initVals(`${game().turn}-${c.gi}`);
      return `<div class="screen">${head}
        <div class="card center"><div class="sub">お題（${gname}さんに当ててもらう）</div>
          <div class="word">${esc(w.text)}</div>${w.yomi !== w.text ? `<div class="sub">${esc(w.yomi)}</div>` : ''}</div>
        ${isDriver(c.givers[c.gi]) ? `<div class="card mini drv">🚗 ${esc(pname(helper()))}さんが入力: お題を<b>小声で</b>${esc(by)}さんに伝え、${esc(by)}さんが言ったヒントを入力。${gname}さんに聞こえないように</div>` : ''}
        <label class="field">${isDriver(c.givers[c.gi]) ? `🚗 ${esc(by)}さん（運転手）のヒント` : `${esc(by)}さんのヒント`}（1単語だけ${k > 1 ? `・${k}つ` : ''}）
          ${Array.from({ length: k }, (_, i) => vField('clue', i, i === 0)).join('')}
        </label>
        ${useAppKb() ? vKeyboard() : ''}
        <button class="primary big" data-act="submitClue">決定して隠す</button>
        ${vClueRules()}
        <div class="grow"></div>
        <button class="small ghost" data-act="swapWord">🔄 このお題を知らない → 別のお題に変える</button>
      </div>`;
    }
    case 'checkCover':
      return `<div class="screen cover">${head}
        <div class="grow"></div>
        <div class="pass">👀 ✋</div>
        <p class="center lead">全員のヒントがそろいました<br><span class="warn">${gname}さん（回答者）は見ないで！</span><br>ヒントを書いた人みんなで確認します</p>
        <div class="grow"></div>
        <button class="primary huge" data-act="showCheck">確認する<small>${gname}さん以外で見る</small></button>
      </div>`;
    case 'check': {
      const w = word();
      const n = c.checked.filter((x) => x.ok).length;
      return `<div class="screen">${head}
        <div class="card center"><div class="sub">お題</div><div class="word sm">${esc(w.text)}</div></div>
        <div class="clues">${c.checked.map((x, i) => `<button class="clue ${x.ok ? '' : 'out'}" data-act="toggleClue" data-v="${i}">
          <span class="t">${esc(x.text) || '（空欄）'}</span><span class="by">${esc(pname(x.by))}${x.reason ? ` · ${x.ok ? '戻した' : esc(x.reason)}` : ''}</span></button>`).join('')}</div>
        <p class="sub" style="margin:0">タップで 消す／戻す。<b class="warn">目で見て消す</b>: 漢字とかなで同じ（犬/いぬ）・外国語にしただけ・同じ読みの別の言葉・作った言葉・書き間違い</p>
        <details class="card mini"><summary>自動で消すもの・人が判断するもの</summary>
          <b>自動</b>: 同じヒント・表記ゆれ（イヌ/いぬ、にゃー/にゃあ）・送り仮名違い（赤/赤い）・お題そのもの（かな）・お題の一部/含む・ローマ字や綴りの近い英語・文字数のヒント・2単語（スペース）
          <br><b class="warn">人</b>: 漢字とかな（犬/いぬ）・書き間違い・外国語（ドッグ、cake）・漢字の同音異義語（箸/橋）・作った言葉・同じ仲間の言葉（王子/王女）・スペースなしの2単語
          <br><span class="sub">自動で消えたものが間違いならタップで戻す</span></details>
        <div class="grow"></div>
        ${n ? '' : '<p class="warn center">ヒントが全部消えました。このまま渡すとヒントなしで答えます</p>'}
        <button class="primary big" data-act="toGuesser">${n}つのヒントで ${gname}さんに渡す</button>
      </div>`;
    }
    case 'guessCover':
      if (isDriver(guesser().id)) {
        const h = esc(pname(helper()));
        return `<div class="screen cover">${head}
        <div class="grow"></div>
        <div class="pass">📱 → <b>${h}</b> さん<br><span class="sub">🚗 ${gname}さん（運転手）の代わり</span></div>
        <p class="center lead">助手席の<b>${h}</b>さんがスマホを持ってください<br><span class="sub">${gname}さんは運転に集中。ヒントは読み上げます</span></p>
        <div class="grow"></div>
        <button class="primary huge" data-act="showGuess">${h}です<small>タップしてヒントを${useSpeak() ? '読み上げる' : '見る'}</small></button>
        <button class="small ghost" data-act="backCheck">← ヒントの確認に戻る</button>
      </div>`;
      }
      return `<div class="screen cover">${head}
        <div class="grow"></div>
        <div class="pass">📱 → <b>${gname}</b> さん</div>
        <p class="center lead"><b>${gname}</b> さんにスマホを渡してください</p>
        <div class="grow"></div>
        <button class="primary huge" data-act="showGuess">${gname}です<small>タップしてヒントを見る</small></button>
        <button class="small ghost" data-act="backCheck">← ヒントの確認に戻る</button>
      </div>`;
    case 'guess': {
      const ok = c.checked.filter((x) => x.ok);
      const out = c.checked.length - ok.length - sosList().filter((x) => x.type === 'revive').length;
      const drv = isDriver(guesser().id);
      const h = esc(pname(helper()));
      return `<div class="screen">${head}
        <div class="sub center">${drv ? '🚗 ' : ''}${gname}さんへのヒント${out ? `（${out}つ消えました）` : ''}</div>
        ${drv ? `<div class="card mini drv">${gname}さんは<b>口で答えて</b>、${h}さんが入力（または「答えを聞いた」）${useSpeak() ? '' : `。<b>${h}さんがヒントを声に出して読んでください</b>`}</div>` : ''}
        ${useSpeak() ? '<button class="speakbtn" data-act="readClues">🔊 ヒントを読み上げる<small>もう一度聞く時もここ</small></button>' : ''}
        <div class="hints">${ok.length || sosList().length ? ok.map((x) => `<div class="hint"><span class="t">${esc(x.text)}</span><span class="by">${esc(pname(x.by))}</span></div>`).join('')
          + sosList().map((x) => `<div class="hint sos"><span class="t">${esc(x.text)}</span><span class="by">🆘 ${esc(sosLabel(x))}</span></div>`).join('') : '<div class="hint none">ヒントなし…</div>'}</div>
        <label class="field">${drv ? `${gname}さんが言った答え（1回だけ）` : '答えは1回だけ（入力するか、声に出して「答えを見る」）'}
          ${(initVals(`${game().turn}-g`), vField('guess', 0, false))}</label>
        ${useAppKb() ? vKeyboard() : ''}
        <button class="primary big" data-act="submitGuess">回答する</button>
        <div class="row"><button data-act="sayGuess">🗣 ${drv ? '答えを聞いた' : '声で答えた'} → 答えを見る</button><button class="mid" data-act="passGuess">パス</button></div>
        ${vSosBtn()}
        <p class="sub center" style="margin:0">パス: このカードだけ捨てる ／ 不正解: 山札の次の1枚も捨てる</p>
      </div>`;
    }
    case 'reveal':
      return vReveal(head);
  }
  return '';
}

function vReveal(head) {
  const c = cur();
  const w = word();
  const g = game();
  const left = G.remaining(g) - 1; // このカードを除いた残り
  const lose = c.result === 'ng' ? (left > 0 ? '山札からもう1枚なくなります' : g.success > 0 ? '最後のカードなので成功が1枚減ります' : '') : '';
  const verdict = c.result === 'ok' ? '<div class="verdict ok">◯ 正解！</div>'
    : c.result === 'ng' ? '<div class="verdict ng">✕ 残念…</div>'
    : c.result === 'pass' ? '<div class="verdict mid">パス</div>' : '';
  return `<div class="screen">${head}
    ${verdict}
    <div class="card center"><div class="sub">お題</div><div class="word">${esc(w.text)}</div>${w.yomi !== w.text ? `<div class="sub">${esc(w.yomi)}</div>` : ''}
      ${c.guess != null && c.guess !== '' ? `<div class="sub" style="margin-top:6px">${esc(guesser().name)}さんの答え: <b style="color:var(--text)">${esc(c.guess)}</b></div>` : ''}</div>
    ${lose ? `<p class="warn center" style="margin:0">${lose}</p>` : ''}
    ${c.result == null
      ? `<p class="center lead" style="margin:0">${esc(guesser().name)}さんの答えは合っていた？</p>
         <div class="row"><button class="ok big" data-act="judge" data-v="ok">◯ 正解</button><button class="ng big" data-act="judge" data-v="ng">✕ 不正解</button></div>`
      : `<button class="primary big" data-act="next">${left - (c.result === 'ng' && left > 0 ? 1 : 0) > 0 ? '次の問題へ' : '結果発表 🏆'}</button>
         ${c.result !== 'pass' ? `<button class="small" data-act="judge" data-v="${c.result === 'ok' ? 'ng' : 'ok'}">判定を直す → ${c.result === 'ok' ? '不正解' : '正解'}にする</button>` : ''}`}
    <div class="card"><h2>みんなのヒント</h2>${vClueList(c.checked)}${vSosUsed(c.sos)}</div>
  </div>`;
}

const vClueList = (list) => `<div class="cl">${list.map((x) => `<span class="${x.ok ? '' : 'out'}">${esc(x.text) || '（空欄）'}<small>${esc(pname(x.by))}</small></span>`).join('')}</div>`;

function vEnd() {
  const g = game();
  const total = G.total(g);
  const burned = g.burned?.length || 0;
  return `<div class="screen">
    <div class="top"><h1>🏆 結果</h1></div>
    <div class="card center"><div class="score">${g.success}<small> / ${total}</small></div><div class="lead">${esc(G.rating(g.success, total))}</div>${burned ? `<div class="sub">🆘 SOSで山札 −${burned}枚</div>` : ''}</div>
    <button class="primary big" data-act="again">同じメンバーでもう一度</button>
    <button data-act="toSetup">設定に戻る</button>
    <h2>ふりかえり</h2>
    ${g.log.map((h, i) => `<div class="card log">
      <div class="lh"><b>${i + 1}. ${esc(h.word)}</b><span class="res ${h.result}">${{ ok: '◯ 正解', ng: '✕ 不正解', pass: 'パス' }[h.result]}</span></div>
      <div class="sub">回答者 ${esc(h.guesser)}${h.guess ? `：「${esc(h.guess)}」` : ''}${h.lostCard ? '（山札 −1枚）' : ''}${h.lostPoint ? '（成功 −1）' : ''}</div>
      ${vClueList(h.clues)}${vSosUsed(h.sos)}</div>`).join('')}
  </div>`;
}

// ---------------- AI・SOS ----------------
const useAi = () => (st.config.ai || 'on') === 'on';
const useSos = () => (st.config.sos || 'on') === 'on';
const aiCands = () => aiDb[cur().word] || [];
const sosList = () => cur().sos || [];
const SOS_LABEL = { ai: 'AIの追加ヒント', revive: '復活', len: '答えの文字数' };
const sosLabel = (x) => (x.type === 'revive' ? `復活（${pname(x.by)}）` : SOS_LABEL[x.type]);
const vSosUsed = (list) => (list?.length ? `<div class="sub" style="margin-top:6px">🆘 SOS: ${list.map((x) => `${esc(sosLabel(x))}「${esc(x.text)}」`).join('・')}（山札 −${list.length}枚）</div>` : '');

function vSosBtn() {
  if (!useSos()) return '';
  const o = G.sosOptions(cur(), aiCands());
  const n = G.SOS_TYPES.filter((t) => o[t]).length;
  if (!n) return '';
  if (!G.canSos(game())) return '<p class="sub center" style="margin:0">🆘 SOSは最後のカードでは使えません</p>';
  return `<button class="small sosbtn" data-act="sosOpen">🆘 お手上げ… 助け舟（あと${n}つ・1回で山札 −1枚）</button>`;
}

function vSos() {
  const o = G.sosOptions(cur(), aiCands());
  const left = G.remaining(game());
  const item = (type, title, desc) => (o[type] ? `<button data-act="sosUse" data-v="${type}">${title}<small>${desc}</small></button>` : '');
  return `<div class="overlay" data-act="sosClose"><div class="sheet" data-stop>
    <h2 style="color:var(--text);font-size:18px">🆘 助け舟</h2>
    <p class="sub" style="margin:0">1つ選ぶごとに<b class="warn">山札が1枚減ります</b>（今の残り ${left}枚 → ${left - 1}枚）。中身は選んでから表示</p>
    <div class="sosopts">
      ${item('ai', '🤖 AIのヒントをもう1つ', 'AIが用意した別のヒント')}
      ${item('revive', '♻ かぶって消えたヒントを1つ戻す', 'ほかの人と同じで消えたヒント')}
      ${item('len', '🔤 答えの文字数', 'ひらがなで何文字か')}
    </div>
    <button class="ghost" data-act="sosClose">やめる</button>
  </div></div>`;
}

function vMenu() {
  const inClue = st.screen === 'play' && ['pick', 'handoff', 'clue', 'checkCover', 'check'].includes(cur().phase);
  return `<div class="overlay" data-act="closeMenu"><div class="sheet" data-stop>
    <h2 style="color:var(--text);font-size:18px">メニュー</h2>
    <button data-act="rules">ルールを見る</button>
    ${inClue ? '<button data-act="swapWord">別のお題に変える（ヒントは書き直し）</button>' : ''}
    ${st.screen === 'play' && cur().phase === 'pick' ? '<button data-act="skipGuesser">回答者を次の人にする</button>' : ''}
    <button class="ng" data-act="quit">ゲームをやめる</button>
    <button class="ghost" data-act="closeMenu">閉じる</button>
  </div></div>`;
}

// ---------------- 進行 ----------------
function startGame(config) {
  const seed = Date.now();
  const deck = G.buildDeck(G.wordsFor(db, config.level), { cards: config.cards, exclude: S.loadUsed(), rng: G.makeRng(seed) });
  st = { screen: 'play', config, game: { ...deck, idx: 0, success: 0, turn: 0, log: [], cur: null } };
  newTurn();
  requestWakeLock();
}

function newTurn() {
  const ps = players();
  st.game.cur = { phase: 'pick', word: null, givers: G.giversFor(ps, st.game.turn % ps.length, st.config.driver || ''), gi: 0, clues: [], checked: [], guess: null, result: null, aiClue: null, sos: [] };
  save();
}

function swapWord() {
  const g = game();
  const c = cur();
  if (c.word) S.addUsed(parseWord(c.word).text);
  if (!g.pool.length) g.pool = G.shuffle(G.wordsFor(db, st.config.level), Math.random);
  // カードに残っている他の4つと、今のお題はなるべく避ける
  const card = g.cards[g.idx];
  let next = g.pool.shift();
  for (let i = 0; i < 5 && (card.includes(next) || next === c.word); i++) next = g.pool.shift() ?? next;
  c.word = next;
  c.clues = [];
  c.checked = [];
  c.aiClue = null;
  c.sos = [];
  c.gi = 0;
  c.phase = 'handoff';
  ui.menu = false;
  save();
  toast(`お題を変えました。${pname(c.givers[0])}さんから書き直してください`);
}

function finishTurn() {
  const g = game();
  const c = cur();
  const w = word();
  const gName = guesser().name;
  const res = G.resolve(g, c.result);
  S.addUsed(w.text);
  g.log.push({ word: w.text, guesser: gName, guess: c.guess || '', result: c.result, clues: c.checked, sos: c.sos || [], ...res });
  if (res.lostCard) toast('不正解なので山札からもう1枚捨てました');
  if (res.lostPoint) toast('最後のカードで不正解なので成功が1枚減りました');
  if (G.isOver(g)) {
    st.screen = 'end';
    g.cur = null;
  } else newTurn();
  save();
}

// ---------------- 読み上げ ----------------
const useSpeak = () => V.canSpeak() && (st.config.speak || 'auto') !== 'off';
let speakToken = 0;
const mark = (idx) => $app.querySelectorAll('.hint').forEach((el, i) => el.classList.toggle('now', i === idx));

/** 残ったヒントを1つずつ読む（読んでいるヒントを光らせる）。もう一度押すと最初から */
async function readClues() {
  const c = cur();
  if (!c || c.phase !== 'guess') return;
  const tok = ++speakToken;
  const ok = [...c.checked.filter((x) => x.ok), ...(c.sos || [])].map((x) => x.text);
  const btn = (on) => $app.querySelector('.speakbtn')?.classList.toggle('on', on); // 画面は描き直されるので毎回探す
  for (const p of G.clueSpeech(guesser().name, ok, c.checked.filter((x) => !x.ok).length - (c.sos || []).filter((x) => x.type === 'revive').length)) {
    if (tok !== speakToken) return;
    const say = V.speak(p.text, { rate: st.config.rate || 1 }); // 最初の1文はタップの処理中に読み始める
    await null; // 画面の描き直しが終わってから光らせる
    mark(p.idx);
    btn(true);
    await say;
    if (tok !== speakToken) return;
    await new Promise((r) => setTimeout(r, 350)); // ヒントとヒントの間を少し空ける
  }
  if (tok === speakToken) { mark(-1); btn(false); }
}
function stopSpeak() { speakToken++; V.hush(); }

/** 運転手がいる時は正解発表も読み上げる（運転手は画面を見られない） */
function announce() {
  if (!driverId() || !useSpeak()) return;
  const c = cur();
  const w = word();
  const head = { ok: '正解！', ng: '残念。', pass: 'パス。' }[c.result];
  if (!head) return;
  stopSpeak();
  V.speak(`${head}お題は、${w.yomi}、でした`, { rate: st.config.rate || 1 });
}

/** 運転手・助手席の設定を今のメンバーに合わせる（いない人・同じ人なら直す） */
function fixDriver() {
  const c = st.config;
  const ids = c.players.map((p) => p.id);
  if (!ids.includes(c.driver)) c.driver = '';
  if (!c.driver) return;
  if (!ids.includes(c.navi) || c.navi === c.driver) c.navi = ids.find((id) => id !== c.driver);
}

// ---------------- 操作 ----------------
const readNames = () => {
  $app.querySelectorAll('input[data-name]').forEach((el) => { st.config.players[+el.dataset.name].name = el.value.trim(); });
};

const actions = {
  rules() { ui.menu = false; ui.rules = true; },
  closeRules() { ui.rules = false; },
  menu() { ui.menu = true; },
  closeMenu() { ui.menu = false; },
  addPlayer() { readNames(); const ps = st.config.players; ps.push({ id: 'p' + Date.now().toString(36), name: '' }); },
  delPlayer() { readNames(); st.config.players.pop(); fixDriver(); },
  setDriver(v) { readNames(); st.config.driver = v; fixDriver(); },
  setNavi(v) { readNames(); st.config.navi = v; },
  setCards(v) { readNames(); st.config.cards = +v; },
  setLevel(v) { readNames(); st.config.level = v; },
  setPer(v) { readNames(); st.config.perGiver = +v; },
  setKb(v) { readNames(); st.config.kb = v; },
  setAi(v) { readNames(); st.config.ai = v; },
  setSos(v) { readNames(); st.config.sos = v; },
  sosOpen() { ui.sos = true; },
  sosClose() { ui.sos = false; },
  sosUse(type) {
    const c = cur();
    const o = G.sosOptions(c, aiCands())[type];
    ui.sos = false;
    if (!o || !G.sosBurn(game())) return;
    const x = type === 'revive' ? { type, text: o.text, by: o.by } : { type, text: o };
    c.sos = [...(c.sos || []), x];
    save();
    toast(`🆘 ${sosLabel(x)}（山札 −1枚）`);
    // 読み上げ中なら、新しいヒントだけ読む（タップの処理中に読み始める）
    if (useSpeak()) {
      stopSpeak();
      const tok = speakToken;
      const idx = c.checked.filter((y) => y.ok).length + c.sos.length - 1;
      const say = V.speak(`助け舟。${x.text}`, { rate: st.config.rate || 1 });
      setTimeout(() => mark(idx), 0);
      say.then(() => { if (tok === speakToken) mark(-1); });
    }
  },
  kbKey(v) { kbEdit((t) => (t.length < K.MAX_LEN ? t + (ui.kb.mode === 'kata' ? K.kata(v) : v) : t)); return false; },
  kbMark(v) { kbEdit((t) => K.applyMark(t, v)); return false; },
  kbDel() { kbEdit((t) => [...t].slice(0, -1).join('')); return false; },
  kbClear() { kbEdit(() => ''); return false; },
  kbMode() { ui.kb.mode = K.MODES[(K.MODES.indexOf(ui.kb.mode) + 1) % K.MODES.length]; redrawKb(); return false; },
  kbFocus(v) { ui.kb.target = v; $app.querySelectorAll('.kbfield').forEach((el) => el.classList.toggle('on', el.dataset.v === v)); return false; },
  setSpeak(v) { readNames(); st.config.speak = v; },
  setRate(v) { readNames(); st.config.rate = +v; },
  testSpeak() { V.speak('ヒントは、3つです。1つめ。赤い', { rate: st.config.rate || 1 }); return false; },
  resetUsed() { if (confirm('出題済みの記録を消しますか？')) { S.clearUsed(); toast('リセットしました'); } },
  updateApp() { location.replace(location.pathname + '?r=' + Date.now()); return false; },
  start() {
    readNames();
    const c = st.config;
    c.players.forEach((p, i) => { if (!p.name) p.name = `P${i + 1}`; });
    if (new Set(c.players.map((p) => p.name)).size !== c.players.length) { toast('同じ名前の人がいます'); return false; }
    S.saveNames(c.players.map((p) => p.name));
    fixDriver();
    resumeData = null;
    startGame(structuredClone(c));
  },
  resume() { st = resumeData; resumeData = null; requestWakeLock(); },

  pickNum(v) {
    const c = cur();
    c.word = game().cards[game().idx][+v];
    c.phase = 'handoff';
    save();
  },
  showWord() { cur().phase = 'clue'; save(); },
  // やり直しは空欄から（次の人が押して前の人のヒントをのぞけないように）
  backGiver() { const c = cur(); c.gi -= 1; c.clues = c.clues.filter((x) => x.by !== c.givers[c.gi]); c.phase = 'clue'; ui.vals.key = ''; save(); },
  submitClue() {
    const c = cur();
    const by = c.givers[c.gi];
    const k = G.cluesPerGiver(st.config);
    const texts = useAppKb()
      ? Array.from({ length: k }, (_, i) => (ui.vals.clue[i] || '').trim())
      : [...$app.querySelectorAll('input[data-clue]')].map((el) => el.value.trim());
    if (texts.some((t) => !t)) { toast('ヒントを入力してください'); return false; }
    // ルール違反は書いた本人にその場で知らせる（かぶりは他の人のヒントを見せられないので確認画面で）
    const w = word();
    for (const t of texts) {
      const why = invalidReason(t, w);
      if (why && !confirm(`「${t}」は無効になります（${why}）。\n\nOK: このまま決定（確認画面で消えます）\nキャンセル: 書き直す`)) return false;
    }
    if (new Set(texts.map((t) => t.trim())).size < texts.length) { toast('自分のヒントどうしが同じです'); return false; }
    c.clues = [...c.clues.filter((x) => x.by !== by), ...texts.map((text) => ({ by, text }))];
    c.gi += 1;
    c.phase = c.gi >= c.givers.length ? 'checkCover' : 'handoff';
    save();
  },
  swapWord() {
    const c = cur();
    if (c.clues.length && !confirm('書いたヒントは消えて、最初の人から書き直しになります。お題を変えますか？')) return false;
    swapWord();
  },
  skipGuesser() { game().turn += 1; ui.menu = false; newTurn(); toast(`回答者を${guesser().name}さんにしました`); },
  showCheck() {
    const c = cur();
    // 書いた順（座席順）に並べて自動チェック
    const order = (x) => c.givers.indexOf(x.by);
    const list = [...c.clues].sort((a, b) => order(a) - order(b));
    // AI（6人目）のヒントは最後に。かぶり判定も人と同じ
    if (useAi()) {
      if (c.aiClue == null) c.aiClue = G.pickAiClue(aiCands());
      if (c.aiClue) list.push({ by: 'ai', text: c.aiClue });
    }
    c.checked = checkClues(list, word());
    c.phase = 'check';
    save();
  },
  toggleClue(v) {
    const x = cur().checked[+v];
    x.ok = !x.ok;
    save();
  },
  toGuesser() { cur().phase = 'guessCover'; save(); },
  backCheck() { stopSpeak(); cur().phase = 'check'; save(); },
  showGuess() {
    cur().phase = 'guess';
    save();
    // タップの処理中に読み始める（iPhoneは操作のきっかけが無いと読み上げできない）
    // 運転手が回答者の時は画面を見られないので、ボタン設定でも自動で読む
    if (useSpeak() && (st.config.speak !== 'button' || isDriver(guesser().id))) readClues();
  },
  readClues() { readClues(); return false; },
  submitGuess() {
    stopSpeak();
    const c = cur();
    const g = (useAppKb() ? ui.vals.guess : document.getElementById('guess').value).trim();
    if (!g) { toast('答えを入力してください（声で答えたら「答えを見る」）'); return false; }
    c.guess = g;
    c.result = judgeGuess(g, word()) ? 'ok' : 'ng';
    c.phase = 'reveal';
    save();
    announce();
  },
  sayGuess() { stopSpeak(); const c = cur(); c.guess = ''; c.result = null; c.phase = 'reveal'; save(); },
  passGuess() {
    if (!confirm('パスしますか？（このカードだけ捨てます）')) return false;
    stopSpeak();
    const c = cur();
    c.guess = '';
    c.result = 'pass';
    c.phase = 'reveal';
    save();
    announce();
  },
  judge(v) { cur().result = v; save(); announce(); },
  next() { finishTurn(); },
  quit() {
    if (!confirm('ゲームをやめますか？（途中の記録は消えます）')) return false;
    stopSpeak();
    S.clearState();
    st = { screen: 'setup', config: st.config };
    ui.menu = false;
  },
  again() { S.clearState(); startGame(st.config); },
  toSetup() { S.clearState(); st = { screen: 'setup', config: st.config }; },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  // シートの中のタップでオーバーレイが閉じないように
  if (el.classList.contains('overlay') && e.target.closest('[data-stop]')) return;
  const fn = actions[el.dataset.act];
  if (!fn) return;
  if (fn(el.dataset.v) === false) return;
  render();
});

// キーボードの「完了」で決定（日本語変換の確定 Enter は無視）
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
  const t = e.target;
  if (t.matches?.('input[data-clue]')) {
    const all = [...$app.querySelectorAll('input[data-clue]')];
    const i = all.indexOf(t);
    e.preventDefault();
    if (i < all.length - 1) all[i + 1].focus();
    else $app.querySelector('[data-act="submitClue"]').click();
  } else if (t.id === 'guess') {
    e.preventDefault();
    $app.querySelector('[data-act="submitGuess"]').click();
  }
});

// 画面が消えないように（対応端末のみ）
let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* 非対応・拒否 */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st?.screen === 'play') requestWakeLock(); });

init();
