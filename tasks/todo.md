# 車内曲当てクイズ todo

計画: C:\Users\hirqt\.claude\plans\bluetooth-youtube-5-ancient-quokka-of-91affca2-0b7c-4f98-8b95-4295d87bd543.md

- [x] 雛形・iTunes API 疎通確認（CORS可・キー不要）
- [x] 2026年ヒット調査（Billboard JAPAN 年間 Hot 100 2026）
- [x] 曲マスタ手書き（アーティスト約65組＋2026ヒット43曲）
- [x] build-songs.mjs で全曲解決（371曲・70組・2026ヒット42曲）。iTunesに無い曲は差替/除外（安室奈美恵→JUDY AND MARY、RADWIMPS君の名は。系、SAD SONG原曲 等）
- [x] match.js / game.js ＋ node --test
- [x] UI（セットアップ→選択→プレイ→結果）・audio・store
- [x] ブラウザで1ゲーム通し確認（早押し・一斉回答・2026ヒット・再開・メニュー）
- [x] README
- [x] GitHub Pages 公開 https://rnq27gq.github.io/intro-quiz/
- [ ] 実機確認（Bluetooth・画面消灯・モバイル回線）

## Review
- テスト: node --test test/game.test.mjs 13/13 pass（実データ371曲の表記・読み・別名セルフマッチ含む）
- 未確認: 実機（iPhone/Android）でのBluetooth再生・Wake Lock・モバイル回線
