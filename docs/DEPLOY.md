# 初回の配備の手順（運営者向け）

共通基盤（platform）と行事予定（schedule）を、本番の VPS に初めて置くまでの手順です（Issue #132）。
前提は DESIGN-INTEGRATION §8.3 のとおりで、置き場所は**時間割と同じ VPS**、ドメインは `school-manage.jp` です。

- **本番サーバーでの作業は荒木が行います。** この手順書はその作業のためのものです。
- 常駐のさせ方は時間割の本番にそろえました：**PM2** でプロセスを常駐させ、環境変数の正本は**リポジトリの外**（`/etc/school-manage/`）に置きます（時間割は `/etc/school-timetable/` に正本を置く運用です）。
- nginx の振り分けと TLS は、この手順の後に 8 で行います（Issue #133）。バックアップは、この手順の後に 9 で行います（Issue #134）。監視は Issue #135 です。時間割の本番の設定は変えません（nginx は、時間割のサイトに別のファイルを読み込む形で足します。8 を見てください）。

## 全体の流れ

1. DB と接続用の利用者を作る
2. コードを置いてビルドする
3. 環境変数を `/etc/school-manage/` に置く
4. PM2 で起動する（起動時にマイグレーションが自動で流れる）
5. `/healthz` で確認する
6. 最初の学校を作る（Issue #127 のコマンド）

## 1. DB と利用者の作成

Postgres は時間割と**同じサーバー**を使い、DB を分けて作ります（8-3-2：platform／schedule／timetable の3つ）。接続用の利用者も DB ごとに分け、他の DB には接続できないようにします。

Postgres の管理者で接続し、次を実行します（パスワードはその場で決めた強いものに置き換え、ここには書き残しません）。

```sql
CREATE ROLE platform_app LOGIN PASSWORD '<platform 用の強いパスワード>';
CREATE ROLE schedule_app LOGIN PASSWORD '<schedule 用の強いパスワード>';
CREATE DATABASE platform OWNER platform_app;
CREATE DATABASE schedule OWNER schedule_app;
REVOKE CONNECT ON DATABASE platform FROM PUBLIC;
REVOKE CONNECT ON DATABASE schedule FROM PUBLIC;
GRANT CONNECT ON DATABASE platform TO platform_app;
GRANT CONNECT ON DATABASE schedule TO schedule_app;
```

（開発・検証用の Docker では、同じ内容を `docker/postgres/init.sh` が自動で行います。）

### 他の DB を読めないことの確認

schedule の利用者で platform の DB に接続を試みます。**拒否されるのが正しい結果**です（platform の利用者で schedule を試す場合も同じです）。

```sh
psql "postgresql://schedule_app@127.0.0.1:5432/platform" -c "select 1"
# → FATAL: permission denied for database "platform" と出れば、分離できています
```

権限の一覧は管理者で次でも確認できます。

```sql
SELECT datname, datacl FROM pg_database WHERE datname IN ('platform', 'schedule');
```

## 2. コードの配置とビルド

配置先は時間割と並べて `/opt/school-manage` とします。

```sh
cd /opt
git clone https://github.com/overdozer1124/school-manage.git
cd school-manage
pnpm install --frozen-lockfile
pnpm build
```

- `pnpm build` は、platform と schedule のサーバー（`dist/`）と、schedule の画面（`schedule/client/dist/`）をまとめてビルドします。platform の画面はまだ無いので、その分は自動で飛ばされます（画面ができたら同じコマンドでビルドされます）。
- メモリの小さい VPS でビルドが止まる場合は、時間割の手順と同じく `export NODE_OPTIONS="--max-old-space-size=2048"` を付けてから再実行してください。
- 作業ユーザーのそろえ方：初回の配置はこの手順のとおり root で行い、4 で配置先の所有者を専用ユーザー `school-manage` に変えます。**2回目以降の更新（7）は、配置からビルドまで `school-manage` ユーザーで行ってください**（`sudo -u school-manage -H` を付けます）。root のまま更新すると、ファイルの所有者が混ざって PM2 側から読み書きできないファイルができます。

## 3. 環境変数の置き場所

環境変数の正本はリポジトリの外に、サービスごとに1ファイル置きます（時間割が `/etc/school-timetable/` に正本を置く運用に合わせた形です）。

```sh
sudo mkdir -p /etc/school-manage
sudo nano /etc/school-manage/platform.env   # platform 用の変数を書く
sudo nano /etc/school-manage/schedule.env   # schedule 用の変数を書く
sudo chmod 600 /etc/school-manage/platform.env /etc/school-manage/schedule.env
# 持ち主は、PM2 と cron を動かす専用ユーザー school-manage にする
# （600 のまま root の持ち物だと、そのユーザーからは読めない）
sudo chown school-manage: /etc/school-manage/platform.env /etc/school-manage/schedule.env
```

