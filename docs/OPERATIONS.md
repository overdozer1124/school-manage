# 運営者向け手順（初期設定）

本番のデータベースを用意した直後、最初の学校と管理者を作るための手順です（Issue #127）。学校を作る画面は用意しません。運営者がサーバー上でコマンドを実行します。

## 前提

- platform のデータベースに接続できる環境変数 `PLATFORM_DATABASE_URL` が設定されていること。
- リポジトリのルートで依存関係がインストール済みであること（`pnpm install`）。
- 本番サーバーでは、ビルド済みの `dist/` を使う `setup:school:prod` / `setup:platform-admin:prod` / `setup:school-type:prod` / `setup:school-masters:prod` / `setup:register-school:prod` を使います（手順は [DEPLOY.md](DEPLOY.md) の「6. 最初の学校を作る」）。意味は開発用のコマンドと同じです。
- コマンドは起動時に未適用のマイグレーションを自動で適用します。空のデータベースからそのまま実行できます（先に `pnpm --filter @school-manage/platform db:migrate` を実行しても構いません）。

## 最初の学校と管理者を作る

```sh
pnpm --filter @school-manage/platform setup:school \
  --slug <学校の slug> \
  --name <学校名> \
  --admin-email <管理者のメールアドレス> \
  --admin-name <管理者の名前> \
  --school-type <校種> \
  [--plan <契約プラン>]
```

- `--school-type` は必須です（Issue #158）。校種は `elementary`（小学校）/ `junior_high`（中学校）/ `compulsory`（義務教育学校）のいずれかで、省略や違う値を指定するとエラーで終了し、何も作られません。
- 1 回の実行で、学校・管理者の「人」と承認済みの所属・行事予定と時間割の役割 `Admin`・行事予定と時間割の契約（どちらも状態 `active`、開始日は実行日、終了日なし、プランは `--plan` の値で、省略すると `standard`）を、1 つのトランザクションでまとめて作ります。
- あわせて、校種の学年（小学校 1〜6年 / 中学校 1〜3年 / 義務教育学校 1〜9年）と日課パターン（通常日課・短縮日課、時限の時刻を含む）も同じトランザクションで作ります。初期値は共通基盤の定義（`packages/calendar-types`）が正本で、作った後は学校側で自由に直せます。
- 同じ slug が既にある場合は、エラーで終了し、何も作られません。slug を変えるか、既存の学校を確認してください。
- 実行内容は `audit_log` に `setup.school` として記録されます（要約に校種と、両製品分を作ったことを含みます）。
- このコマンドは新しい学校のためのものです。既にある学校に時間割の契約を後から付けるときは、下の「既存の学校を台帳に登録する」を使います。

成功すると、次のように両製品の契約と役割が出力されます。

```text
学校を作成しました。
  school_id: <学校 ID（UUID）>
  slug: <学校の slug>
  名前: <学校名>
  校種: 中学校
  管理者: <メールアドレス>（person_id: <人の ID>）
  行事予定の契約: schedule / plan=standard / active
  時間割の契約: timetable / plan=standard / active
  管理者の役割: schedule=Admin / timetable=Admin
```

### 学校を作るときの運用（対応表への追記までが1手順）

学校の台帳の正本は共通基盤の `schools` です（Issue #410）。学校は時間割側では作らず、必ず次の順で作ります。

1. 共通基盤の `setup:school` で学校を作る（行事予定と時間割の両方が初期化されます）。
2. 出力の `school_id` を、slug・学校 ID・学校名の対応表へ追記し、時間割側へ渡す。**ここまで終えて、学校の作成が完了です。**
3. 時間割側は、対応表を取り込んでから、その学校の利用を始める。

- 下の `setup:register-school` で学校を登録したときも、同じように対応表へ追記します。
- 対応表には、時間割の特殊な学校 `system` を含めません（共通基盤に対応する学校がありません）。
- 追記を忘れると、共通基盤にあるのに時間割が ID を知らない学校ができます。対応表に誤りや漏れがあれば、共通基盤の `schools` を正として作り直します。

## 既存の学校を台帳に登録する（Issue #410）

時間割側にだけある学校を共通基盤に登録するコマンドです。共通基盤に登録済みの学校に、時間割の契約だけを後から付けるときにも使います。

```sh
pnpm --filter @school-manage/platform setup:register-school \
  --slug <学校の slug> \
  --name <学校名> \
  --school-type <校種> \
  [--admin-email <管理者のメールアドレス>] \
  [--admin-name <管理者の名前>]
```

