import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_PATH = path.resolve(__dirname, "..", "src", "plugin.js");

function loadPluginInternals(platform = "MacIntel") {
  const code = fs.readFileSync(PLUGIN_PATH, "utf8");
  const listeners = new Map();
  const sandbox = {
    console,
    navigator: { platform, userAgent: platform },
    location: { href: "http://localhost/" },
    localStorage: {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      },
    },
    document: {
      readyState: "loading",
      documentElement: {},
      head: { appendChild() {} },
      body: { appendChild() {} },
      getElementById() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      addEventListener(evt, fn) {
        listeners.set(evt, fn);
      },
    },
    window: null,
    globalThis: null,
    __T3CA_EXPORT_INTERNALS__: true,
    setTimeout,
    clearTimeout,
    performance: { now: () => 0 },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "src/plugin.js" });
  return sandbox.__T3CA_INTERNALS__;
}

test("redactSensitiveText masks API keys, Bearer tokens, and secret assignments", () => {
  const { redactSensitiveText } = loadPluginInternals();
  const input =
    "token=supersecretvalue12345 Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 sk-1234567890abcdefghijklmno";
  const out = redactSensitiveText(input);
  assert.ok(!out.includes("supersecretvalue12345"));
  assert.ok(!out.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"));
  assert.ok(!out.includes("sk-1234567890abcdefghijklmno"));
  assert.ok(out.includes("[REDACTED]"));
});

test("parseEnhancedPrompt strips reasoning tags, preambles, outer fences, and rejects refusals", () => {
  const { parseEnhancedPrompt } = loadPluginInternals();
  const raw = `<think>internal reasoning</think>\n优化后的提示词：\n\`\`\`markdown\n请排查 {{ref1}} 中接口超时根因。\n\`\`\``;
  assert.equal(parseEnhancedPrompt(raw, "帮我看看 {{ref1}} 为什么超时"), "请排查 {{ref1}} 中接口超时根因。");

  assert.equal(parseEnhancedPrompt("抱歉，我无法完成该请求。", "写个脚本"), "");
  assert.equal(parseEnhancedPrompt("I cannot assist with that.", "help"), "");
  // Keep code fence when user draft itself is fenced
  assert.equal(parseEnhancedPrompt("```js\nconst a = 1;\n```", "```js\nvar a = 1;\n```"), "```js\nconst a = 1;\n```");
});

test("parsePredictedIntent cleans bullets, prefixes, quotes, refusals, and clamps length", () => {
  const { parsePredictedIntent } = loadPluginInternals();
  assert.equal(parsePredictedIntent("<thought>hmm</thought>\n下一步建议：\n- 「帮我补充单测」"), "帮我补充单测");
  assert.equal(parsePredictedIntent("Suggested follow-up: \"Run the full test suite\""), "Run the full test suite");
  assert.equal(parsePredictedIntent("Sorry, I cannot predict that."), "");
  assert.equal(parsePredictedIntent("..."), "");

  const longText = "请帮我把接口超时重试逻辑补充完整的单元测试，同时核对错误码映射是否与前端约定一致，并在文档中补充具体的排查命令和注意事项，避免后续上线踩坑。";
  const clamped = parsePredictedIntent(longText);
  assert.ok(clamped.length > 0 && clamped.length <= 90);
});

test("buildEffortSliderSteps generates ordered discrete steps for select and boolean descriptors", () => {
  const { buildEffortSliderSteps } = loadPluginInternals();
  const selectSteps = buildEffortSliderSteps({
    type: "select",
    optionId: "effort",
    label: "推理强度",
    choices: [
      { value: "low", label: "Low", shortLabel: "Low" },
      { value: "medium", label: "Medium", shortLabel: "Med" },
      { value: "high", label: "High", shortLabel: "High" },
    ],
  });
  assert.deepEqual(
    Array.from(selectSteps, (s) => s.mode),
    ["default", "prefer_low", "specific", "specific", "specific"],
  );

  const boolSteps = buildEffortSliderSteps({
    type: "boolean",
    optionId: "thinking",
    label: "深度思考",
    choices: [
      { value: "false", label: "关闭思考（更快）", shortLabel: "关思考" },
      { value: "true", label: "开启思考", shortLabel: "开思考" },
    ],
  });
  assert.deepEqual(
    Array.from(boolSteps, (s) => s.shortLabel),
    ["默认", "关思考", "开思考"],
  );
});

test("extractHttpCode and platform-specific shortcut labels work across macOS and Windows", () => {
  const mac = loadPluginInternals("MacIntel");
  const win = loadPluginInternals("Win32");
  assert.equal(mac.extractHttpCode("API Error: 400 bad request"), "HTTP 400");
  assert.equal(mac.extractHttpCode("server returned HTTP 502"), "HTTP 502");
  assert.equal(mac.extractHttpCode("network offline"), "");
  assert.equal(mac.getAcceptKeyLabel("alt_tab"), "⌥Tab");
  assert.equal(win.getAcceptKeyLabel("alt_tab"), "Alt+Tab");
});