- 持ち主を `school-manage` にするのは、各サービスが起動時にこのファイルを自分で読むためです（4。サービスは `school-manage` ユーザーで動きます）。cron のバックアップ（9）も、同じ2ファイルを `school-manage` ユーザーで直接読みます。専用ユーザーは 4 で作るので、初回の配置では、4 でユーザーを作った後に上の `chown` を実行してください。
- 変数の一覧と意味は [ENVIRONMENT.md](ENVIRONMENT.md) を見てください。**値はリポジトリやチャットに書かないでください。**
- 秘密の値は、その場で生成します。例：`openssl rand -base64 32`（`JWT_SECRET` 用）。
- 接続文字列は、1で作った利用者と DB の組み合わせになります（`PLATFORM_DATABASE_URL` は `platform_app` で `platform` へ、`SCHEDULE_DATABASE_URL` は `schedule_app` で `schedule` へ）。
- `PUBLIC_READ_SERVICE_TOKEN` は、platform と schedule の両方のファイルに**同じ値**を書きます。
- Google ログインを使う場合は、Google のクライアント（OAuth）に**承認済みのリダイレクト URI** として `https://school-manage.jp/platform/login` を登録してください。ログイン画面は `/platform/login` にあります（Issue #149：`/login` は時間割 v4 のログインの入口なので、共通基盤は使いません）。
- `PLATFORM_DEV_AUTH` と `VITE_SCHEDULE_DEV_ADAPTER` は開発専用です。本番のファイルには書かないでください。
- **この VPS ではポートを変えます。** 既定の 3001（platform）と 3002（schedule）は、時間割の v4（3001）と v5（3002）がすでに使っています。そのままでは起動時にポートがぶつかるので、`platform.env` に `PLATFORM_PORT=3101`、`schedule.env` に `SCHEDULE_PORT=3102` を書いてください（8.1）。以下の確認コマンドも 3101 / 3102 で書いてあります。
- nginx の後ろで動かすので、両方のファイルに `TRUST_PROXY=loopback` を書いてください（接続元の判定と、ログイン試行回数の数え方のためです）。

## 4. 起動（PM2）

時間割と同じく PM2 で常駐させます。運用は root ではなく専用ユーザーで行います。

```sh
# 初回だけ：専用ユーザーと配置先の所有者
sudo adduser --disabled-password --gecos "" school-manage
sudo chown -R school-manage:school-manage /opt/school-manage

# PM2 の導入（未導入の場合）
sudo npm install -g pm2

# 起動（school-manage ユーザーで）
sudo -u school-manage -H pm2 start /opt/school-manage/deploy/ecosystem.config.cjs
sudo -u school-manage -H pm2 save

# 再起動後も自動で立ち上がるようにする（表示されたコマンドを root で1回実行）
env PATH=$PATH pm2 startup systemd -u school-manage --hp /home/school-manage
```

- `deploy/ecosystem.config.cjs` が、platform と schedule の2プロセスの定義です。環境変数は、**各サービスが起動時に3のファイルを自分で読みます**（`process.loadEnvFile`。platform は `/etc/school-manage/platform.env`、schedule は `/etc/school-manage/schedule.env`。場所は `PLATFORM_ENV_FILE` / `SCHEDULE_ENV_FILE` で変えられます）。PM2 には env ファイルを渡す機能が無いため（`env_file` を書いても読まれません。Issue #155 で実証）、PM2 の定義には秘密の値を持たせません。時間割の本番も、サーバー自身が正本の env ファイルを読む形で、PM2 はプロセスの常駐だけを担っています。
- **起動時にマイグレーションが自動で流れます**（`NODE_ENV=production` のとき、受け付けを始める前に未適用分を適用します）。手で流す場合は、先に環境変数を読み込んでから（`set -a; . /etc/school-manage/platform.env; set +a` の形。6 と同じです）`pnpm --filter @school-manage/platform db:migrate` と `pnpm --filter @school-manage/schedule db:migrate` を実行してください。
- 2回目以降の起動では、マイグレーションの記録用の表がすでにあるため、ログに `relation "__drizzle_migrations" already exists, skipping` という NOTICE が出ることがあります。害はありません（「記録用の表は作成済みなので飛ばした」という意味です）。
- 必須の環境変数が足りないと、プロセスは起動を止めてエラーを出します（既定値で動き続けることはしません）。`pm2 logs` で理由を確認してください。

