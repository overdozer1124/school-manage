# 環境変数の一覧

本番で使う環境変数の名前と意味の一覧です（Issue #132）。**値はここに書きません。** 実際の値は、サーバー上の `/etc/school-manage/platform.env` と `/etc/school-manage/schedule.env` にだけ置きます（置き方は [DEPLOY.md](DEPLOY.md)）。

「必須」の変数が未設定だと、そのサービスは起動を止めます（既定値で勝手に動くことはしません。Issue #5 の方針）。

## 共通

| 名前 | 必須 | 秘密 | 意味 |
|---|---|---|---|
| `NODE_ENV` | 本番では `production` を設定 | ― | `production` のとき、起動時にマイグレーションを流してから受け付けを始めます。 |

## platform（共通基盤）

| 名前 | 必須 | 秘密 | 意味 |
|---|---|---|---|
| `PLATFORM_ENV_FILE` | 任意（既定 `/etc/school-manage/platform.env`） | ― | サービスが起動時に読む環境変数ファイルの場所（Issue #155）。本番では既定のままにします。バックアップ（9 章）も同じ変数で同じ場所を指します。 |
| `PLATFORM_DATABASE_URL` | 必須 | 秘密 | platform の DB への接続文字列。専用利用者 `platform_app` のものを使います（他の DB には接続できません）。 |
| `PLATFORM_PORT` | 任意（既定 3001） | ― | platform が受け付けるポート。 |
| `PLATFORM_HOST` | 任意 | ― | platform が待ち受けるアドレス。未設定のとき、本番（`NODE_ENV=production`）では `127.0.0.1`（同じサーバーの nginx からだけ届く形）、開発では全アドレスになります。 |
| `JWT_SECRET` | 必須 | 秘密 | ログインセッションの JWT の署名鍵。未設定だと起動しません。既定値はありません。 |
| `JWT_EXPIRES_IN` | 任意（既定 `7d`） | ― | セッションの有効期間。数値＋単位（`s`/`m`/`h`/`d`）で書きます。 |
| `GOOGLE_CLIENT_ID` | 任意 | ― | Google ログインのクライアント ID。`GOOGLE_CLIENT_SECRET` と組で設定します（片方だけはエラー）。 |
| `GOOGLE_CLIENT_SECRET` | 任意 | 秘密 | Google ログインのクライアントシークレット。 |
| `ALLOW_SUPERADMIN_GOOGLE_LOGIN` | 任意 | ― | `true`（または `1`）のとき、運営者（platform_admins）も Google ログインできます。未設定では運営者は Google ログインできません。 |
| `ALLOW_OPERATOR_SCHEDULE_ENTRY` | 任意（既定 `false`） | ― | 運営者（platform_admins）が、所属のない学校の行事予定表へ入室できるようにするスイッチ（Issue #417）。`true`（または `1`）で有効になります。手順と戻し方は [OPERATIONS.md](OPERATIONS.md) の「運営者の行事予定入室」。 |
| `LOGIN_RATE_LIMIT_MAX_FAILURES` | 任意（既定 10） | ― | メールアドレスごとに許すパスワードログイン失敗の回数（これを超えると 429）。 |
| `LOGIN_RATE_LIMIT_WINDOW_SECONDS` | 任意（既定 900） | ― | 上の失敗回数を数える時間枠（秒）。 |
| `LOGIN_RATE_LIMIT_IP_MAX_FAILURES` | 任意（既定 100） | ― | 接続元ごとに許す失敗の回数。学校の NAT を考えてメールアドレスごとの制限より大きくしてあります。 |
| `TRUST_PROXY` | 任意 | ― | Express の `trust proxy` 設定（例：`loopback`）。nginx の後ろで動かすとき、接続元を正しく判定するために設定します。 |
| `PUBLIC_READ_SERVICE_TOKEN` | 任意 | 秘密 | 公開閲覧（Issue #82）の基盤側の認証情報。schedule 側の同名変数と**同じ値**にします。未設定だと公開閲覧の読み取りはすべて拒否されます。 |
| `CHANGES_SCHEDULE_SERVICE_TOKEN` | 任意 | 秘密 | 行事予定アプリが変更一覧を取りに来るときに提示する認証情報。行事予定アプリのサーバー側にも**同じ値**を設定します。 |
| `CHANGES_TIMETABLE_SERVICE_TOKEN` | 任意 | 秘密 | 時間割アプリ向けの同上の認証情報。時間割アプリのサーバー側にも同じ値を設定します。 |
| `WEBHOOK_SCHEDULE_URL` | 任意 | ― | 変更通知（webhook）の送り先（行事予定の受信窓口）。`WEBHOOK_SCHEDULE_SECRET` と組で設定します。受信側が無いアプリには設定しません。 |
| `WEBHOOK_SCHEDULE_SECRET` | 任意 | 秘密 | 行事予定向け webhook の署名鍵。受信側と**同じ値**にします。 |
| `WEBHOOK_TIMETABLE_URL` | 任意 | ― | 時間割向け webhook の送り先。`WEBHOOK_TIMETABLE_SECRET` と組で設定します。 |
| `WEBHOOK_TIMETABLE_SECRET` | 任意 | 秘密 | 時間割向け webhook の署名鍵。受信側と同じ値にします。 |
| `ALERT_EMAIL_TO` | 任意 | ― | 配送の滞留の知らせ（Issue #135）の送り先（運営者のメールアドレス）。`SMTP_HOST` と組で設定します。未設定だと知らせはログに出ます。 |
| `SMTP_HOST` | 任意 | ― | 滞留の知らせを送る SMTP サーバーのホスト名。 |
| `SMTP_PORT` | 任意 | ― | SMTP のポート。未設定なら `SMTP_SECURE=tls` のとき 465、それ以外は 587。 |
| `SMTP_SECURE` | 任意 | ― | 接続の保護の形：`tls`（接続直後から TLS、465 番の形）/ `starttls`（既定。サーバーが STARTTLS を提示しなければ送らずに失敗します）/ `plain`（平文。認証なしの社内リレー専用で、`SMTP_USER` を設定しても認証しません）。 |
| `SMTP_USER` | 任意 | ― | SMTP の認証の利用者名。`SMTP_PASSWORD` と組で設定します。 |
| `SMTP_PASSWORD` | 任意 | 秘密 | SMTP の認証のパスワード。 |
| `SMTP_FROM` | 任意 | ― | 知らせの送信元アドレス。未設定なら `SMTP_USER`、それも無ければ `ALERT_EMAIL_TO` と同じになります。 |
| `ALERT_LAG_THRESHOLD_MINUTES` | 任意（既定 30） | ― | 配送の滞りとみなす、一番古い未配送の変更の待ち時間（分）。 |
| `ALERT_CHECK_INTERVAL_SECONDS` | 任意（既定 60） | ― | 滞留を確かめる間隔（秒）。 |
| `PLATFORM_DEV_AUTH` | 開発専用 | ― | `1` で開発用の認証アダプタを有効にします。**本番では絶対に設定しません。** |

