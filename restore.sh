#!/bin/sh
# バックアップから戻す。サーバーを止め、戻して、また動かすところまで行う
#   ./restore.sh                 戻せるバックアップの一覧（サーバーは止めない）
#   ./restore.sh latest          いちばん新しい分に戻す
#   ./restore.sh 2026-12-25-14   一覧にある名前を指定して戻す
set -eu
cd "$(dirname "$0")"
tool() { docker compose run --rm --no-deps -T notes node server/ops/restore.ts "$@"; }

if [ $# -eq 0 ]; then
  tool
  exit
fi

made=$(docker compose ps -aq notes)
[ -z "$made" ] || docker compose stop notes
status=0
tool "$1" || status=$?
# 戻せなかった時も、元のまま動かす。前からあるコンテナは、書き出しなどの設定ごとそのまま使う
if [ -n "$made" ]; then docker compose start notes; else docker compose up -d; fi
exit $status
