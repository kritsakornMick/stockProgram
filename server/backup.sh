#!/bin/sh
# Every night after 02:00 (Thai time): the whole database and all photos into backups/<date>/, kept for
# 30 days. Also runs once right away when today has no backup yet. "backup.sh once" makes one now.
set -eu
umask 077
KEEP_DAYS=30

make_backup() {
  name=$1
  work="/backups/.working"
  rm -rf "$work"
  mkdir -p "$work"
  pg_dump --format=custom --file="$work/stock.dump"
  # A dump that cannot be read back is worth nothing: list it before keeping it.
  pg_restore --list "$work/stock.dump" >/dev/null
  tar -czf "$work/photos.tar.gz" -C /data .
  rm -rf "/backups/$name"
  mv "$work" "/backups/$name"
  chown -R "$(stat -c %u:%g /backups)" "/backups/$name"
  echo "$(date '+%F %T') สำรองข้อมูลแล้ว: backups/$name"
}

if [ "${1:-}" = "once" ]; then
  make_backup "$(date +%F_%H%M%S)"
  exit 0
fi

while true; do
  today=$(date +%F)
  if [ ! -d "/backups/$today" ] && { [ "$(date +%H)" -ge 2 ] || [ -z "$(ls /backups)" ]; }; then
    if make_backup "$today"; then
      find /backups -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +$KEEP_DAYS -exec rm -rf {} +
    else
      echo "$(date '+%F %T') สำรองข้อมูลไม่สำเร็จ จะลองใหม่ใน 10 นาที" >&2
    fi
  fi
  sleep 600
done
