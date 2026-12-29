#!/bin/sh
# Puts one backup back: docker compose run --rm restore 2026-12-31
# Everything recorded after that backup is lost, so it asks first. Stop the app before (docs/INSTALL.md).
set -eu
folder="/backups/${1:-}"
if [ -z "${1:-}" ] || [ ! -f "$folder/stock.dump" ]; then
  echo "ระบุชื่อชุดสำรองที่มีอยู่:"
  ls /backups
  exit 1
fi
printf 'จะแทนที่ข้อมูลทั้งหมดด้วยชุดสำรอง %s ข้อมูลหลังจากนั้นจะหายไป พิมพ์ yes เพื่อยืนยัน: ' "$1"
read -r answer
[ "$answer" = "yes" ] || { echo "ยกเลิก"; exit 1; }
# One transaction: either the whole backup is back, or nothing changed.
pg_restore --clean --if-exists --single-transaction --exit-on-error --dbname=stock "$folder/stock.dump"
tar -xzf "$folder/photos.tar.gz" -C /data
echo "นำข้อมูลกลับแล้ว ต่อไปสั่ง: docker compose up -d"
