#!/usr/bin/env bash
# school-manage 本番 DB の毎日バックアップ（Issue #134）
#
# 時間割の本番バックアップ（school-timetable の scripts/backup-postgres.ts と
# scripts/vps-backup-pg.sh）と同じ考え方にそろえています:
#   - pg_dump のカスタム形式（--no-owner --no-acl）
#   - 保存先は BACKUP_PG_DIR（既定: <リポジトリ>/backups/pg）
#   - 世代は BACKUP_PG_KEEP_DAYS 日（既定 30、0 で消さない）
#   - cron から毎日、ラッパーなしでこのスクリプトを直接呼ぶ
#
# 時間割と違うところ（理由は docs/DEPLOY.md の 9 章）:
#   - 対象 DB が2つ（platform / schedule）
#   - 検証ゲート: dump が pg_restore で読めることと sha256 を確かめ、
#     backup-manifest-<日時>.json に記録する（時間割の完全バックアップの
#     manifest / sha256 の考え方を毎日のバックアップにも入れたもの）
#   - VPS の外の保管先（BACKUP_OFFSITE_DIR）へのコピー（設計 8-3-2 の
#     「VPS の外に保管」を自動で行うため）
#   - 失敗したら運営者へメールで知らせる（notify-failure.mjs）
#
# 設定は環境変数から読みます。cron から呼ぶときのために、次のファイルが
# あれば（未設定の変数だけ）読み込みます。秘密の値はリポジトリには置かず、
# /etc/school-manage/ のファイル（chmod 600）にだけ置きます。
#   BACKUP_ENV_FILE    既定 /etc/school-manage/backup.env（バックアップ用）
#   PLATFORM_ENV_FILE  既定 /etc/school-manage/platform.env（PLATFORM_DATABASE_URL）
#   SCHEDULE_ENV_FILE  既定 /etc/school-manage/schedule.env（SCHEDULE_DATABASE_URL）
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# KEY=VALUE 形式のファイルを、未設定の変数だけ読み込む（eval はしない）
# ファイルはあるのに読めない場合は、黙って先へ進まず失敗で止める
# （cron のユーザーから読めない設定ファイルがあると、バックアップも
#  失敗通知のメールも動かず、誰も気づかないため）
load_env_file() {
  local file="$1" line key value
  [[ -f "$file" ]] || return 0
  if [[ ! -r "$file" ]]; then
    echo "[backup] 失敗: 設定ファイルが読めません: $file" >&2
    exit 1
  fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*$ ]] && continue
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" == *"="* ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    key="$(echo "$key" | tr -d '[:space:]')"
    [[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
    # 前後の空白と引用符を取り除く
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"
    if [[ "$value" == \"*\" && "$value" == *\" ]]; then value="${value:1:-1}"; fi
    if [[ "$value" == \'*\' && "$value" == *\' ]]; then value="${value:1:-1}"; fi
    if [[ -z "${!key+x}" ]]; then
      export "$key=$value"
    fi
  done < "$file"
}

load_env_file "${BACKUP_ENV_FILE:-/etc/school-manage/backup.env}"
load_env_file "${PLATFORM_ENV_FILE:-/etc/school-manage/platform.env}"
load_env_file "${SCHEDULE_ENV_FILE:-/etc/school-manage/schedule.env}"

BACKUP_PG_DIR="${BACKUP_PG_DIR:-$REPO_ROOT/backups/pg}"
KEEP_DAYS_RAW="${BACKUP_PG_KEEP_DAYS:-30}"
if [[ "$KEEP_DAYS_RAW" =~ ^[0-9]+$ ]]; then KEEP_DAYS="$KEEP_DAYS_RAW"; else KEEP_DAYS=30; fi
OFFSITE_DIR="${BACKUP_OFFSITE_DIR:-}"
TS="$(date +%Y-%m-%dT%H-%M-%S)"

log() { echo "[backup] $*"; }

# 失敗時の通知は1回だけ。通知自体の失敗で終了コードは変えない。
NOTIFIED=0
fail() {
  local message="$1"
  echo "[backup] 失敗: $message" >&2
  if [[ "$NOTIFIED" -eq 0 ]]; then
    NOTIFIED=1
    if [[ -n "${BACKUP_NOTIFY_TO:-}" && -n "${SMTP_HOST:-}" ]]; then
      BACKUP_FAILURE_MESSAGE="$message" BACKUP_FAILURE_WHEN="$TS" \
        node "$SCRIPT_DIR/notify-failure.mjs" || \
        echo "[backup] 失敗通知の送信にも失敗しました" >&2
    else
      echo "[backup] 通知先（BACKUP_NOTIFY_TO / SMTP_HOST）が未設定のため、メール通知は送りません" >&2
    fi
  fi
  exit 1
}

command -v pg_dump >/dev/null 2>&1 || fail "pg_dump が見つかりません（postgresql-client が必要です）"
command -v pg_restore >/dev/null 2>&1 || fail "pg_restore が見つかりません（postgresql-client が必要です）"
[[ -n "${PLATFORM_DATABASE_URL:-}" ]] || fail "PLATFORM_DATABASE_URL が未設定です"
[[ -n "${SCHEDULE_DATABASE_URL:-}" ]] || fail "SCHEDULE_DATABASE_URL が未設定です"

mkdir -p "$BACKUP_PG_DIR" || fail "保存先を作れません: $BACKUP_PG_DIR"
if [[ -n "$OFFSITE_DIR" ]]; then
  mkdir -p "$OFFSITE_DIR" || fail "VPS 外の保管先を作れません: $OFFSITE_DIR"
fi

# 1つの DB をバックアップし、検証して、マニフェスト用の JSON 断片を返す
#   $1: 表示名（platform / schedule）  $2: 接続文字列
#   成功したら globals: DUMP_FILE / DUMP_SIZE / DUMP_SHA256 / DUMP_TOC
backup_one() {
  local name="$1" url="$2"
  DUMP_FILE="$BACKUP_PG_DIR/$name-pg-$TS.dump"
  log "$name のバックアップを開始します: $DUMP_FILE"
  if ! pg_dump --format=custom --no-owner --no-acl -f "$DUMP_FILE" "$url"; then
    rm -f "$DUMP_FILE"
    fail "$name の pg_dump が失敗しました"
  fi
  # 検証ゲート: 空でないこと、pg_restore で目次が読めること
  if [[ ! -s "$DUMP_FILE" ]]; then
    rm -f "$DUMP_FILE"
    fail "$name の dump が空です"
  fi
  local toc
  if ! toc="$(pg_restore --list "$DUMP_FILE" 2>/dev/null)"; then
    rm -f "$DUMP_FILE"
    fail "$name の dump が pg_restore で読めません"
  fi
  DUMP_TOC="$(printf '%s\n' "$toc" | grep -c ';' || true)"
  DUMP_SIZE="$(stat -c %s "$DUMP_FILE")"
  DUMP_SHA256="$(sha256sum "$DUMP_FILE" | awk '{print $1}')"
  log "$name のバックアップができました（$DUMP_SIZE バイト、目次 $DUMP_TOC 件）"
}

backup_one platform "$PLATFORM_DATABASE_URL"
PLATFORM_JSON="{\"name\":\"platform\",\"file\":\"$(basename "$DUMP_FILE")\",\"bytes\":$DUMP_SIZE,\"sha256\":\"$DUMP_SHA256\",\"tocEntries\":$DUMP_TOC}"
PLATFORM_FILE="$DUMP_FILE"

backup_one schedule "$SCHEDULE_DATABASE_URL"
SCHEDULE_JSON="{\"name\":\"schedule\",\"file\":\"$(basename "$DUMP_FILE")\",\"bytes\":$DUMP_SIZE,\"sha256\":\"$DUMP_SHA256\",\"tocEntries\":$DUMP_TOC}"
SCHEDULE_FILE="$DUMP_FILE"

# マニフェストと sha256（時間割の完全バックアップと同じ形）
MANIFEST_FILE="$BACKUP_PG_DIR/backup-manifest-$TS.json"
SHA_FILE="$BACKUP_PG_DIR/backup-$TS.sha256"
cat > "$MANIFEST_FILE" << JSON
{
  "backupType": "school-manage-pg-dump",
  "createdAt": "$TS",
  "databases": [
    $PLATFORM_JSON,
    $SCHEDULE_JSON
  ]
}
JSON
{
  (cd "$BACKUP_PG_DIR" && sha256sum "$(basename "$PLATFORM_FILE")")
  (cd "$BACKUP_PG_DIR" && sha256sum "$(basename "$SCHEDULE_FILE")")
} > "$SHA_FILE" || fail "sha256 ファイルを書けませんでした"
log "マニフェストを書きました: $MANIFEST_FILE"

# VPS の外の保管先へコピー（設定がある場合）
if [[ -n "$OFFSITE_DIR" ]]; then
  for f in "$PLATFORM_FILE" "$SCHEDULE_FILE" "$MANIFEST_FILE" "$SHA_FILE"; do
    cp "$f" "$OFFSITE_DIR/" || fail "VPS 外の保管先へコピーできません: $f"
  done
  log "VPS 外の保管先へコピーしました: $OFFSITE_DIR"
fi

# 古い世代の削除（時間割と同じく、更新時刻が KEEP_DAYS 日より前のもの）
prune_dir() {
  local dir="$1"
  [[ "$KEEP_DAYS" -gt 0 && -d "$dir" ]] || return 0
  find "$dir" -maxdepth 1 -type f \
    \( -name '*-pg-*.dump' -o -name 'backup-manifest-*.json' -o -name 'backup-*.sha256' \) \
    -mtime "+$KEEP_DAYS" -delete || true
}
prune_dir "$BACKUP_PG_DIR"
if [[ -n "$OFFSITE_DIR" ]]; then prune_dir "$OFFSITE_DIR"; fi

log "バックアップが完了しました（$TS）"
