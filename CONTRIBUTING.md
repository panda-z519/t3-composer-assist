# 贡献指南 (Contributing)

欢迎为 **T3 Composer Assist** 提交 Issue、PR 或适配新版 T3 Code 的桥接钩子！

## 开发环境要求

- Node.js `>= 18.0.0`（项目零第三方依赖，无需 `npm install`）
- 本机安装有 T3 Code 桌面端（Stable 或 Nightly 均可）

## 本地开发与验证

```bash
# 1. 语法检查
npm run check:syntax

# 2. 运行全部单元测试
npm test

# 3. 安装 / 同步到本机 T3 Code 验证
node bin/cli.mjs install

# 4. 诊断本机环境与钩子状态
node bin/cli.mjs doctor
```

## 当新版 T3 Code 导致桥接钩子失配时

[bin/cli.mjs](./bin/cli.mjs) 通过特征指纹扫描在 `frontend/assets/*.js` 中注入三处只读/RPC 桥接：

1. `patchAttachmentImage`：挂出带鉴权的 `postProcess` 调用器与 Effect Promise 执行器；
2. `patchComposerSpeechButton`：捕获当前会话环境的 `environmentId` 与 `prepared` 连接对象；
3. `patchOwnerWindow`：挂出 `providersByEnvironmentAtom`、`settingsValueAtom`、`updateSettings`、`preparedConnectionValueAtom` 与 `describeModelOptions`。

如果 T3 Code 升级后提示某处钩子失配：
1. 运行 `node bin/cli.mjs doctor` 记录当前 T3 版本号与报错信息；
2. 检查对应打包 chunk 的最新特征结构并更新 [bin/cli.mjs](./bin/cli.mjs) 中的指纹正则；
3. 执行 `npm run check:syntax && npm test && node bin/cli.mjs install` 验证通过后提交 PR。

## 提交规范

- 保持零第三方依赖与跨平台兼容（macOS / Windows / Linux）；
- 严禁在代码、测试或文档中写入任何个人路径、真实密钥或私有账号信息；
- 改动代码前先同步更新或补充对应的单元测试（`test/*.test.mjs`）。