## 5. /healthz の確認

VPS の中で、両方のサービスが答えることを確認します。

```sh
curl -s http://127.0.0.1:3101/healthz   # platform → {"status":"ok"} が返ればよい
curl -s http://127.0.0.1:3102/healthz   # schedule → {"status":"ok"} が返ればよい
```

どちらも HTTP 200 で `{"status":"ok"}` が返れば、起動はできています。ドメイン経由の確認は nginx（Issue #133）の後に行います。

### 外から直接届かないことの確認

本番では、両サービスは `127.0.0.1` でだけ待ち受けます（nginx と同じサーバー内からしか届かない形です）。VPS のファイアウォールが 3101・3102 を開けていても、nginx と TLS を通さずに外から直接届くことはありません。待ち受けているアドレスを確認してください。

```sh
ss -ltnp | grep -E ':(3101|3102)'
# → 127.0.0.1:3101 / 127.0.0.1:3102 のように出ればよい
```

`0.0.0.0:3001` のように出た場合は全アドレスで待ち受けているので、`/etc/school-manage/` の env ファイルに `PLATFORM_HOST` / `SCHEDULE_HOST` の指定が無いか（あれば外すか `127.0.0.1` にする）、`NODE_ENV=production` で起動しているかを確認してください。

## 6. 最初の学校を作る

platform の環境変数を読み込んでから、Issue #127 のコマンドを実行します（詳しい意味は [OPERATIONS.md](OPERATIONS.md)）。

```sh
cd /opt/school-manage
set -a; . /etc/school-manage/platform.env; set +a
pnpm --filter @school-manage/platform setup:school:prod \
  --slug <学校の slug> \
  --name <学校名> \
  --admin-email <管理者のメールアドレス> \
  --admin-name <管理者の名前> \
  --school-type <校種>
```

- `setup:school:prod` は、ビルド済みの `dist/` を使う本番用です（開発用の `setup:school` と同じ動きで、マイグレーションも自動で適用されます）。
- `--school-type`（校種：`elementary` = 小学校 / `junior_high` = 中学校 / `compulsory` = 義務教育学校）は必須です。校種の学年と日課パターンも一緒に作られます（詳しくは [OPERATIONS.md](OPERATIONS.md)）。
- パスワードは発行されません。管理者は登録したメールアドレスの Google アカウントでログインします。
- 運営者（platform_admins）を追加するときは `setup:platform-admin:prod` を同じ形で使います。
- 校種の仕組みより前に作った学校に校種を設定するときは `setup:school-type:prod --slug <slug> --school-type <校種>` を使います（校種だけを設定し、学年・日課には触れません）。

## 7. 更新の手順（2回目以降）

配置からビルドまでは、ファイルの所有者をそろえるため `school-manage` ユーザーで行います（2 の注意も見てください）。

```sh
sudo -u school-manage -H git -C /opt/school-manage pull
sudo -u school-manage -H bash -c 'cd /opt/school-manage && pnpm install --frozen-lockfile && pnpm build'
sudo -u school-manage -H pm2 restart school-manage-platform school-manage-schedule
curl -s http://127.0.0.1:3101/healthz
curl -s http://127.0.0.1:3102/healthz
```

再起動時にもマイグレーションは自動で適用されます。

**環境変数だけを変えたときも、この再起動だけで反映されます。** 各サービスは起動のたびに `/etc/school-manage/` の自分のファイルを読み直すので（4）、ファイルを直してから上の `pm2 restart` を実行してください。コードの更新が無い場合は、先頭の2行（pull とビルド）は飛ばして構いません。

## 8. nginx の振り分けと TLS（Issue #133）

1〜7 でサービスが VPS の中で動くようになったら、ドメイン `school-manage.jp` からの振り分けを nginx に足します。**この作業も荒木が行います。** 時間割の本番は同じ nginx で動いているので、手順は「時間割の設定を変えずに、別のファイルを読み込む形で足す」形にしてあります（時間割の v5 の振り分けが、同じやり方で足されています）。

### 8.1 前提（この VPS の今の形）

時間割のリポジトリの本番資料（`docs/deploy-shin-vps.md` §10、`docs/v5-planning/29`・`40`）から読み取れる、今の形です。

