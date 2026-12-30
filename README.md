<div align="center">

# ✨ T3 Composer Assist

**为 T3 Code 桌面端打造的零依赖输入框增强插件**

不改官方 `app.asar` · 不破苹果/系统签名 · 无需另填 API Key · 直接复用已接入模型

<p>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-7c3aed?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Node-%3E%3D18-0284c7?style=flat-square" alt="Node >= 18" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-059669?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/Dependencies-0-f59e0b?style=flat-square" alt="Zero Dependencies" />
  <a href="https://github.com/panda-z519/t3-composer-assist/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/panda-z519/t3-composer-assist/ci.yml?style=flat-square&label=CI" alt="CI Status" /></a>
</p>

<p>
  <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
</p>

<p>
  <a href="#核心能力">核心能力</a> ·
  <a href="#快速安装">快速安装</a> ·
  <a href="#常用维护命令">维护命令</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="./SECURITY.md">安全边界</a>
</p>

</div>

---

> **免责声明**：本项目为独立的开源社区插件，与 T3 Code 官方团队无隶属关系。所有增强与预测请求均经由本机 T3 Code 已鉴权接口执行，插件本身不发起任何外部网络请求。详见 [SECURITY.md](./SECURITY.md)。

<br />

## 核心能力

| 能力模块 | 核心亮点 |
| :---: | :--- |
| **✨ 提示词增强**<br />`⌥E` / `Alt+E` | 严格保真原始意图、标识符、文件路径与报错原文，绝不编造未提及框架或把提问误改为改代码；无损保留 ProseMirror 芯片（`@文件` / `$技能` / 引用 / 保护密钥）；自动结合最近 1–2 轮脱敏上下文，支持 **「↩ 原文」一键撤销**（发送或清空输入框自动隐藏）。 |
| **⚡ 输入预测续写**<br />`Tab` / `⌥Tab` / `→` | 支持**回复完成后自动预测下一句**与敲字续写，直接以与 T3 原生占位一致的**输入框内联灰色幽灵提示 + `⇥ Tab` 键帽**呈现（零额外弹窗、自动避让原生建议、切会话缓存秒恢复）；`window` 顶层捕获优先截获采纳快捷键，彻底解决 `Tab` 抢占问题。 |
| **🎛️ 模型强度滑块**<br />零阻尼跟手拖拽 | 动态读取 T3 官方模型能力表，按当前模型自动切换真实推理档位（如 `默认 · ⚡低 · Low · Med · High · XHigh` 或深度思考开关）；拖动时像素级零阻尼跟手，松手轻柔磁吸对齐刻度，支持点刻度与方向键微调。 |
| **🧩 原生融合 UI**<br />防遮挡结构化报错 | 极简原生风底栏按钮组与微调器设置图标（带状态圆点），完美适配深浅双主题；报错卡片固定展示在输入框上方安全区绝不遮挡按钮，内置 `HTTP` 状态码徽章与「切换可用模型」「展开全文」「复制报错」。 |
| **🛡️ 安全无侵入**<br />原子替换 · 一键还原 | 基于 T3 官方 `customFrontend.directory` 机制，只读解包 `app.asar` 到独立目录并先过 `staging` 语法校验再原子切换；保护已有 `customFrontend` 配置，卸载时精准还原。 |

<br />

## 快速安装

### 方式一：`npx` 一行安装（推荐，macOS / Windows / Linux 通用）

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

<br />

## 常用维护命令

安装完成后，脚本会自动落盘到 `~/.t3/plugins/t3-composer-assist/`（支持 `T3CODE_HOME` 自定义根目录）：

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

| 常用参数 | 说明 |
| :---: | :--- |
| `--app "<路径>"` | 手动指定 T3 Code 应用包或 `app.asar` 路径（适合多版本共存或非默认安装目录） |
| `--force` | 若 `desktop-settings.json` 原有其他 `customFrontend`，加此参数才覆盖（卸载自动还原原值） |
| `--version` / `-v` | 查看当前插件版本号 |

<br />

## 常见问题

### 1. 为什么模型列表里提示「Antigravity 未开放后台文本生成」？

T3 Code 官方在后端安全策略中规定：如果 Antigravity 的 profile 目录（`~/.t3/userdata/providers/antigravity/<hash>/config/`）下存在非空的 `mcp_config.json` 或 `hooks.json`，T3 会将该实例标记为 `supportsTextGeneration: false` 并拒绝执行后台文本生成接口。

**解决方法：**
1. 运行 `node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs doctor` 定位具体阻塞文件；
2. 若 MCP 已由 T3 全局设置托管，可将 Antigravity profile 内的冗余 `mcp_config.json` 软链替换为普通空文件 `{"mcpServers":{}}`（**注意不要直接删除**，否则 T3 启动时会自动重建软链；此操作不动 `~/.gemini/config/mcp_config.json`），重启 T3 后即可解锁；或在 T3 `Settings → Providers` 中新增一个不挂全局 MCP 的独立 Antigravity 实例；
3. 或直接在插件设置中选择其他已接入的可用驱动（如 Codex / Claude / OpenRouter 等）。

### 2. T3 Code 升级后插件失效或提示钩子失配怎么办？

执行一次 `sync` 命令即可从新版 `app.asar` 重新解包并原子同步；macOS 用户建议运行一次 `autoupdate enable`，之后 T3 Nightly 自动更新时会后台静默同步。若新版 T3 重构了打包结构导致钩子失配，安装器会自动回滚保护原前端不白屏，欢迎附带 `doctor` 输出提交 Issue。

---

<div align="center">

<p>
  <a href="./CONTRIBUTING.md">参与贡献</a> ·
  <a href="./SECURITY.md">安全策略</a> ·
  <a href="./CHANGELOG.md">变更日志</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

<sub>Copyright © 2026 panda-z519 · Built for T3 Code Desktop</sub>

</div>
