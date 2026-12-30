# T3 Composer Assist

> [English README](./README_EN.md) | 简体中文

为 **T3 Code 桌面端** 打造的零依赖输入框增强插件——**不修改官方 `app.asar`、不破坏苹果/系统代码签名、无需另填 API Key**，直接复用你在 T3 Code 中已接入的模型，在输入框底栏右侧融入原生风格的快捷操作组。

> **免责声明**：本项目为独立的开源社区插件，与 T3 Code 官方团队无隶属关系。所有增强与预测请求均经由你本机 T3 Code 已鉴权接口执行，插件本身不发起任何外部网络请求。详见 [SECURITY.md](./SECURITY.md)。

## 核心能力

- **✨ 提示词增强（`⌥E` / `Alt+E`）**
  - 严格保真原始意图、标识符、文件路径与报错原文，绝不编造未提及框架或把提问擅自改写为改代码指令；
  - 无损保留 ProseMirror 富文本芯片（`@文件`、`$技能`、引用块、保护密钥）；
  - 自动结合最近 1–2 轮精简对话与工作区上下文（自动脱敏常见密钥），支持原地替换与 **「↩ 原文」一键撤销**（发消息或清空输入框自动隐藏）。
- **⚡ 输入预测与下一句意图建议**
  - 敲字续写 + 空输入框点击直接猜你下一条最可能发的追问（点 `↻` 自动换一条）；
  - `window` 顶层捕获优先截获采纳快捷键，彻底解决 `Tab` 被 T3 自带功能抢占的问题；支持切换 `Tab（优先）` / `⌥Tab`（Windows: `Alt+Tab`）/ `→ 行尾`。
- **🎛️ 零阻尼模型强度拖动滑块**
  - 直接读取 T3 官方模型能力表，按所选模型动态适配推理强度档位（如 `默认 · ⚡优先低 · Low · Med · High · XHigh` 或深度思考开关）；
  - 拖动时像素级零阻尼跟手，松手轻柔磁吸对齐刻度，支持一键点选刻度与键盘方向键微调。
- **🧩 原生融合 UI 与防遮挡报错卡片**
  - 极简原生风工具栏按钮组与微调器设置按钮（带状态圆点），完美适配深浅主题；
  - 报错卡片固定展示在输入框上方安全区，绝不遮挡发送与设置按钮，内置 `HTTP` 状态码徽章与「切换可用模型」「展开全文」「复制报错」快捷操作。
- **🛡️ 安全无侵入架构**
  - 利用 T3 桌面端原生内置的 `customFrontend.directory` 机制，仅以只读方式将官方 `app.asar` 中的前端解包到 `~/.t3/plugins/t3-composer-assist/frontend` 并注入 3 处只读/RPC 桥接；
  - 先写入 `staging` 并通过语法校验后再原子替换，保护已有 `customFrontend` 配置，随时一键卸载恢复官方内置前端。

## 快速安装

### 方式一：通过 `npx` 一行安装（推荐，macOS / Windows / Linux 通用）

```bash
npx -y github:panda-z519/t3-composer-assist install
```

### 方式二：无 Node.js 环境一键脚本（自动借用 T3 内置 Electron）

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.sh | bash
```

**Windows (PowerShell)：**

```powershell
irm https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.ps1 | iex
```

### 方式三：克隆到本地安装

```bash
git clone https://github.com/panda-z519/t3-composer-assist.git
cd t3-composer-assist
node bin/cli.mjs install
```

安装完成后，**重启 T3 Code**（如果此前已启用过自定义前端，直接按 `⌘R` / `Ctrl+R` 刷新窗口）即可看到输入框右下角的新增按钮。

## 常用维护命令

安装完成后，脚本已自动落盘到 `~/.t3/plugins/t3-composer-assist/`（支持 `T3CODE_HOME` 自定义根目录）：

```bash
# 查看当前安装与 T3 版本同步状态
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs status

# T3 Code 自动更新后，一键同步最新官方前端并重新挂载插件
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs sync

# 环境自检（含检测 Antigravity 后台文本生成阻塞项）
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs doctor

# （可选，仅 macOS）开启 LaunchAgent 监听 app.asar，T3 升级后自动静默同步
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs autoupdate enable

# 彻底卸载并恢复 T3 官方内置前端（也可直接在菜单点击 Restore Bundled Frontend）
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs uninstall
```

### 常用参数

- `--app "<路径>"`：手动指定 T3 Code 应用包或 `app.asar` 路径（适合同时安装了 Nightly 与正式版，或装在非默认目录）。
- `--force`：若 `desktop-settings.json` 中原本已配置了其他 `customFrontend`，加此参数才会覆盖（原配置会安全备份，卸载时自动还原）。
- `--version` / `-v`：查看当前插件版本。

## 常见问题

### 1. 为什么模型列表里提示「Antigravity 未开放后台文本生成」？

T3 Code 官方在后端安全策略中规定：如果 Antigravity 的 profile 目录（`~/.t3/userdata/providers/antigravity/<hash>/config/`）下存在非空的 `mcp_config.json` 或 `hooks.json`，T3 会将该实例标记为 `supportsTextGeneration: false` 并拒绝执行后台文本生成接口。

解决方法：
1. 运行 `node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs doctor` 定位具体阻塞文件；
2. 若 MCP 已由 T3 全局设置托管，可将 Antigravity profile 内的冗余 `mcp_config.json` 软链替换为普通空文件 `{"mcpServers":{}}`（**注意不要直接删除**，否则 T3 启动时会自动重建软链；此操作不动 `~/.gemini/config/mcp_config.json`），重启 T3 后即可解锁；或在 T3 `Settings → Providers` 中新增一个不挂全局 MCP 的独立 Antigravity 实例；
3. 或直接在插件设置中选择其他已接入的可用驱动（如 Codex / Claude / OpenRouter 等）。

### 2. T3 Code 升级后插件失效或提示钩子失配怎么办？

执行一次 `sync` 命令重新从新版 `app.asar` 解包并原子同步即可；macOS 用户建议运行一次 `autoupdate enable`，之后 T3 Nightly 自动更新时会后台静默完成同步。若新版 T3 重构了打包结构导致钩子失配，安装器会自动回滚保护原前端不白屏，欢迎附带 `doctor` 输出提交 Issue。

## 参与贡献与变更记录

- 贡献指南：[CONTRIBUTING.md](./CONTRIBUTING.md)
- 安全策略：[SECURITY.md](./SECURITY.md)
- 变更日志：[CHANGELOG.md](./CHANGELOG.md)

## 许可证

[MIT](./LICENSE)
