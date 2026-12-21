#!/usr/bin/env bash
# WayMarkTag 同步后端 jar 启停脚本。
#
# 用法：
#   bash scripts/backend-ctl.sh status
#   bash scripts/backend-ctl.sh stop
#   bash scripts/backend-ctl.sh start
#   bash scripts/backend-ctl.sh restart
#
# 可用环境变量覆盖默认值：
#   SERVER_DIR  jar 所在目录（默认 /gxdong-file/web/way_mark_tag/server）
#   JAR_NAME    默认 waymarktag-sync-server-1.0.0.jar
#   PROFILE     默认 prod
#
# 也可以直接传 jar 完整路径作为第二个参数，例如：
#   bash scripts/backend-ctl.sh stop /path/to/waymarktag-sync-server-1.0.0.jar

set -u

SERVER_DIR="${SERVER_DIR:-/gxdong-file/web/way_mark_tag/server}"
JAR_NAME="${JAR_NAME:-waymarktag-sync-server-1.0.0.jar}"
PROFILE="${PROFILE:-prod}"

if [ $# -ge 2 ] && [ -n "$2" ]; then
  JAR="$2"
  SERVER_DIR="$(cd "$(dirname "$JAR")" && pwd)"
  JAR_NAME="$(basename "$JAR")"
else
  JAR="$SERVER_DIR/$JAR_NAME"
fi

PID_FILE="$SERVER_DIR/waymarktag-sync.pid"

find_pids() {
  if command -v pgrep >/dev/null 2>&1; then
    pgrep -f "java .*${JAR_NAME}" 2>/dev/null || true
  else
    ps -ef | awk -v jar="$JAR_NAME" '/java/ && index($0, jar) && !/awk/ { print $2 }'
  fi
}

status_server() {
  local pids
  pids="$(find_pids)"
  if [ -n "$pids" ]; then
    echo "后端运行中 PID: $(echo "$pids" | tr '\n' ' ')"
    return 0
  fi
  echo "后端未运行"
  return 3
}

stop_server() {
  local pids
  pids="$(find_pids)"
  if [ -z "$pids" ]; then
    echo "后端未运行"
    rm -f "$PID_FILE"
    return 0
  fi

  echo "停止后端 PID: $(echo "$pids" | tr '\n' ' ')"
  kill $pids 2>/dev/null || true

  local i
  for i in $(seq 1 15); do
    sleep 1
    if [ -z "$(find_pids)" ]; then
      break
    fi
  done

  pids="$(find_pids)"
  if [ -n "$pids" ]; then
    echo "15 秒内未退出，强制结束 PID: $(echo "$pids" | tr '\n' ' ')"
    kill -9 $pids 2>/dev/null || true
    sleep 1
  fi

  rm -f "$PID_FILE"
  if [ -n "$(find_pids)" ]; then
    echo "停止失败，仍在运行 PID: $(find_pids | tr '\n' ' ')" >&2
    return 1
  fi
  echo "后端已停止"
  return 0
}

start_server() {
  local pids
  pids="$(find_pids)"
  if [ -n "$pids" ]; then
    echo "后端已在运行 PID: $(echo "$pids" | tr '\n' ' ')"
    return 0
  fi
  if [ ! -f "$JAR" ]; then
    echo "找不到 jar: $JAR" >&2
    return 1
  fi

  cd "$SERVER_DIR" || return 1
  nohup java -jar "$JAR" --spring.profiles.active="$PROFILE" > /dev/null 2>&1 &
  echo $! > "$PID_FILE"
  sleep 2

  pids="$(find_pids)"
  if [ -n "$pids" ]; then
    echo "后端已启动 PID: $(echo "$pids" | tr '\n' ' ')"
    echo "日志: $SERVER_DIR/logs/waymarktag-sync.log"
    return 0
  fi
  echo "启动失败，请查看日志: $SERVER_DIR/logs/waymarktag-sync.log" >&2
  return 1
}

ACTION="${1:-status}"
case "$ACTION" in
  status)  status_server ;;
  stop)    stop_server ;;
  start)   start_server ;;
  restart) stop_server && start_server ;;
  *)
    echo "用法: bash scripts/backend-ctl.sh {status|stop|start|restart} [jar路径]" >&2
    exit 2
    ;;
esac
