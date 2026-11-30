#!/usr/bin/env bash
set -euo pipefail

# 每日 03:00 MySQL 8.0 自动压缩备份与 30 天滚动清理脚本（供 2C2G 生产服务器 crontab 使用）
BACKUP_DIR="${BACKUP_DIR:-/var/backups/tdcharge}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
CONTAINER_NAME="${MYSQL_CONTAINER:-tdcharge-mysql}"
DB_NAME="${MYSQL_DATABASE:-tdcharge}"
DB_USER="${MYSQL_USER:-tdcharge}"
DB_PASSWORD="${MYSQL_PASSWORD:?MYSQL_PASSWORD must be set}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="${BACKUP_DIR}/${DB_NAME}_${STAMP}.sql.gz"

docker exec -e MYSQL_PWD="$DB_PASSWORD" "$CONTAINER_NAME" \
  mysqldump --single-transaction --routines --triggers --quick -u"$DB_USER" "$DB_NAME" \
  | gzip -9 > "$OUT_FILE"

find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "[backup-mysql] saved: $OUT_FILE"
