# ひとことヒント todo

- [x] ルール確認（13枚・かぶり消去・パス/不正解のカード処理）
- [x] お題データ 540語（かんたん260・ふつう280）
- [x] match.js / game.js ＋ node --test（10/10 pass）
- [x] UI（設定→番号選択→ヒント入力を回す→確認→回答→結果）・中断再開
- [x] Playwright（iPhone 13）で5人13枚を通しプレイ、3人・2ヒント・お題入れ替え・声で回答の判定
- [x] README
- [x] ヒントのルール（OK/NG/かぶり）を公開ルール説明と照合し、自動判定を強化。お題540語どうし・英単語約110語で総当たりして誤判定を潰す（node --test 18/18）
- [x] intro-quiz の hitokoto/ に配置（新規リポジトリ作成はセッション権限で不可だったため）
- [ ] main にマージして Pages 公開 https://rnq27gq.github.io/intro-quiz/hitokoto/
- [ ] 実機確認（iPhone のキーボード表示・画面消灯防止）
