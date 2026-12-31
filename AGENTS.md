# AGENTS.md

本文件面向参与 **T3 Composer Assist** 开发、测试与多机协作（如主控机 + 远端协作机）的开发者与 AI Agent。

## 1. 项目边界与核心结构

- **零第三方依赖**：仅依赖 Node.js `>= 18` 标准库，严禁引入 `npm` 运行时或开发期第三方包。
- **核心文件**：
  - `bin/cli.mjs`：跨平台安装器、`app.asar` 只读解包器、四处前端只读/RPC 桥接指纹补丁、`doctor` 诊断与 macOS `autoupdate`。
  - `src/plugin.js`：注入 T3 Code 桌面端前端的插件主体（提示词增强、内联预测续写、模型强度滑块与设置面板）。
  - `test/cli.test.mjs`、`test/plugin.test.mjs`：基于 `node:test` 的单元测试。
  - `scripts/install.sh`、`scripts/install.ps1`：无 Node.js 环境的一键安装引导脚本。

## 2. 多机协同开发流（Git + Worktree）

1. **以远端 `origin` 为唯一真源**：
   - 多台开发机统一通过 GitHub `origin` 同步代码，项目配置建议开启 `autoPull: true` 与 `defaultThreadEnvMode: "worktree"`。
   - **禁止直接在 `main` 上长期堆积未提交改动**；开发新特性或修 Bug 时，统一从最新 `origin/main` 切出独立 `worktree` 与语义分支（`feat/`、`fix/`、`chore/`、`docs/`）。
2. **双机典型分工**：
   - **协作机 / 远端节点**：适合并行实现子模块、补充 `test/*.test.mjs` 单测、跨模型 Code Review、以及不同 T3 Code 版本的 `doctor` 钩子兼容性回归。
   - **主控桌面机**：适合承接前端交互实机验收（`node bin/cli.mjs install` 后刷新 T3 窗口观察 UI 与快捷键行为）。
3. **交接与复核**：
   - 向另一台机器派发代码评审或接力任务前，优先推送分支或提供完整的 `git diff`，确保双方基于同一提交基线工作。

## 3. T3 插件专属防踩坑规范

1. **本机运行态完全隔离**：
   - `~/.t3/plugins/t3-composer-assist/`（或自定义 `T3CODE_HOME` 下的 `plugins/`）与 `userdata/desktop-settings.json`、`com.t3ca.autosync` LaunchAgent 均强绑定本机已安装的 `app.asar` 版本，**绝不跨机拷贝运行态产物**。
   - 仅做纯代码改动、单测或 Review 的协作机**无需**执行 `node bin/cli.mjs install`。
2. **沙箱先行，防止把正在用的 T3 桌面端改崩**：
   - 修改 `bin/cli.mjs` 的解包/补丁逻辑后，先用隔离环境变量做真解包预演，通过后再装到主力桌面端：
     ```bash
     T3CODE_HOME="$(mktemp -d)" node bin/cli.mjs install
     ```
3. **多环境会话兼容性**：
   - 修改 `src/plugin.js` 中涉及 `prepared` 连接、`environmentId`、`providersByEnvironment`、模型选项或会话键（thread key）的逻辑时，需同时验证**本机环境会话**与**远端关联环境会话**，避免跨机线程出现状态串号或桥接失效。

## 4. 提交前必检与安全红线

- **必跑命令**：
  ```bash
  npm run check:syntax && npm test
  ```
- **同步补测**：改动 `bin/cli.mjs` 的补丁指纹或 `src/plugin.js` 的状态机/解析逻辑时，必须同步补充或更新 `test/*.test.mjs`。
- **公开仓安全红线**：严禁在代码、测试、注释或文档中写入任何个人绝对路径（如 `/Users/<name>`）、私密环境 ID、机器内网地址、API Key 或私有账号信息。