- サイトの設定は `/etc/nginx/sites-available/timetable`（`sites-enabled/` からリンク）。`server_name` は `school-manage.jp www.school-manage.jp` です。
- 証明書は certbot（Let's Encrypt）で入っていて、HTTPS の server ブロックと HTTP から HTTPS への転送は、このサイトファイルの中に certbot が書いています。
- 時間割 v4 は `location /` → `127.0.0.1:3001`、v5 は別のファイル `/etc/nginx/snippets/v5-school-slug-timetable.conf` を HTTPS の server ブロックに読み込んで `/{slug}/timetable/` → `127.0.0.1:3002` に振り分けています。
- school-manage はこの形に相乗りします。新しい振り分けは別のファイル `/etc/nginx/snippets/school-manage.conf`（雛形はリポジトリの `deploy/nginx/school-manage.conf`）に置き、HTTPS の server ブロックに読み込みを 1 行足すだけにします。時間割の location は書き換えません。
- ポートは 3 のとおり、platform が 3101、schedule が 3102 です（3001 / 3002 は時間割が使用中）。

振り分けの対応は次のとおりです（8-3-1）。どちらのサービスもパスの付け替えなしで受けます。

| パス | 振り分け先 |
|---|---|
| `/platform/…`（ログイン画面 `/platform/login` と API `/platform/api/v1/…`） | platform（3101） |
| `/favicon.ico`（ブラウザが自動で取りに来るアイコン。Issue #385） | platform（3101） |
| `/{slug}/schedule/…` | schedule（3102） |
| `/{slug}/timetable/…` と `/`、`/login` | 時間割（既存の設定のまま、この手順では触らない） |

platform は `GET /` にも答えます（Issue #366 の紹介ページ。ログイン済みの人には、所属する学校の行事予定表 `/{slug}/schedule/` と時間割表 `/{slug}/timetable/` を選ぶ画面を返します。Issue #370）。公開の `/` をここへ振り分けるのは時間割側の設定（`location = /`）の変更で、この雛形には書きません。紹介ページと選択画面の CSS は `/platform/login/assets/` から配るため、`/` のほかに足す振り分けはありません。

アイコン（ファビコン）の元は `assets/favicon/` の1か所で、platform と schedule の画面のビルドがそれぞれの `dist/` に写します（Issue #385）。各画面は自分のパスの下（`/platform/login/favicon.svg`、`/{slug}/schedule/favicon.svg` など）を参照します。`/favicon.ico` の振り分けは、自分のアイコンを指定していない時間割の画面にも効きます。

ログイン画面は `/platform/login` です（Issue #149）。`/login` は時間割 v4 がログインの入口に使っているため、この雛形では振り分けません（設計 8-3-1 の「ログインは共通基盤に寄せる」は、時間割が共通基盤へ移ったあとの話です）。platform の前置一致には `^~` を付け、時間割のサイトファイルにある正規表現の location（静的ファイル向けなど）に先を越されないようにしています。

ログインの Cookie は `Secure` 属性つきで発行されるため、**HTTPS でないとブラウザが Cookie を送らず、ログインできません**。HTTP から HTTPS への転送（certbot が設定済み）が効いていることが前提です。nginx は `X-Forwarded-Proto` などを各サービスへ渡し、各サービスは `TRUST_PROXY=loopback`（3 で設定）でそれを受けます。

### 8.2 反映の手順

Google ログインを使う場合は、反映の前に、3 で書いた承認済みのリダイレクト URI（`https://school-manage.jp/platform/login`）が Google のクライアントに登録済みであることを確かめてください。未登録だと、nginx の振り分けが正しくても Google ログインだけが失敗します。

```sh
# 1. サイトファイルの控えを取る（戻すときに使います）
sudo cp /etc/nginx/sites-available/timetable /etc/nginx/sites-available/timetable.bak-$(date +%Y%m%d%H%M%S)

# 2. 雛形を置く
sudo cp /opt/school-manage/deploy/nginx/school-manage.conf /etc/nginx/snippets/school-manage.conf

# 3. HTTPS の server ブロックに読み込みを足す
sudo nano /etc/nginx/sites-available/timetable
```

3 では、**443 を listen している server ブロックの中**（`v5-school-slug-timetable.conf` の読み込みがあるブロック）に、次の 1 行を足してください。HTTP（80）のブロックには足さないでください（そちらは HTTPS への転送だけをするブロックです）。

```nginx
    include /etc/nginx/snippets/school-manage.conf;
```

```sh
# 4. 設定の確認と再読み込み
sudo nginx -t
sudo systemctl reload nginx
```

`nginx -t` でエラーが出たら、再読み込みはせずに 8.5 の戻し方で戻してください。

### 8.3 確認の手順

先に時間割が止まっていないことを確かめ、次に school-manage を確かめます。