- 足りないものだけを足します。学校が無ければ学校を作り、時間割の契約が無ければ付けます（プラン `standard`、状態 `active`、開始日は実行日、終了日なし）。2回流しても二重には登録されず、2回目は「登録済み（変更なし）」と出ます。
- 行事予定の役割・契約と、学年・日課などのマスタには触れません（作りもしません）。
- 学校名は、時間割側の登録名をそのまま指定します。同じ slug の学校が既にあり、名前か校種が指定と違う場合（校種が未設定の場合を含む）は、エラーで終了し、何も変わりません。校種が未設定の学校は、先に `setup:school-type` で設定します。
- `--admin-email` を省略すると、人・所属・役割には触れません。新しく登録した学校は「台帳にはあるが、まだ誰も入れない学校」になります（故障ではありません）。
- `--admin-email` を指定すると、その人を探し（無ければ `--admin-name` の名前で登録。パスワードは発行しません）、所属が無ければ承認済みで作り、時間割の役割が無ければ `Admin` を付けます。行事予定の役割は付けません。
- 既にある契約・所属・役割は書き換えません。終了した契約、停止中の所属、`Admin` 以外の役割などが見つかったときは、そのままにして「注意」の行で知らせます。
- 出力は `school_id`・`slug`・今回作ったものの一覧です。`school_id` は対応表へ追記します（上の「学校を作るときの運用」）。
- 実行内容は、変更が無かったときも含めて `audit_log` に `setup.register_school` として記録されます（要約に、作ったものの一覧を含みます）。
- 本番では `setup:register-school:prod` を使います（意味は同じです）。

## 既存の学校に校種を設定する

校種の仕組みより前に作った学校は、校種が未設定（null）になっています。その学校に校種だけを設定するコマンドです（Issue #158）。

```sh
pnpm --filter @school-manage/platform setup:school-type \
  --slug <学校の slug> \
  --school-type <校種>
```

- 設定するのは校種だけで、その学校の学年・日課などのマスタには触れません。
- 存在しない slug を指定すると、エラーで終了します。
- 実行内容は `audit_log` に `setup.school_type` として記録されます。

## 既存の学校に標準構成を入れる（Issue #159）

校種の仕組みより前に作った学校など、行事予定の定義が何もない学校には、校種ごとの「標準構成」が入ります。標準構成は、学校が最初に画面を開いたときに自動で入るのが原則です（項目定義とビューがどちらも0件の学校だけ）。ここでは、運営者がサーバー側で明示的に入れる手順を書きます。

標準構成の中身（校種ごと）:

- 共通基盤のマスタ: 校種の学年（小学校 1〜6年 / 中学校 1〜3年 / 義務教育学校 1〜9年）と日課パターン（通常日課・短縮日課）。学校に無い種類だけを作ります。
- 項目・対象軸: 小学校はプリセット `elementary_bus`、中学校は `junior_high`＋職員動静・〆切、義務教育学校は新プリセット `compulsory`（対象軸「課程」〔前期課程・後期課程〕を含む）。
- 当番定義「日番」（粒度は日、通年、輪番リストは空）・種別テンプレートの既定・休暇の分類の既定。
- ビュー: 職員用月表（最初に開く）・職員用週表（2週間）・職員用カレンダー・職員用年間表・保護者用月表・生徒用月表。中学校だけ部活動表も入ります。列は校種の表（Issue #157）のとおりです。

運営者が入れる場合は、次の順に3つのコマンドを実行します。各製品のコマンドは自分のデータベースにだけ書きます（共通基盤のコマンドが行事予定のデータベースに書くことはなく、逆もありません）。

```sh
# 1. 校種が未設定の学校だけ: 校種を設定する（設定済みなら不要）
pnpm --filter @school-manage/platform setup:school-type \
  --slug <学校の slug> \
  --school-type <校種>

# 2. 共通基盤のマスタ（学年・日課・休暇の分類）を用意する
pnpm --filter @school-manage/platform setup:school-masters \
  --slug <学校の slug>

# 3. 行事予定の標準構成を入れる（school_id と校種は 2 の出力のもの）
pnpm --filter @school-manage/schedule setup:standard \
  --school-id <school_id> \
  --school-type <校種>
```

- `setup:school-type` と `setup:school-masters` は `PLATFORM_DATABASE_URL`、`setup:standard` は `SCHEDULE_DATABASE_URL` が必要です。
- `setup:school-masters` の出力（`school_id` と `school_type`）を、そのまま `setup:standard` の `--school-id` と `--school-type` に渡します。
- 適用は「足りないものだけ入れる」方式です。学校が名前を変えた項目・ビューや、自分で作った定義はそのまま残ります。どのコマンドも2回流しても件数は増えません。
- 結果（校種、それぞれ作った件数・入れた件数）が出力されます。
- 実行内容は、共通基盤の `audit_log` に `setup.school_masters`、行事予定の `audit_log` に `standard_setup.apply` として記録されます（自動・画面のボタンからの適用も同じです）。
- 本番では、ビルド済みの `dist/` を使う `:prod` 版（`setup:school-type:prod` / `setup:school-masters:prod` / `setup:standard:prod`）を使います（意味は開発用のコマンドと同じです）。

