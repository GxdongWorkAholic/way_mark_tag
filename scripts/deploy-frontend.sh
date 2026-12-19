#!/usr/bin/env bash
# 部署前端静态文件：清空 <www>/lastest，并把最新的 zip 解压进去。
#
# 用法：
#   bash deploy-frontend.sh [www目录] [zip文件]
#
# 不传参数时：
#   www目录 默认 /gxdong-file/web/way_mark_tag/www
#   zip文件 默认取该目录下修改时间最新的 *.zip
#
# 示例：
#   bash deploy-frontend.sh
#   bash deploy-frontend.sh /gxdong-file/web/way_mark_tag/www
#   bash deploy-frontend.sh /gxdong-file/web/way_mark_tag/www frontend_26121901.zip

set -euo pipefail

WWW_DIR="${1:-/gxdong-file/web/way_mark_tag/www}"
ZIP_FILE="${2:-}"
TARGET_DIR="$WWW_DIR/lastest"

die() {
  echo "错误: $*" >&2
  exit 1
}

[ -d "$WWW_DIR" ] || die "目录不存在: $WWW_DIR"
command -v unzip >/dev/null 2>&1 || die "未找到 unzip 命令，请先安装 unzip"

cd "$WWW_DIR"

if [ -z "$ZIP_FILE" ]; then
  ZIP_FILE="$(ls -t -- *.zip 2>/dev/null | head -n 1 || true)"
  [ -n "$ZIP_FILE" ] || die "$WWW_DIR 下没有找到 *.zip 文件"
fi

[ -f "$ZIP_FILE" ] || die "zip 文件不存在: $ZIP_FILE"
echo "使用压缩包: $ZIP_FILE"

# 先解压到临时目录，确认 zip 内容完整后再替换 lastest，避免解压失败把线上文件清空
STAGE="$(mktemp -d "$WWW_DIR/.deploy-tmp.XXXXXX")"
cleanup() {
  rm -rf "$STAGE"
}
trap cleanup EXIT

echo "解压到临时目录 ..."
unzip -q -o "$ZIP_FILE" -d "$STAGE"
rm -rf "$STAGE/__MACOSX"

# 支持两种 zip 结构：
#   1) 根目录直接是 index.html + assets/ ...
#   2) 外面包了一层目录（例如 frontend/index.html ...）
SRC="$STAGE"
if [ ! -f "$SRC/index.html" ]; then
  shopt -s nullglob
  dirs=("$SRC"/*/)
  shopt -u nullglob
  if [ "${#dirs[@]}" -eq 1 ] && [ -f "${dirs[0]}index.html" ]; then
    SRC="${dirs[0]%/}"
    echo "检测到外层目录，已自动去除: $(basename "$SRC")"
  fi
fi

[ -f "$SRC/index.html" ] || die "压缩包里没有找到 index.html，lastest 未做任何修改"

mkdir -p "$TARGET_DIR"

echo "清空 $TARGET_DIR ..."
find "$TARGET_DIR" -mindepth 1 -delete

echo "写入新文件 ..."
cp -a "$SRC"/. "$TARGET_DIR"/
# 确保 Caddy / Nginx 运行用户可读
chmod -R a+rX "$TARGET_DIR"

echo "完成，$TARGET_DIR 内容:"
ls -la "$TARGET_DIR"
echo
echo "已部署: $(basename "$ZIP_FILE") -> $TARGET_DIR"