```sh
# 時間割（既存の動きが変わっていないこと）
curl -s http://127.0.0.1:3001/health    # v4 → DB 名 timetable の応答が返ればよい
curl -s http://127.0.0.1:3002/health    # v5 → 応答が返ればよい
curl -sI https://school-manage.jp/ | head -1                 # → HTTP/2 200 など、応答が返ればよい
curl -sI https://school-manage.jp/hashitatekaisei/timetable/ | head -1   # v5 の時間割が返ればよい

# 時間割 v4 のログイン（/login が時間割の入口のままであること）
#   反映の前にも同じコマンドで今の答えを控えておき、反映後と見比べてください。
#   前後とも時間割 v4 のログインが返ること（school-manage のログイン画面に
#   ならないこと）。コードだけでは見分けにくいので、最後にブラウザでも確かめます。
curl -s https://school-manage.jp/login -o /dev/null -w '%{http_code}\n'   # → 反映の前と同じコード

# school-manage
curl -s http://127.0.0.1:3101/healthz   # platform
curl -s http://127.0.0.1:3102/healthz   # schedule
curl -sI http://school-manage.jp/platform/login | head -1    # → 301（HTTPS への転送）
curl -s https://school-manage.jp/platform/login -o /dev/null -w '%{http_code}\n'   # → 200（ログイン画面）
curl -s https://school-manage.jp/platform/api/v1/auth/me -o /dev/null -w '%{http_code}\n'   # → 401（未ログイン。platform が答えている証拠）
curl -s https://school-manage.jp/favicon.ico -o /dev/null -w '%{http_code} %{content_type}\n'   # → 200 と image/ で始まる種類（アイコン）
curl -s https://school-manage.jp/<学校の slug>/schedule/ -o /dev/null -w '%{http_code}\n'   # → 200（行事予定の画面）
```

最後に、ブラウザで `https://school-manage.jp/platform/login` から実際にログインできること（Cookie の `Secure` が効くのは HTTPS だけなので、この確認が要ります）と、ログイン後に行事予定の画面が開くことを確かめてください。あわせて、`https://school-manage.jp/login` が時間割 v4 のログイン画面のままであることも、目で確かめてください。

### 8.4 TLS（証明書）

- 証明書は時間割のサイトで使っているもの（Let's Encrypt、`school-manage.jp` と `www.school-manage.jp`）をそのまま使います。新しい振り分けは同じ server ブロックの中なので、証明書の追加作業はありません。
- 更新は certbot の自動更新（systemd のタイマー）に任せます。状態は次で確認できます。更新のときに nginx の再読み込みは certbot が行います。

```sh
sudo certbot certificates          # 証明書の期限
systemctl status certbot.timer     # 自動更新のタイマー
sudo certbot renew --dry-run       # 更新の練習（実際には更新しない）
```

- もし証明書がまだ無い状態から始める場合は、時間割の手順（`docs/deploy-shin-vps.md` §10）と同じく、サイトを置いてから次で取ります。certbot が HTTPS のブロックと HTTP からの転送をサイトファイルに書き込みます。

```sh
sudo certbot --nginx -d school-manage.jp -d www.school-manage.jp
```

### 8.5 戻し方

振り分けを足したことで問題が出たら、読み込みを外せば元の状態に戻ります（時間割には影響しません）。

```sh
sudo nano /etc/nginx/sites-available/timetable
# 8.2 の 3 で足した include の 1 行を消す（または行頭に # を付ける）
sudo nginx -t && sudo systemctl reload nginx
```

サイトファイル自体が壊れたときは、8.2 の 1 で取った控えから戻します。

```sh
sudo cp /etc/nginx/sites-available/timetable.bak-<日時> /etc/nginx/sites-available/timetable
sudo nginx -t && sudo systemctl reload nginx
```

戻した後は、8.3 の時間割の確認だけを行ってください。`/etc/nginx/snippets/school-manage.conf` は、読み込みが無ければ効かないので、置いたままで問題ありません。

### 8.6 本番で確認する項目

この手順はリポジトリと時間割の本番資料から作りました。本番のサイトファイルそのものはここから読めないため、8.2 の前に次を本番で確認してください。

