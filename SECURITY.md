# Security Policy / 安全策略

## 安全边界与透明承诺

由于本插件涉及读取本地 T3 Code 前端资源与更新 `desktop-settings.json`，特此明确安全设计原则，欢迎随时审查 [bin/cli.mjs](./bin/cli.mjs) 与 [src/plugin.js](./src/plugin.js) 全部源码：

1. **绝不修改官方二进制与应用包**：安装过程仅以只读方式从官方 `app.asar` 解出前端静态文件到 `~/.t3/plugins/t3-composer-assist/frontend/`，不触碰 `/Applications/T3 Code*.app` 或 Windows/Linux 安装目录，苹果/系统官方代码签名 100% 保持完好。
2. **零外部网络请求**：前端插件 [src/plugin.js](./src/plugin.js) 不向任何第三方服务器发起请求，所有增强与预测均直接走 T3 Code 自身的本机已鉴权接口（`/api/voice/post-process`）。
3. **上下文脱敏**：提取最近 1–2 轮对话作为上下文时，会在客户端先剥离代码块与工具输出日志，并对常见凭据格式（如 `sk-*`、`ghp_*`、`Bearer *`、`api_key=*`）执行脱敏替换（`[REDACTED]`）。
4. **原子更新与无损回滚**：先写入 `frontend.staging/` 并执行全部语法校验后再原子切换；首次安装自动备份 `desktop-settings.json`，若检测到已有其他 `customFrontend` 默认拒绝覆盖（需显式 `--force` 并在卸载时原样还原）。
5. **一键彻底还原**：随时运行 `t3ca uninstall`，或在 T3 Code 桌面端菜单点击 **Restore Bundled Frontend** 即可 100% 恢复官方内置前端。

## 报告安全漏洞

如发现潜在安全风险（例如凭据泄露、配置注入漏洞或路径穿越问题），**请勿在公开 Issue 中直接贴出敏感复现细节**，请通过 GitHub Security Advisory（`Security → Advisories → Report a vulnerability`）私密提交，我们将在 72 小时内响应处理。
