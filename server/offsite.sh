#!/usr/bin/env bash
# Sends the nightly backups to the same encrypted store outside the server as the HR and marketing systems
# (/etc/hr-backup.env), under the tag "stock". Run by cron, see docs/INSTALL-HR-SERVER.md.
set -euo pipefail

ENV_FILE="${BACKUP_ENV:-/etc/hr-backup.env}"
BACKUPS="${BACKUPS_DIR:-/opt/stock/backups}"

fail() {
  trap - ERR
  echo "$1" >&2
  if [[ -n "${ALERT_WEBHOOK:-}" ]]; then
    curl -fsS -m 10 -H 'Content-Type: application/json' \
      --data "$(printf '{"content":"ระบบสต็อค: ส่ง backup ออกนอก server ไม่สำเร็จ: %s"}' "$1")" \
      -- "$ALERT_WEBHOOK" >/dev/null 2>&1 || echo "ส่ง webhook ไม่สำเร็จ" >&2
  fi
  exit 1
}
trap 'fail "ล้มที่บรรทัด $LINENO"' ERR

[[ -r "$ENV_FILE" ]] || fail "ไม่มีไฟล์ $ENV_FILE (ตั้งตามคู่มือ backup ของระบบ HR ก่อน)"
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

# The backup container works in Thai time. No backup of today means that it failed: say so.
today="$(TZ=Asia/Bangkok date +%F)"
[[ -s "$BACKUPS/$today/stock.dump" ]] || fail "ยังไม่มีชุดสำรองของวันที่ $today"

# --retry-lock: wait when another system is still using the store.
restic backup --retry-lock 30m --host hr-server --tag stock "$BACKUPS"
# Only the snapshots of this system (--tag).
restic forget --retry-lock 30m --host hr-server --tag stock --group-by host,tags \
  --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
echo "ส่ง backup เสร็จ"