- `/etc/nginx/sites-available/timetable` の現在の内容（certbot 反映後の HTTPS ブロックの形、`server_name` の行、既存の `include` の置き場所）。足す 1 行の位置は、実際のファイルに合わせて決めてください。
- サイトファイルの中にある既存の正規表現の location（`location ~` や `~*`、静的ファイル向けのものなど）の有無と、`include` を置く位置の前後関係。`/{slug}/schedule/` は正規表現の location で受けるため、正規表現どうしでは先に書かれたものが勝ちます。既存の正規表現が schedule のパスにも当てはまる場合は、`include` をそれより前に置いてください（platform の `/platform/` は `^~` で受けるので、正規表現に先を越されることはありません）。
- サイトファイルや既存の `include` に `location = /favicon.ico` が既に無いこと。あると重複で `nginx -t` が失敗するので、どちらか一方だけを残してください（Issue #385）。
- `sudo certbot certificates` で、`school-manage.jp` の証明書が有効期限内にあること。
- DNS で `school-manage.jp` がこの VPS を向いていること。

## 9. 毎日のバックアップと復元（Issue #134）

1〜8 で本番が動くようになったら、DB の毎日のバックアップを設定します。**この作業も荒木が行います。** 設計の根拠は DESIGN-INTEGRATION §8-3-2（毎日のフルバックアップを VPS の外に保管、時間割の既存の手順を共通化、復元の練習を定期的に行う）です。

### 9.1 仕組み（時間割との対応）

時間割の本番バックアップ（school-timetable の `docs/deploy-shin-vps.md` §16、`scripts/backup-postgres.ts`、`scripts/vps-backup-pg.sh`）と同じ考え方にそろえています。

| 項目 | 時間割 | school-manage |
|---|---|---|
| 取り方 | `pg_dump` カスタム形式（`--no-owner --no-acl`） | 同じ |
| ファイル名 | `timetable-pg-<日時>.dump` | `platform-pg-<日時>.dump` / `schedule-pg-<日時>.dump` |
| 保存先 | `BACKUP_PG_DIR`（既定 `<リポジトリ>/backups/pg`） | 同じ（名前も既定も同じ） |
| 世代 | `BACKUP_PG_KEEP_DAYS` 日（既定 30、0 で消さない） | 同じ |
| 定期実行 | cron 毎日 3:15、ラッパースクリプト経由 | cron 毎日 3:35、`deploy/backup/backup-db.sh` を直接 |
| 復元 | `pg_restore --clean --if-exists --no-owner --no-acl` | 同じ（9.4） |

時間割と違うところと、その理由です。

- **対象が2つの DB です。** platform と schedule の両方を取り、片方でも失敗したら全体を失敗として知らせます。
- **検証とマニフェストを毎回行います。** dump が `pg_restore` で読めることを確かめ、sha256 と一緒に `backup-manifest-<日時>.json` に記録します（時間割の完全バックアップにある manifest / sha256 の考え方を、毎日のバックアップにも入れた形です）。「ファイルはあるが中身が壊れている」状態で成功扱いにしないためです。
- **VPS の外へのコピーを自動で行います。** 時間割の手順では「別ディスク・別マシン・オブジェクトストレージへ定期的にコピーしてください」という運用上の注意でしたが、設計 8-3-2 の「VPS の外に保管」を確実にするため、`BACKUP_OFFSITE_DIR` を設定すると毎回コピーまで行います（コピーできなければ失敗として知らせます）。
- **失敗したらメールで知らせます。** 時間割の仕組みには無い追加です（設計 8-3-3：バックアップの失敗も監視と同じくメールで知らせる）。設定は 9.2 の `backup.env` です。
- **実行時刻を 3:35 にずらしています。** 同じ Postgres への `pg_dump` が時間割（3:15）と重ならないようにするためです。

### 9.2 設定の手順

前提：`postgresql-client`（`pg_dump` / `pg_restore`）が入っていること。無ければ `sudo apt install postgresql-client` で入れます。

```sh
# 1. バックアップの設定ファイルを置く（値はここにだけ書く）
sudo cp /opt/school-manage/deploy/backup/backup.env.example /etc/school-manage/backup.env
sudo nano /etc/school-manage/backup.env
sudo chmod 600 /etc/school-manage/backup.env
# cron は school-manage ユーザーで動くので、持ち主も school-manage にする
# （600 のまま root の持ち物だと cron から読めず、失敗のメールも送られない）
sudo chown school-manage: /etc/school-manage/backup.env
```

DB の接続文字列を読む `platform.env` と `schedule.env` も、cron を動かす `school-manage` が読めることを確かめます。持ち主は 3 の手順で `school-manage` になっているはずです（権限は 600 のまま）。

```sh
sudo -u school-manage test -r /etc/school-manage/platform.env && echo platform.env OK
sudo -u school-manage test -r /etc/school-manage/schedule.env && echo schedule.env OK
# 読めない場合は、3 の手順（持ち主を school-manage にする chown）を見直してください
```