### 仮の行の件名を用務の欄へ移す（Issue #200）

行事に「用務」の欄が入る前からある仮の行（名簿にない名前で入れた出張など）は、件名が題名の中にしかありません。次のコマンドで、学校ごとに題名から件名を取り出して用務の欄へ移します。題名は変えません。

```sh
# まず --dry-run で、移す行と取り出す件名の一覧を確認する
pnpm --filter @school-manage/schedule setup:provisional-purpose \
  --school-id <school_id> --dry-run
# 確認できたら、--dry-run を外して流す
pnpm --filter @school-manage/schedule setup:provisional-purpose \
  --school-id <school_id>
```

- `SCHEDULE_DATABASE_URL` と `PLATFORM_DATABASE_URL` の両方が必要です（ひな形は行事予定の DB、行事は共通基盤の DB にあります）。本番では `:prod` 版（`setup:provisional-purpose:prod`）を使います。
- 対象は、件名を聞く種別（手順に「用務」がある種別、今は出張）の仮の行のうち、名前のある行だけです。自動の題名「名前（種別）」だけの行は件名なしのまま、件名だけの行と休暇の仮の行は対象外です。
- 移した件数が出力されます。用務が入っている行は触らないので、2回流しても結果は同じです（2回目は0件）。

hashitatekaisei（義務教育学校）への適用は、デプロイ後に次の順で行います。

```sh
pnpm --filter @school-manage/platform setup:school-type:prod \
  --slug hashitatekaisei --school-type compulsory
pnpm --filter @school-manage/platform setup:school-masters:prod \
  --slug hashitatekaisei
pnpm --filter @school-manage/schedule setup:standard:prod \
  --school-id <setup:school-masters の出力の school_id> --school-type compulsory
```


### 管理者のログイン

- このコマンドはパスワードを発行しません。パスワードを引数で渡したり、画面に表示したり、ログに残したりすることはありません。
- 管理者は、登録したメールアドレスの Google アカウントで **Google ログイン** します。Google が確認済みのメールアドレスが登録と一致すれば、初回ログイン時に Google ID が自動で紐付けられます（時間割の `setPassword` と同じく、初回ログインは Google を前提とし、パスワード設定はログイン後の操作とする流れに合わせています）。
- ログインできれば学校が自動で選ばれ、行事予定の画面が開けます（契約と役割が作ってあるため 403 にはなりません）。

## 運営者（platform_admins）を追加する

```sh
pnpm --filter @school-manage/platform setup:platform-admin \
  --email <メールアドレス> \
  [--name <名前>]
```

- メールアドレスで既存の「人」を探し、無ければメールのみで登録します（`--name` は新規登録のとき必須）。
- 既に運営者の人をもう一度追加しようとすると、エラーで終了し、何も変わりません。
- 実行内容は `audit_log` に `setup.platform_admin` として記録されます。
- 注意：運営者は原則として Google ログインを使えません（デプロイで `ALLOW_SUPERADMIN_GOOGLE_LOGIN=true` を設定した場合のみ可）。運営者になる人がログイン手段を持っていることを先に確認してください。

### 時間割コンソールへの入り方（アカウント統一 段1）

共通基盤に、運営者かどうかだけを答える窓口 `GET /platform/api/v1/auth/operator` があります（Issue #406）。時間割のシステムコンソール（`/system/timetable/`）は、時間割サーバーがこの窓口に利用者のセッション Cookie を転送して運営者を判定し、入れる形になります（時間割側の実装は別リポジトリ）。

- 運営者なら 200、ログイン済みでも運営者でなければ 403、未ログインなら 401 を返します。学校への所属・役割・契約は判定に使いません。
- ただし、ログインには従来どおり、どこかの学校への有効な所属が必要です。

**運営者を作る順序**：段1では、運営者の Google ログインを許可します（ODN の決定）。必ず次の順に行います。

1. 共通基盤の環境変数に `ALLOW_SUPERADMIN_GOOGLE_LOGIN=true` を設定し、再起動する。Google ログインが従来どおり使えることを確認する。
2. 上のコマンドで運営者を作成する。
3. 作成直後に、運営者本人が実際に Google ログインできることを確認する。

順序を守らずに先に運営者を作ると、本人の Google ログインが 403 になり、パスワードが無ければ締め出されます。

**戻し方**

- 時間割コンソールへの入口だけを止めるときは、時間割側の設定で共通基盤経由の入口を止めます。
- 運営者をやめるときは、`platform_admins` のその人の行を削除します。削除コマンドは無いので、削除と `audit_log` への記録をセットにした運用手順を用意してから実施します。締め出されたときも、行を削除すれば Google ログインが復活します。
- `ALLOW_SUPERADMIN_GOOGLE_LOGIN` を戻すのは、運営者の行を消した**後**です。行が残ったまま戻すと、本人が Google ログインできなくなります。
