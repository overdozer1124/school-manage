# 設計文書

| 文書 | 内容 |
|---|---|
| [DESIGN-AUTH-TENANCY.md](DESIGN-AUTH-TENANCY.md) | 認証・認可・テナント分離（判断 D-1〜D-7） |
| [DESIGN-INTEGRATION.md](DESIGN-INTEGRATION.md) | 共通基盤の学校暦・共通マスタと時間割との連携、実装の土台、作業の進め方（連携1〜7、§7〜§9） |
| [schedule/DESIGN.md](schedule/DESIGN.md) | 行事予定アプリの DB・カスタマイズ設計（定義駆動モデル、v0.6） |
| [HANDOFF-2026-11-07.md](HANDOFF-2026-11-07.md) | セッションの引き継ぎ（開いている PR・Issue、未起票の作業、確認事項） |
| [OPERATIONS.md](OPERATIONS.md) | 運営者向け手順（初期設定：最初の学校・管理者・運営者の作成コマンド） |
| [DEVELOPMENT.md](DEVELOPMENT.md) | 開発手順（共通基盤と行事予定を手元で一緒に動かす） |
| [DEPLOY.md](DEPLOY.md) | 運営者向け手順（初回の配備：DB と利用者の作成、環境変数、ビルド、PM2 での起動、/healthz の確認、最初の学校、nginx の振り分けと TLS まで） |
| [ENVIRONMENT.md](ENVIRONMENT.md) | 環境変数の一覧（名前と意味だけ。値は書かない） |
| [WORKFLOW.md](WORKFLOW.md) | Issue と PR による作業の流れ（Builder＝Muse、起票とレビュー＝Claude、連絡＝swarmchat） |

これらは overdozer1124/school-schedule から移したもので、2026-11-07 以降はこちらが正本です。試作のコードと、試作のレビュー対応記録（REVIEW-RESPONSE.md）は school-schedule に残っています。

食い違いがあれば、日付の新しい決定を優先します。DESIGN-INTEGRATION.md の決定は、schedule/DESIGN.md の古い記述（例：§10.2 の「二つのモード」）より優先します。