`backup.env` に書くのは、保存先・世代・VPS 外の保管先・失敗通知の宛先と SMTP です（変数の一覧は [ENVIRONMENT.md](ENVIRONMENT.md) の「バックアップ」）。DB の接続文字列は、既存の `/etc/school-manage/platform.env` と `schedule.env` から読むので、ここには書きません。`BACKUP_OFFSITE_DIR` には、VPS の外の保管先（マウントした外部ストレージや別ディスク）のパスを書いてください。**この設定をしないと、バックアップは VPS の中だけに残ります。**

```sh
# 2. 先に手で1回実行して、成功することを確かめる（9.3）
sudo -u school-manage -H /opt/school-manage/deploy/backup/backup-db.sh

# 3. cron に登録する（雛形は deploy/backup/crontab.example）
sudo touch /var/log/school-manage-backup.log
sudo chown school-manage /var/log/school-manage-backup.log
sudo -u school-manage crontab -e
#   35 3 * * * /opt/school-manage/deploy/backup/backup-db.sh >> /var/log/school-manage-backup.log 2>&1
```

### 9.3 実行結果の確認

```sh
ls -lt /opt/school-manage/backups/pg | head        # BACKUP_PG_DIR を変えた場合はその場所
cat /opt/school-manage/backups/pg/backup-manifest-<日時>.json
cd /opt/school-manage/backups/pg && sha256sum -c backup-<日時>.sha256   # → 両方 OK
tail /var/log/school-manage-backup.log
```

マニフェストには、DB ごとにファイル名・大きさ・sha256・dump の目次件数が記録されます。失敗したときは、スクリプトが 0 以外で終わり、`backup.env` の宛先に「[school-manage] バックアップ失敗」という件名のメールが届きます（SMTP が未設定の場合はメールは送られず、ログにその旨が残ります）。

### 9.4 復元の手順

**本番の DB を上書きする前に、必ず 9.5 の練習の形で別 DB に戻して確かめてください。** いきなり本番へ戻すのは最後の手段です。

```sh
# 1. 戻すファイルを決め、壊れていないことを確かめる
cd /opt/school-manage/backups/pg        # VPS 外の保管先から取る場合はそちらのフォルダで
sha256sum -c backup-<日時>.sha256       # → 両方 OK であること

# 2. 別 DB に戻す（接続文字列は /etc/school-manage/*.env のものを使い、
#    DB 名だけを復元用に変えます）
pg_restore --clean --if-exists --no-owner --no-acl \
  -d "postgresql://platform_app@127.0.0.1:5432/platform_restore_check" \
  platform-pg-<日時>.dump
pg_restore --clean --if-exists --no-owner --no-acl \
  -d "postgresql://schedule_app@127.0.0.1:5432/schedule_restore_check" \
  schedule-pg-<日時>.dump
```

（復元用の DB は先に作っておきます。`CREATE DATABASE platform_restore_check OWNER platform_app;` など。パスワードを含む接続文字列を履歴に残したくない場合は、`psql` の `\password` ではなく、各サービスの env ファイルを読み込んで DB 名だけ差し替える形でも構いません。）

本番へ戻す場合は、対象を本番の DB 名（`platform` / `schedule`）に変えて同じコマンドを実行します。その前に、**今の本番の状態も先にバックアップ**しておいてください（`backup-db.sh` を手で1回実行する）。戻した後は、両サービスの `/healthz` と、ログインして行事予定の画面が開くことを確かめます。

### 9.5 復元の練習の手順

設計 8-3-2 のとおり、復元の練習を定期的に（目安：月に1回）行います。練習は本番に触りません。

1. 9.4 の 1 で、最新のバックアップの sha256 が合うことを確かめる。
2. 復元用の DB（`platform_restore_check` / `schedule_restore_check`）を作る。
3. 9.4 の 2 で、両方の dump を復元用の DB に戻す。
4. 中身を確かめる。学校の数と、行事の件数が、本番と大きくずれていないこと。

```sql
-- platform_restore_check で
SELECT count(*) FROM schools;
-- schedule_restore_check で
SELECT count(*) FROM events;
```

5. 復元用の DB を消す（`DROP DATABASE platform_restore_check;` など）。

練習で失敗したら、本番の障害のときに復元できないということです。原因を直し、バックアップの取り方から見直してください。

### 9.6 戻し方

バックアップの設定を止める場合は、cron の1行を消す（または行頭に `#` を付ける）だけです。サービス本体には影響しません。`/etc/school-manage/backup.env` と保存先の dump は、復元に使うことがあるので消さないでください。
## 10. 外形監視と配送の滞留の知らせ（Issue #135）

