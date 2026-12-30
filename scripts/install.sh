#!/usr/bin/env bash
set -euo pipefail

# T3 Composer Assist 一键安装脚本 (macOS / Linux)
# 用法:
#   curl -fsSL https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.sh | bash
#   或带参数:
#   curl -fsSL https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.sh | bash -s -- --auto-sync --force

REPO="${T3CA_REPO:-panda-z519/t3-composer-assist}"
BRANCH="${T3CA_BRANCH:-main}"
AUTO_SYNC=0
PASS_ARGS=()

for arg in "$@"; do
  if [ "$arg" = "--auto-sync" ]; then
    AUTO_SYNC=1
  else
    PASS_ARGS+=("$arg")
  fi
done

resolve_t3_home() {
  if [ -n "${T3CODE_HOME:-}" ]; then
    case "$T3CODE_HOME" in
      "~") printf "%s" "$HOME" ;;
      "~/"*) printf "%s/%s" "$HOME" "${T3CODE_HOME#~/}" ;;
      *) printf "%s" "$T3CODE_HOME" ;;
    esac
  else
    printf "%s/.t3" "$HOME"
  fi
}

find_node_runtime() {
  if command -v node >/dev/null 2>&1; then
    printf "%s" "$(command -v node)"
    return 0
  fi
  # 无系统 Node 时，借用 T3 Code 桌面端内置的 Electron 运行时 (ELECTRON_RUN_AS_NODE=1)
  local candidates=(
    "/Applications/T3 Code (Nightly).app/Contents/MacOS/T3 Code (Nightly)"
    "/Applications/T3 Code.app/Contents/MacOS/T3 Code"
    "$HOME/Applications/T3 Code (Nightly).app/Contents/MacOS/T3 Code (Nightly)"
    "$HOME/Applications/T3 Code.app/Contents/MacOS/T3 Code"
    "/opt/T3 Code (Nightly)/t3-code-nightly"
    "/opt/T3 Code/t3-code"
  )
  for bin in "${candidates[@]}"; do
    if [ -x "$bin" ]; then
      printf "%s" "$bin"
      return 0
    fi
  done
  return 1
}

NODE_BIN="$(find_node_runtime || true)"
if [ -z "$NODE_BIN" ]; then
  echo "[T3CA 错误] 未找到 Node.js，也未在默认路径找到 T3 Code 内置 Electron。请先安装 Node.js >= 18 或安装 T3 Code。" >&2
  exit 1
fi

T3_HOME="$(resolve_t3_home)"
PLUGIN_DIR="$T3_HOME/plugins/t3-composer-assist"
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/../bin/cli.mjs" ] && [ -f "$SCRIPT_DIR/../src/plugin.js" ]; then
  SRC_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
  echo "[T3CA] 使用本地仓库安装: $SRC_ROOT"
  ELECTRON_RUN_AS_NODE=1 "$NODE_BIN" "$SRC_ROOT/bin/cli.mjs" install ${PASS_ARGS[@]+"${PASS_ARGS[@]}"}
else
  if [ -z "$REPO" ]; then
    echo "[T3CA 错误] 远程安装请设置 T3CA_REPO=\"<GitHub用户>/t3-composer-assist\" 或从已发布的仓库 URL 执行。" >&2
    exit 1
  fi
  RAW_BASE="https://raw.githubusercontent.com/${REPO}/${BRANCH}"
  mkdir -p "$PLUGIN_DIR/bin" "$PLUGIN_DIR/src"
  echo "[T3CA] 正在从 ${RAW_BASE} 下载插件..."
  curl -fsSL "${RAW_BASE}/package.json" -o "$PLUGIN_DIR/package.json"
  curl -fsSL "${RAW_BASE}/bin/cli.mjs" -o "$PLUGIN_DIR/bin/cli.mjs"
  curl -fsSL "${RAW_BASE}/src/plugin.js" -o "$PLUGIN_DIR/src/plugin.js"
  chmod +x "$PLUGIN_DIR/bin/cli.mjs"
  ELECTRON_RUN_AS_NODE=1 "$NODE_BIN" "$PLUGIN_DIR/bin/cli.mjs" install ${PASS_ARGS[@]+"${PASS_ARGS[@]}"}
fi

if [ "$AUTO_SYNC" -eq 1 ]; then
  ELECTRON_RUN_AS_NODE=1 "$NODE_BIN" "$PLUGIN_DIR/bin/cli.mjs" autoupdate enable ${PASS_ARGS[@]+"${PASS_ARGS[@]}"}
fi

echo ""
echo "[T3CA] 安装完成！请重启 T3 Code（若已启用过自定义前端，直接按 Cmd+R / Ctrl+R 刷新窗口即可生效）。"
