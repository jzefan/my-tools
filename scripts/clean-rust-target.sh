#!/usr/bin/env bash
# 清理 src-tauri/target 下的 Rust 构建产物。
#
#   bash scripts/clean-rust-target.sh          # 只清 dev（推荐，省最多、代价最小）
#   bash scripts/clean-rust-target.sh --all    # 全清，含 release 与各 target triple
#   bash scripts/clean-rust-target.sh -n       # 只看当前占用，不删
#
# 有正在运行的 cargo/rustc 时直接跳过，避免清掉正在使用的产物。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$ROOT/src-tauri/target"

MODE="dev"
DRY=0

for arg in "$@"; do
  case "$arg" in
    --all) MODE="all" ;;
    --dry-run|-n) DRY=1 ;;
    -h|--help) sed -n '2,8p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -d "$TARGET" ]; then
  echo "没有 target 目录，无需清理: $TARGET"
  exit 0
fi

human() {
  local kb="$1"
  awk -v k="$kb" 'BEGIN { if (k >= 1048576) printf "%.1f GB", k/1048576; else printf "%.0f MB", k/1024 }'
}

BEFORE=$(du -sk "$TARGET" | cut -f1)
echo "当前 target 占用: $(human "$BEFORE")"

if [ "$DRY" -eq 1 ]; then
  echo "[dry-run] 未删除任何文件"
  exit 0
fi

BUSY=$(ps -Ao comm= | grep -cE '^(cargo|rustc)$' || true)
if [ "$BUSY" -gt 0 ]; then
  echo "检测到 $BUSY 个 cargo/rustc 进程正在运行，跳过清理（构建结束或空闲后再执行）"
  exit 1
fi

cd "$ROOT/src-tauri"
if [ "$MODE" = "all" ]; then
  echo "执行 cargo clean（全部 profile 与 target）"
  cargo clean
else
  echo "执行 cargo clean --profile dev"
  cargo clean --profile dev
fi

AFTER=$(du -sk "$TARGET" 2>/dev/null | cut -f1)
if [ -z "$AFTER" ]; then
  AFTER=0
fi
echo "清理后 target 占用: $(human "$AFTER")"
awk -v b="$BEFORE" -v a="$AFTER" 'BEGIN { printf "已释放: %.1f GB\n", (b-a)/1048576 }'