本番が止まったときと、変更の配送が滞ったときに、運営者がメールで気づけるようにします。根拠は DESIGN-INTEGRATION 8-3-3 です。

### 10.1 前提：/healthz は DB まで確かめる

両サービスの `/healthz` は、DB に届くかまで確かめてから答えます。DB に届かない間は HTTP 503（`{"status":"error"}`）を返し、200 は返しません。プロセスが生きていても DB が落ちていれば、外形監視が異常として拾えます。

外形監視はドメイン経由で確かめるため、nginx の雛形（`deploy/nginx/school-manage.conf`）に監視用の割り当てが入っています（`/platform/healthz` → platform の `/healthz`、`/schedule/healthz` → schedule の `/healthz`）。雛形を置き直したときは 8.2 と同じ流れで反映し、次で確認してください。

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://school-manage.jp/platform/healthz   # → 200
curl -s -o /dev/null -w '%{http_code}\n' https://school-manage.jp/schedule/healthz   # → 200
```

### 10.2 外形監視の設定（UptimeRobot）

使うサービスは **UptimeRobot** です。無料プランで HTTP(s) 監視を 5 分間隔で使え、異常時にメールで知らせる設定ができるためです。設定は運営者が行います。

1. UptimeRobot にアカウントを作ります（無料プランで構いません）。
2. 監視を 2 つ追加します（種類は「HTTP(s)」、間隔は 5 分）：
   - `https://school-manage.jp/platform/healthz`
   - `https://school-manage.jp/schedule/healthz`
   
   どちらも、HTTP 200 が返る間だけを正常とする設定にします。`/healthz` は DB に届かないと 503 を返すので、プロセスの停止と DB の不通の両方に気づけます。
3. 通知先に運営者のメールアドレスを登録し、2 つの監視に紐付けます。
4. 試しに片方のサービスを止めて（`pm2 stop`）、数分以内に知らせが届くことを確認してから、元に戻します。

### 10.3 配送の滞留の知らせ（メール）の設定

共通基盤は、webhook の送り先が設定されているアプリについて、まだ届いていない変更のうち一番古いものがしきい値（既定 30 分）を超えて待つと、運営者へメールで知らせます。滞りが続く間は再送せず、追いつくと止まります（次の滞りではまた知らせます）。知らせの文面には、学校や個人の情報は入りません（アプリ名・待っている件数・待ち時間・通し番号だけです）。

設定は platform の環境変数（`/etc/school-manage/platform.env`）で行います。値はサーバー上にだけ置き、リポジトリには書きません（名前と意味の一覧は ENVIRONMENT.md にもあります）。

| 名前 | 必須 | 意味 |
|---|---|---|
| `ALERT_EMAIL_TO` | メールで知らせるなら必須 | 知らせの送り先（運営者のメールアドレス）。 |
| `SMTP_HOST` | メールで知らせるなら必須 | 送信に使う SMTP サーバーのホスト名。 |
| `SMTP_PORT` | 任意 | SMTP のポート。未設定なら、`SMTP_SECURE=tls` のとき 465、それ以外は 587。 |
| `SMTP_SECURE` | 任意 | 接続の保護の形：`tls`（接続直後から TLS、465 番の形）/ `starttls`（既定、587 番の形。サーバーが STARTTLS を提示しなければ送らずに失敗します）/ `plain`（平文。認証なしの社内リレー専用で、`SMTP_USER` を設定しても認証しません）。バックアップ失敗の知らせ（9 章）と名前・意味は共通です。 |
| `SMTP_USER` / `SMTP_PASSWORD` | 任意（組で設定） | SMTP の認証情報。`SMTP_PASSWORD` は秘密情報です。 |
| `SMTP_FROM` | 任意 | 送信元アドレス。未設定なら `SMTP_USER`、それも無ければ `ALERT_EMAIL_TO` と同じになります。 |
| `ALERT_LAG_THRESHOLD_MINUTES` | 任意（既定 30） | 滞りとみなす待ち時間（分）。 |
| `ALERT_CHECK_INTERVAL_SECONDS` | 任意（既定 60） | 滞りを確かめる間隔（秒）。 |

設定後は platform を再起動し、ログに `delivery lag alerts enabled (mail: configured)` と出ることを確認してください。

メールが送れないときも、サービスは止まりません。platform のログに `delivery lag alert could not be sent for …` と残り、次の確認のときに送り直します。SMTP を設定していない場合、知らせはメールではなく platform のログに `delivery lag alert for …` と出ます。
