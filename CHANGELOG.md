# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-30

### Added
- 零依赖 T3 Code 桌面端输入框插件：支持提示词保真增强（`⌥E` / `Alt+E`）、ProseMirror 富文本芯片无损保留（`@file` / `$skill` / 引用 / 密钥）与「↩ 原文」一键撤销（发送/清空自动隐藏）。
- 输入预测续写与空输入框下一句意图预测，支持 `window` 顶层捕获优先截获采纳快捷键（可选 `Tab` / `⌥Tab` / `→ 行尾`），彻底解决与 T3 自带 `Tab` 功能冲突。
- 零阻尼连续跟手拖拽模型强度滑块（松手轻柔磁吸对齐刻度，按所选模型动态适配推理档位与深度思考开关）。
- 原生融合底栏工具组（微调器设置按钮 + 描边状态圆点）与位于输入框上方的防遮挡结构化报错卡片（带 `HTTP` 状态码徽章、一键切换可用模型、展开全文与复制）。
- 跨平台 CLI（`bin/cli.mjs`）与一键安装脚本（`scripts/install.sh` / `scripts/install.ps1`）：支持 macOS / Windows / Linux、`T3CODE_HOME`、特征指纹回退扫描、`staging` 原子替换、`customFrontend` 保护与卸载还原、无 Node 自动借用 T3 内置 Electron、`doctor` 诊断与 macOS `autoupdate` 自动同步。
