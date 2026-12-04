#!/bin/sh
# サーバー機の起動直後に、Tailscale の IP ができるのを待ってから Mujica のサーバーを起動し直す。
#   起動直後は Tailscale の IP がまだ無いことがあり、Docker がその IP のポートを開けずに
#   「cannot assign requested address」で止まる。Docker の自動再起動（restart）では、この失敗はやり直されない。
# 使い方：crontab に「@reboot このファイルの絶対パス」を足す（server/README.md）。手で実行してもよい。
set -eu
cd "$(dirname "$0")/.."

# 接続の設定ファイル（配備先の直下の connection.env）
env_file=${MUJICA_ENV_FILE:-connection.env}

# 接続の設定から、公開先の IP だけを読む（ほかの値は読まない・表示しない）
address=$(sed -n 's/^MUJICA_TAILSCALE_IP=//p' "$env_file" | tr -d "\"'\r" | tail -n 1)
if [ -z "$address" ]; then
  echo "$(date '+%F %T') $env_file に MUJICA_TAILSCALE_IP がありません" >&2
  exit 1
fi

# Docker が使えて、その IP がこの機械に付くまで待つ（2 秒おき、最長 5 分）
tries=0
until docker info >/dev/null 2>&1 && ip -4 -o addr show | grep -qF " $address/"; do
  tries=$((tries + 1))
  if [ "$tries" -ge 150 ]; then
    echo "$(date '+%F %T') 5 分待っても、Docker か Tailscale の IP の準備ができませんでした" >&2
    exit 1
  fi
  sleep 2
done

# ポートを開き直すため、コンテナを作り直す（カタログのボリュームには触れない。イメージは作り直さない）
docker compose --env-file "$env_file" -p mujica -f server/compose.yaml up -d --force-recreate --no-build
echo "$(date '+%F %T') Mujica のサーバーを起動しました"