## schedule（行事予定）

| 名前 | 必須 | 秘密 | 意味 |
|---|---|---|---|
| `SCHEDULE_ENV_FILE` | 任意（既定 `/etc/school-manage/schedule.env`） | ― | サービスが起動時に読む環境変数ファイルの場所（Issue #155）。本番では既定のままにします。バックアップ（9 章）も同じ変数で同じ場所を指します。 |
| `SCHEDULE_DATABASE_URL` | 必須 | 秘密 | schedule の DB への接続文字列。専用利用者 `schedule_app` のものを使います（他の DB には接続できません）。 |
| `PLATFORM_BASE_URL` | 必須 | ― | platform のオリジン（末尾の `/` なし）。同一サーバー内では `http://127.0.0.1:3001` の形にします。未設定だと起動しません。 |
| `SCHEDULE_PORT` | 任意（既定 3002） | ― | schedule が受け付けるポート。 |
| `SCHEDULE_HOST` | 任意 | ― | schedule が待ち受けるアドレス。未設定のとき、本番（`NODE_ENV=production`）では `127.0.0.1`（同じサーバーの nginx からだけ届く形）、開発では全アドレスになります。 |
| `PUBLIC_READ_SERVICE_TOKEN` | 任意 | 秘密 | 公開閲覧で platform に提示する認証情報。platform 側と**同じ値**にします。 |
| `TRUST_PROXY` | 任意 | ― | Express の `trust proxy` 設定（例：`loopback`）。公開閲覧の接続元ごとの制限を正しく数えるために、nginx の後ろでは設定します。 |
| `PLATFORM_DEV_AUTH` | 開発専用 | ― | `1` で開発用の認証アダプタを有効にします。**本番では絶対に設定しません。** |

## ビルド時（schedule の画面）

| 名前 | 必須 | 秘密 | 意味 |
|---|---|---|---|
| `VITE_SCHEDULE_DEV_ADAPTER` | 開発専用 | ― | 開発用アダプタを画面に組み込むビルド変数。**本番のビルドでは絶対に設定しません**（開発用のデータが画面に出てしまいます）。 |

## バックアップ（deploy/backup、Issue #134）

毎日のバックアップ（`deploy/backup/backup-db.sh`）が使う変数です。本番では `/etc/school-manage/backup.env` にだけ置きます（置き方は [DEPLOY.md](DEPLOY.md) の 9 章）。DB の接続文字列は既存の `platform.env` / `schedule.env`（`PLATFORM_DATABASE_URL` / `SCHEDULE_DATABASE_URL`）から読むので、ここには持ちません。

| 名前 | 必須 | 秘密 | 意味 |
|---|---|---|---|
| `BACKUP_PG_DIR` | 任意（既定 `<リポジトリ>/backups/pg`） | ― | dump の保存先。時間割のバックアップと同じ名前・同じ既定です。 |
| `BACKUP_PG_KEEP_DAYS` | 任意（既定 `30`） | ― | 何日より古い世代（dump / マニフェスト / sha256）を消すか。`0` で消しません。時間割と同じ意味です。 |
| `BACKUP_OFFSITE_DIR` | 任意 | ― | VPS の外の保管先のパス（マウントした外部ストレージなど）。設定すると毎回のバックアップをここにもコピーし、コピーできない場合は失敗として知らせます。 |
| `BACKUP_NOTIFY_TO` | 任意 | ― | バックアップ失敗の通知先メールアドレス（カンマ区切りで複数可）。`SMTP_HOST` と両方を設定した場合だけメールを送ります。 |
| `SMTP_HOST` | 任意 | ― | 通知メールを送る SMTP サーバー。Issue #135 の通知と共通の名前です。 |
| `SMTP_PORT` | 任意（既定 `587`） | ― | SMTP のポート。 |
| `SMTP_SECURE` | 任意（既定 `starttls`） | ― | `tls`（暗黙 TLS、465）/ `starttls` / `plain`（平文）。`plain` は認証なしの社内リレー専用です（`SMTP_USER` / `SMTP_PASSWORD` を設定しても認証しません。認証情報が平文で流れるため）。 |
| `SMTP_USER` | 任意 | ― | SMTP の認証ユーザー。`SMTP_PASSWORD` と組で設定します。`SMTP_SECURE=plain` のときは使いません。 |
| `SMTP_PASSWORD` | 任意 | 秘密 | SMTP の認証パスワード。`SMTP_SECURE=plain` のときは使いません。 |
| `SMTP_FROM` | 任意 | ― | 通知メールの送信元。未設定なら `SMTP_USER` を使います。 |
| `BACKUP_ENV_FILE` | 任意（既定 `/etc/school-manage/backup.env`） | ― | バックアップ設定ファイルの場所（cron 以外から呼ぶときの差し替え用）。 |
| `PLATFORM_ENV_FILE` | 任意（既定 `/etc/school-manage/platform.env`） | ― | `PLATFORM_DATABASE_URL` を読むファイルの場所。platform サービス自身が起動時に読むファイルの場所（上の platform の表）と同じ変数です。 |
| `SCHEDULE_ENV_FILE` | 任意（既定 `/etc/school-manage/schedule.env`） | ― | `SCHEDULE_DATABASE_URL` を読むファイルの場所。schedule サービス自身が起動時に読むファイルの場所（上の schedule の表）と同じ変数です。 |
