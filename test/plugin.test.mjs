import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_PATH = path.resolve(__dirname, "..", "src", "plugin.js");

function loadPluginInternals(platform = "MacIntel", { bridge = null, href = "http://localhost/" } = {}) {
  const code = fs.readFileSync(PLUGIN_PATH, "utf8");
  const listeners = new Map();
  let lastExecCommand = null;
  const sandbox = {
    console,
    navigator: { platform, userAgent: platform },
    location: { href },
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
      createRange() {
        return {
          selectNodeContents() {},
          collapse() {},
        };
      },
      execCommand(cmd, _ui, val) {
        lastExecCommand = { cmd, val };
        return true;
      },
    },
    window: null,
    globalThis: null,
    __T3CA_EXPORT_INTERNALS__: true,
    __T3CA_BRIDGE__: bridge,
    AbortController,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    performance: { now: () => 0 },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.getSelection = () => ({
    removeAllRanges() {},
    addRange() {},
  });
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "src/plugin.js" });
  return {
    ...sandbox.__T3CA_INTERNALS__,
    sandbox,
    getLastExecCommand: () => lastExecCommand,
  };
}

// ---------- Strict ProseMirror-invariant Mock Helpers ----------

function computeNodeSize(node) {
  if (node.isText) return (node.text || "").length;
  if (node.isAtom) return 1;
  let sum = 0;
  for (const c of node.children || []) sum += computeNodeSize(c);
  return sum + 2;
}

function makeMockAtom(name, attrs = {}, { inline = true } = {}) {
  return {
    type: { name },
    attrs,
    isText: false,
    isAtom: true,
    isInline: inline,
    isBlock: !inline,
    isTextblock: false,
    nodeSize: 1,
    textContent: "",
  };
}

function makeMockText(text) {
  if (typeof text !== "string" || text.length === 0) {
    throw new RangeError("Empty text nodes are not allowed");
  }
  return {
    type: { name: "text" },
    text,
    isText: true,
    isAtom: false,
    isInline: true,
    isBlock: false,
    isTextblock: false,
    nodeSize: text.length,
    textContent: text,
  };
}

function makeMockParagraph(children = []) {
  for (const c of children) {
    if (!c.isInline) {
      throw new RangeError(`Block node "${c.type?.name}" is not allowed inside paragraph`);
    }
  }
  const node = {
    type: { name: "paragraph" },
    attrs: {},
    isTextblock: true,
    isAtom: false,
    isInline: false,
    isBlock: true,
    children,
    forEach(fn) {
      this.children.forEach(fn);
    },
    get textContent() {
      return this.children.map((c) => (c.isText ? c.text : "")).join("");
    },
    get nodeSize() {
      return computeNodeSize(this);
    },
  };
  return node;
}

function makeMockCodeBlock(text, language = "") {
  const children = text ? [makeMockText(text)] : [];
  return {
    type: { name: "codeBlock" },
    attrs: { language },
    isTextblock: true,
    isAtom: false,
    isInline: false,
    isBlock: true,
    children,
    forEach(fn) {
      this.children.forEach(fn);
    },
    get textContent() {
      return this.children.map((c) => (c.isText ? c.text : "")).join("");
    },
    get nodeSize() {
      return computeNodeSize(this);
    },
  };
}

function makeMockContainer(name, children = []) {
  return {
    type: { name },
    attrs: {},
    isTextblock: false,
    isAtom: false,
    isInline: false,
    isBlock: true,
    children,
    forEach(fn) {
      this.children.forEach(fn);
    },
    get textContent() {
      return this.children.map((c) => c.textContent || "").join("\n");
    },
    get nodeSize() {
      return computeNodeSize(this);
    },
  };
}

function buildStrictDoc(topBlocks) {
  const blocks = [...topBlocks];

  function collectTextblockSpans(nodes, startPos, out) {
    let pos = startPos;
    for (const n of nodes) {
      const sz = n.nodeSize;
      if (n.isTextblock) {
        out.push({ node: n, start: pos, contentStart: pos + 1, contentEnd: pos + sz - 1, end: pos + sz });
      } else if (!n.isAtom && n.children) {
        collectTextblockSpans(n.children, pos + 1, out);
      }
      pos += sz;
    }
  }

  function extractBetween(nodes, startPos, from, to, blockSep, leafText) {
    let pos = startPos;
    let out = "";
    let needSep = false;
    for (const n of nodes) {
      const sz = n.nodeSize;
      const end = pos + sz;
      if (end > from && pos < to) {
        if (n.isText) {
          const s = Math.max(0, from - pos);
          const e = Math.min(n.text.length, to - pos);
          if (e > s) out += n.text.slice(s, e);
        } else if (n.isAtom) {
          if (pos >= from && end <= to) {
            out += typeof leafText === "function" ? leafText(n) : leafText || "";
          }
        } else if (n.children) {
          if (needSep && blockSep && pos >= from) out += blockSep;
          out += extractBetween(n.children, pos + 1, from, to, blockSep, leafText);
          needSep = true;
        }
      }
      pos = end;
    }
    return out;
  }

  return {
    content: {
      blocks,
      get size() {
        return blocks.reduce((acc, b) => acc + b.nodeSize, 0);
      },
    },
    get lastChild() {
      return blocks.length ? blocks[blocks.length - 1] : null;
    },
    get textContent() {
      return blocks.map((b) => b.textContent || "").join("\n");
    },
    forEach(fn) {
      blocks.forEach(fn);
    },
    descendants(fn) {
      const walk = (nodes, startPos) => {
        let pos = startPos;
        for (const n of nodes) {
          if (fn(n, pos) === false) return false;
          if (!n.isAtom && n.children && walk(n.children, pos + 1) === false) return false;
          pos += n.nodeSize;
        }
      };
      walk(blocks, 0);
    },
    textBetween(from, to, blockSep = "\n", leafText = "") {
      return extractBetween(blocks, 0, from, to, blockSep, leafText);
    },
    _getTextblockSpans() {
      const spans = [];
      collectTextblockSpans(blocks, 0, spans);
      return spans;
    },
  };
}

function makeMockTiptapEditor(topBlocks, { isDestroyed = false, dispatchThrows = false, selectionTo = null } = {}) {
  let currentDoc = buildStrictDoc(topBlocks);
  let dispatchedDoc = null;
  let lastSelectionArg = null;

  const schema = {
    text: (t) => makeMockText(t),
    nodes: {
      paragraph: {
        create: (_attrs, inlineNodes = []) => makeMockParagraph(inlineNodes),
      },
    },
    topNodeType: {
      create: (_attrs, blockNodes) => buildStrictDoc(blockNodes),
    },
  };

  function makeTr(baseDoc) {
    let workingDoc = baseDoc;
    let pendingSelection = null;
    const tr = {
      get doc() {
        return workingDoc;
      },
      replaceWith(from, to, content) {
        if (from === 0 && to === workingDoc.content.size) {
          workingDoc = buildStrictDoc(content.blocks);
          return tr;
        }
        throw new RangeError(`Unsupported replaceWith range ${from}..${to}`);
      },
      insert(pos, node) {
        if (pos === workingDoc.content.size && node.isBlock) {
          workingDoc = buildStrictDoc([...workingDoc.content.blocks, node]);
          return tr;
        }
        throw new RangeError(`Invalid block insert pos ${pos}`);
      },
      insertText(text, from, to = from) {
        if (!text) return tr;
        if (text.includes("\n")) {
          throw new RangeError("insertText must not inject raw newlines into a single paragraph");
        }
        const spans = workingDoc._getTextblockSpans();
        const hit = spans.find((s) => from >= s.contentStart && to <= s.contentEnd);
        if (!hit) {
          throw new RangeError(`Invalid insertText position ${from}..${to} outside any textblock`);
        }
        // Append into target textblock
        const offsetInBlock = from - hit.contentStart;
        let cur = 0;
        const nextChildren = [];
        let inserted = false;
        for (const c of hit.node.children) {
          if (!inserted && offsetInBlock >= cur && offsetInBlock <= cur + c.nodeSize) {
            if (c.isText) {
              const rel = offsetInBlock - cur;
              nextChildren.push(makeMockText(c.text.slice(0, rel) + text + c.text.slice(rel)));
              inserted = true;
              cur += c.nodeSize;
              continue;
            }
          }
          nextChildren.push(c);
          cur += c.nodeSize;
        }
        if (!inserted) {
          nextChildren.push(makeMockText(text));
        }
        hit.node.children = nextChildren;
        workingDoc = buildStrictDoc(workingDoc.content.blocks);
        return tr;
      },
      setSelection(sel) {
        pendingSelection = sel;
        return tr;
      },
      scrollIntoView() {
        return tr;
      },
      _commit() {
        return { doc: workingDoc, selection: pendingSelection };
      },
    };
    return tr;
  }

  const selectionCtor = {
    atEnd(doc) {
      const spans = doc._getTextblockSpans();
      const last = spans[spans.length - 1];
      const pos = last ? last.contentEnd : doc.content.size;
      return { empty: true, from: pos, to: pos, _kind: "atEnd" };
    },
  };

  const view = {
    isDestroyed,
    state: {
      schema,
      get doc() {
        return currentDoc;
      },
      get selection() {
        const pos = selectionTo !== null ? selectionTo : currentDoc.content.size - 1;
        return { empty: true, from: pos, to: pos, constructor: selectionCtor };
      },
      get tr() {
        return makeTr(currentDoc);
      },
    },
    dispatch(tr) {
      if (dispatchThrows) throw new Error("Simulated ProseMirror dispatch failure");
      const committed = tr._commit();
      currentDoc = committed.doc;
      dispatchedDoc = currentDoc;
      lastSelectionArg = committed.selection;
    },
  };

  // Mirror real T3 Tiptap DOM: pmViewDesc has NO .view property; Tiptap mounts itself on dom.editor
  const domEl = {
    pmViewDesc: { parent: undefined, children: [], dom: null },
    editor: { view, isDestroyed },
    innerText: "",
    focus() {},
  };
  domEl.pmViewDesc.dom = domEl;
  return {
    domEl,
    view,
    getDoc: () => currentDoc,
    getDispatchedDoc: () => dispatchedDoc,
    getLastSelection: () => lastSelectionArg,
  };
}

// ---------- Existing Core Pure-Function Tests ----------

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

// ---------- Chip Preservation & Review Regression Tests (H1-H4, M1-M4, E1-E4) ----------

test("preserves $apple-design composer-skill and nested chips via Tiptap dom.editor.view", () => {
  const internals = loadPluginInternals();
  const skillNode = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const mentionNode = makeMockAtom("composer-mention", { path: "src/plugin.js", source: "@src/plugin.js" });
  const nestedSkill = makeMockAtom("composer-skill", { skillName: "ui-studio", skillLabel: "UI Studio" });
  const bulletList = makeMockContainer("bulletList", [
    makeMockContainer("listItem", [makeMockParagraph([nestedSkill, makeMockText(" 检查深浅主题")])]),
  ]);

  const { domEl, view, getDispatchedDoc, getLastSelection } = makeMockTiptapEditor([
    makeMockParagraph([skillNode, makeMockText(" 帮我优化 "), mentionNode, makeMockText(" 的设置弹窗")]),
    bulletList,
  ]);

  assert.equal(internals.getProseMirrorView(domEl), view);
  const snap = internals.extractDraftWithReferences(domEl);
  assert.equal(snap.references.length, 3);
  assert.equal(snap.references[0].sourceText, "$apple-design");
  assert.equal(snap.references[1].sourceText, "@src/plugin.js");
  assert.equal(snap.references[2].sourceText, "$ui-studio");

  const ok = internals.writeEnhancedWithReferences(
    domEl,
    "{{ref1}} 请优化 @src/plugin.js 的设置弹窗布局与可读性\r\n确保无遮挡",
    snap.references,
  );
  assert.equal(ok, true);
  const newDoc = getDispatchedDoc();
  assert.ok(newDoc);
  assert.equal(getLastSelection()?._kind, "atEnd", "selection should move to end of doc after write");

  const restoredAtoms = [];
  let restoredPlainText = "";
  for (const block of newDoc.content.blocks) {
    for (const child of block.children) {
      if (child.isAtom) restoredAtoms.push(child);
      else if (child.isText) restoredPlainText += child.text;
    }
  }
  assert.equal(restoredAtoms.length, 3);
  assert.ok(restoredAtoms.includes(skillNode));
  assert.ok(restoredAtoms.includes(mentionNode));
  assert.ok(restoredAtoms.includes(nestedSkill));
  assert.ok(!restoredPlainText.includes("@src/plugin.js"));
  assert.ok(!restoredPlainText.includes("{{ref"));
  assert.ok(!restoredPlainText.includes("\r"), "CRLF must be normalized");

  assert.equal(internals.restoreOriginalSnapshot(domEl, snap), true);
  const readable = internals.readPlainEditorText(domEl);
  assert.ok(readable.includes("$apple-design"));
  assert.ok(!readable.includes("{{ref"));
});

test("[H1] sourceText prefix collision ($ui vs $ui-studio) and backtick wrapping never corrupt chips", () => {
  const internals = loadPluginInternals();
  const shortSkill = makeMockAtom("composer-skill", { skillName: "ui", skillLabel: "UI" });
  const longSkill = makeMockAtom("composer-skill", { skillName: "ui-studio", skillLabel: "UI Studio" });
  const { domEl, getDispatchedDoc } = makeMockTiptapEditor([
    makeMockParagraph([shortSkill, makeMockText(" 和 "), longSkill, makeMockText(" 一起审查")]),
  ]);
  const snap = internals.extractDraftWithReferences(domEl);

  // Model expands both to literal names and wraps $ui-studio in backticks; $ui-studio comes first!
  const ok = internals.writeEnhancedWithReferences(
    domEl,
    "请先用 `$ui-studio` 梳理规范，再结合 $ui 精修细节",
    snap.references,
  );
  assert.equal(ok, true);
  const blocks = getDispatchedDoc().content.blocks;
  const children = blocks[0].children;
  const atoms = children.filter((c) => c.isAtom);
  const text = children.filter((c) => c.isText).map((c) => c.text).join("");
  assert.equal(atoms.length, 2);
  assert.equal(atoms[0], longSkill, "$ui-studio must match before shorter prefix $ui");
  assert.equal(atoms[1], shortSkill);
  assert.ok(!text.includes("-studio"), "must not leave orphaned -studio suffix");
  assert.ok(!text.includes("`"), "backticks wrapping replaced literal chip should be cleanly removed");
});

test("[H2] composer-secret never leaks attrs.source and readPlainEditorText resists $& / $$ injection", () => {
  const internals = loadPluginInternals();
  const secretNode = makeMockAtom("composer-secret", { name: "OPENAI_KEY", source: "sk-live-secret-99999999" });
  const dollarMention = makeMockAtom("composer-mention", { path: "src/$$env/$&.ts", source: "@src/$$env/$&.ts" });
  const { domEl } = makeMockTiptapEditor([
    makeMockParagraph([secretNode, makeMockText(" 检查 "), dollarMention]),
  ]);

  const snap = internals.extractDraftWithReferences(domEl);
  assert.equal(snap.references[0].sourceText, "", "composer-secret must not expose raw sourceText");
  const readable = internals.readPlainEditorText(domEl);
  assert.ok(!readable.includes("sk-live-secret-99999999"), "secret value must never leak into readable text");
  assert.ok(readable.includes("@src/$$env/$&.ts"), "literal $$ and $& must survive String.replace intact");
  assert.ok(!readable.includes("{{ref"), "placeholder tokens must not leak when sourceText contains $&");
});

test("[H3] block-level atom nodes (isInline=false) are preserved as standalone blocks instead of dropped", () => {
  const internals = loadPluginInternals();
  const hrNode = makeMockAtom("horizontalRule", {}, { inline: false });
  const skillNode = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const { domEl, getDispatchedDoc } = makeMockTiptapEditor([
    makeMockParagraph([skillNode, makeMockText(" 优化头部")]),
    hrNode,
    makeMockParagraph([makeMockText("优化底部")]),
  ]);

  const snap = internals.extractDraftWithReferences(domEl);
  assert.equal(snap.references.length, 2);

  // Case A: model keeps {{ref2}} inline/on its own line
  assert.equal(
    internals.writeEnhancedWithReferences(domEl, "{{ref1}} 优化头部布局\n{{ref2}}\n优化底部布局", snap.references),
    true,
  );
  const blocksA = getDispatchedDoc().content.blocks;
  assert.ok(blocksA.includes(hrNode), "block atom must be preserved as a top-level block node");

  // Case B: model drops {{ref2}} completely -> still restored as standalone block, not shoved into paragraph
  assert.equal(
    internals.writeEnhancedWithReferences(domEl, "{{ref1}} 优化头部与底部布局", snap.references),
    true,
  );
  const blocksB = getDispatchedDoc().content.blocks;
  assert.ok(blocksB.includes(hrNode), "dropped block atom must be restored as a standalone top-level block");
});

test("[M1] getProseMirrorView returns null when Tiptap editor or EditorView is destroyed", () => {
  const internals = loadPluginInternals();
  const { domEl } = makeMockTiptapEditor([makeMockParagraph([makeMockText("hello")])], { isDestroyed: true });
  assert.equal(internals.getProseMirrorView(domEl), null);
});

test("[M2] duplicate {{ref1}} in model output degrades cleanly and literal {{ref1}} in user draft avoids collision", () => {
  const internals = loadPluginInternals();
  const mentionNode = makeMockAtom("composer-mention", { path: "src/app.ts", source: "@src/app.ts" });
  const { domEl, getDispatchedDoc } = makeMockTiptapEditor([
    makeMockParagraph([mentionNode, makeMockText(" 帮我排查 {{ref1}} 占位符冲突")]),
  ]);

  const snap = internals.extractDraftWithReferences(domEl);
  assert.notEqual(snap.references[0].token, "{{ref1}}", "must pick non-colliding placeholder prefix when draft contains {{ref1}}");
  const tok = snap.references[0].token;

  // Model outputs the token TWICE and preserves user's literal {{ref1}}
  const ok = internals.writeEnhancedWithReferences(
    domEl,
    `先检查 ${tok} 中的 {{ref1}} 冲突，再修复 ${tok} 的测试`,
    snap.references,
  );
  assert.equal(ok, true);
  const children = getDispatchedDoc().content.blocks[0].children;
  const atoms = children.filter((c) => c.isAtom);
  const text = children.filter((c) => c.isText).map((c) => c.text).join("");
  assert.equal(atoms.length, 1);
  assert.ok(text.includes("{{ref1}}"), "user's literal {{ref1}} text must remain intact");
  assert.ok(text.includes("@src/app.ts"), "second duplicate token should degrade to readable sourceText instead of blank hole");
  assert.ok(!text.includes(tok), "generated placeholder token must not leak");
});

test("[M3] dispatch failure fallback materializes tokens as readable text instead of leaking raw placeholders", () => {
  const internals = loadPluginInternals();
  const skillNode = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const { domEl } = makeMockTiptapEditor([makeMockParagraph([skillNode, makeMockText(" 优化按钮")])], {
    dispatchThrows: true,
  });
  const snap = internals.extractDraftWithReferences(domEl);

  internals.writeEnhancedWithReferences(domEl, "{{ref1}} 请优化按钮交互", snap.references);
  const written1 = internals.getLastExecCommand()?.val || "";
  assert.ok(written1.includes("$apple-design"), "fallback write must expand token to $apple-design");
  assert.ok(!written1.includes("{{ref1}}"), "fallback write must never leak {{ref1}}");

  internals.restoreOriginalSnapshot(domEl, snap);
  const written2 = internals.getLastExecCommand()?.val || "";
  assert.ok(written2.includes("$apple-design"), "fallback undo must expand token to $apple-design");
  assert.ok(!written2.includes("{{ref1}}"), "fallback undo must never leak {{ref1}}");
});

test("[M4] codeBlock keeps markdown fences and single skill chip does not trigger auto-predict", () => {
  const internals = loadPluginInternals();
  const { domEl } = makeMockTiptapEditor([
    makeMockParagraph([makeMockText("帮我看看这段代码：")]),
    makeMockCodeBlock("const x = 1;", "js"),
  ]);
  const snap = internals.extractDraftWithReferences(domEl);
  assert.ok(snap.text.includes("```js\nconst x = 1;\n```"), "codeBlock must preserve fenced markdown syntax");

  const skillOnly = makeMockTiptapEditor([
    makeMockParagraph([makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" })]),
  ]);
  assert.equal(internals.isEditorEmpty(skillOnly.domEl), false);
  assert.equal(internals.shouldTriggerAutoPredict(skillOnly.domEl), false, "skill-only chip must not trigger auto-predict");

  const withEnoughText = makeMockTiptapEditor([
    makeMockParagraph([
      makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" }),
      makeMockText(" 帮我优化设置浮层的间距"),
    ]),
  ]);
  assert.equal(internals.shouldTriggerAutoPredict(withEnoughText.domEl), true);
});

test("[E1] appendEditorText & replaceEditorPlainText use valid ProseMirror textblock positions without breaking chips", () => {
  const internals = loadPluginInternals();
  const skillNode = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const { domEl, getDoc } = makeMockTiptapEditor([makeMockParagraph([skillNode, makeMockText(" 帮我优化")])]);

  assert.equal(internals.appendEditorText(domEl, "设置弹窗的视觉层次"), true);
  const blocksAfterAppend = getDoc().content.blocks;
  assert.equal(blocksAfterAppend.length, 1, "append must stay inside the last paragraph, not create stray lines");
  assert.equal(blocksAfterAppend[0].children[0], skillNode, "append must preserve existing $apple-design chip");
  assert.equal(blocksAfterAppend[0].textContent, " 帮我优化设置弹窗的视觉层次");

  // Appending after a trailing block atom appends a new paragraph cleanly without RangeError
  const hrEditor = makeMockTiptapEditor([
    makeMockParagraph([makeMockText("第一段")]),
    makeMockAtom("horizontalRule", {}, { inline: false }),
  ]);
  assert.equal(internals.appendEditorText(hrEditor.domEl, "续写内容"), true);
  assert.equal(hrEditor.getDoc().content.blocks.length, 3);
  assert.equal(hrEditor.getDoc().content.blocks[2].textContent, "续写内容");

  // Multi-line replace splits into real ProseMirror paragraphs
  assert.equal(internals.replaceEditorPlainText(domEl, "第一行\n第二行"), true);
  assert.equal(getDoc().content.blocks.length, 2);
  assert.equal(getDoc().content.blocks[0].textContent, "第一行");
  assert.equal(getDoc().content.blocks[1].textContent, "第二行");
});

test("[E2] shouldApplyEnhanceResult blocks stale responses after thread switch or concurrent user edits", () => {
  const internals = loadPluginInternals();
  const { domEl } = makeMockTiptapEditor([makeMockParagraph([makeMockText("原始草稿")])]);
  const startSnap = internals.extractDraftWithReferences(domEl);

  assert.equal(
    internals.shouldApplyEnhanceResult({
      startHref: "http://localhost/t/1",
      currentHref: "http://localhost/t/1",
      startText: startSnap.text,
      editor: domEl,
    }),
    true,
  );
  // Switched thread
  assert.equal(
    internals.shouldApplyEnhanceResult({
      startHref: "http://localhost/t/1",
      currentHref: "http://localhost/t/2",
      startText: startSnap.text,
      editor: domEl,
    }),
    false,
  );
  // User edited draft while waiting
  internals.appendEditorText(domEl, " 新增需求");
  assert.equal(
    internals.shouldApplyEnhanceResult({
      startHref: "http://localhost/t/1",
      currentHref: "http://localhost/t/1",
      startText: startSnap.text,
      editor: domEl,
    }),
    false,
  );
});

test("[E3] isCursorAtEnd works accurately inside deeply nested lists and rejects trailing text or chips", () => {
  const internals = loadPluginInternals();
  // bulletList(1) > listItem(2) > paragraph(3) > "abc"(3..6) </p>(7) </li>(8) </ul>(9)
  const makeNested = (selectionTo) =>
    makeMockTiptapEditor(
      [makeMockContainer("bulletList", [makeMockContainer("listItem", [makeMockParagraph([makeMockText("abc")])])])],
      { selectionTo },
    );

  assert.equal(internals.isCursorAtEnd(makeNested(6).domEl), true, "cursor at end of nested listItem must count as end");
  assert.equal(internals.isCursorAtEnd(makeNested(4).domEl), false, "cursor in middle of text must not count as end");

  // Cursor before trailing chip must NOT count as end
  const withTrailingChip = makeMockTiptapEditor(
    [makeMockParagraph([makeMockText("abc"), makeMockAtom("composer-skill", { skillName: "ui" })])],
    { selectionTo: 4 },
  );
  assert.equal(internals.isCursorAtEnd(withTrailingChip.domEl), false, "trailing chip after cursor means not at end");

  // Cursor at end of first paragraph when an empty trailing paragraph follows must NOT count as end
  const withEmptyNextPara = makeMockTiptapEditor(
    [makeMockParagraph([makeMockText("abc")]), makeMockParagraph([])],
    { selectionTo: 4 },
  );
  assert.equal(internals.isCursorAtEnd(withEmptyNextPara.domEl), false, "trailing empty paragraph means cursor is not at doc end");
});

test("[R2-#1] appendEditorText splits multi-line text into paragraphs and never mis-inserts before trailing container", () => {
  const internals = loadPluginInternals();
  const skillNode = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const { domEl, getDoc } = makeMockTiptapEditor([makeMockParagraph([skillNode, makeMockText(" 帮我优化")])]);

  assert.equal(internals.appendEditorText(domEl, "第一行续写\n第二行续写"), true);
  const blocks = getDoc().content.blocks;
  assert.equal(blocks.length, 2, "multi-line append must split into separate paragraphs");
  assert.equal(blocks[0].children[0], skillNode);
  assert.equal(blocks[0].textContent, " 帮我优化第一行续写");
  assert.equal(blocks[1].textContent, "第二行续写");

  // Trailing container with only a block atom (no textblock) must append at doc end, NOT into earlier paragraph
  const containerDoc = makeMockTiptapEditor([
    makeMockParagraph([makeMockText("第一段")]),
    makeMockContainer("blockquote", [makeMockAtom("horizontalRule", {}, { inline: false })]),
  ]);
  assert.equal(internals.appendEditorText(containerDoc.domEl, "尾部追加\n再来一行"), true);
  const cBlocks = containerDoc.getDoc().content.blocks;
  assert.equal(cBlocks[0].textContent, "第一段", "must not mis-insert into earlier paragraph");
  assert.equal(cBlocks.length, 4, "must append two new paragraphs at doc end");
  assert.equal(cBlocks[2].textContent, "尾部追加");
  assert.equal(cBlocks[3].textContent, "再来一行");
});

test("[R2-#2] replaceLiteralWithTokenSafe handles sentence-ending dot, colon, and punctuation after backticks", () => {
  const internals = loadPluginInternals();
  const fileChip = makeMockAtom("composer-mention", { path: "src/app.ts", source: "@src/app.ts" });
  const skillChip = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const { domEl, getDispatchedDoc } = makeMockTiptapEditor([
    makeMockParagraph([skillChip, makeMockText(" check "), fileChip]),
  ]);
  const snap = internals.extractDraftWithReferences(domEl);

  // Case A: English sentence-ending dot & colon after literal names
  assert.equal(
    internals.writeEnhancedWithReferences(domEl, "$apple-design: please inspect @src/app.ts.", snap.references),
    true,
  );
  const childrenA = getDispatchedDoc().content.blocks[0].children;
  assert.equal(childrenA.filter((c) => c.isAtom).length, 2);
  const textA = childrenA.filter((c) => c.isText).map((c) => c.text).join("");
  assert.equal(textA, ": please inspect .", "must replace literals cleanly without duplicating prefix chips");

  // Case B: Backtick-wrapped literal followed by a period
  assert.equal(
    internals.writeEnhancedWithReferences(domEl, "`$apple-design`: inspect `@src/app.ts`.", snap.references),
    true,
  );
  const childrenB = getDispatchedDoc().content.blocks[0].children;
  const textB = childrenB.filter((c) => c.isText).map((c) => c.text).join("");
  assert.ok(!textB.includes("`"), "backticks around literal before punctuation must be cleanly stripped");
  assert.equal(textB, ": inspect .");
});

test("[R2-#3] shouldApplyEnhanceResult detects when user swapped one chip for another while waiting", () => {
  const internals = loadPluginInternals();
  const appleChip = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const uiChip = makeMockAtom("composer-skill", { skillName: "ui-studio", skillLabel: "UI Studio" });
  const { domEl, getDoc } = makeMockTiptapEditor([makeMockParagraph([appleChip, makeMockText(" 优化弹窗")])]);
  const startSnap = internals.extractDraftWithReferences(domEl);

  // User swaps $apple-design -> $ui-studio while text placeholder stays "{{ref1}} 优化弹窗"
  getDoc().content.blocks[0].children = [uiChip, makeMockText(" 优化弹窗")];
  assert.equal(
    internals.shouldApplyEnhanceResult({
      startHref: "http://localhost/t/1",
      currentHref: "http://localhost/t/1",
      startText: startSnap.text,
      startRefSig: startSnap.refSignature,
      editor: domEl,
    }),
    false,
    "must reject stale enhancement when user replaced one chip with another",
  );
});

test("[R2-#6] duplicate block atom token degrades to empty string and materializeTokensAsText avoids double substitution", () => {
  const internals = loadPluginInternals();
  const hrNode = makeMockAtom("horizontalRule", {}, { inline: false });
  const { domEl, getDispatchedDoc } = makeMockTiptapEditor([hrNode, makeMockParagraph([makeMockText("内容")])]);
  const snap = internals.extractDraftWithReferences(domEl);
  assert.equal(
    internals.writeEnhancedWithReferences(domEl, "{{ref1}}\n中间\n{{ref1}}\n结尾", snap.references),
    true,
  );
  const allText = getDispatchedDoc().content.blocks.map((b) => b.textContent).join("\n");
  assert.ok(!allText.includes("horizontalRule"), "duplicate block atom without sourceText must not leak internal node name");

  // Single-pass materialize: ref1 sourceText contains literal "{{ref2}}" must NOT be replaced by ref2
  const ref1 = { token: "{{ref1}}", sourceText: "literal-{{ref2}}", label: "r1", node: makeMockAtom("composer-mention") };
  const ref2 = { token: "{{ref2}}", sourceText: "SECOND", label: "r2", node: makeMockAtom("composer-mention") };
  const out = internals.materializeTokensAsText("A={{ref1}} B={{ref2}}", [ref1, ref2]);
  assert.equal(out, "A=literal-{{ref2}} B=SECOND");
});

test("auto-predict next-turn state machine gates on assistant completion, empty composer, visibility, and dedup", () => {
  const internals = loadPluginInternals();

  function makeMockChatSurface({ messages = [], generating = false } = {}) {
    const scope = {
      querySelectorAll(sel) {
        if (sel !== "[data-message-role]") return [];
        return messages.map((m) => ({
          getAttribute(attr) {
            if (attr === "data-message-role") return m.role;
            if (attr === "data-message-id") return m.id || "";
            return null;
          },
          querySelector() {
            return null;
          },
          innerText: m.text || "",
          textContent: m.text || "",
        }));
      },
    };
    return {
      closest(sel) {
        return sel === "[data-chat-column]" ? scope : null;
      },
      querySelector(sel) {
        if (generating && sel.includes("data-chat-composer-collapsed-controls")) return { tagName: "SPAN" };
        return null;
      },
    };
  }

  // 1. Generating detection
  const genSurface = makeMockChatSurface({
    messages: [{ role: "assistant", id: "m1", text: "正在回复..." }],
    generating: true,
  });
  assert.equal(internals.isThreadGenerating(genSurface), true);

  // 2. Last message is user -> no assistant turn key
  const userLastSurface = makeMockChatSurface({
    messages: [
      { role: "assistant", id: "m1", text: "上次回复" },
      { role: "user", id: "m2", text: "帮我继续" },
    ],
  });
  assert.equal(internals.getLatestAssistantTurnKey(userLastSurface, "http://localhost/t/1"), null);

  // 3. Last message is assistant -> deterministic turn key
  const readySurface = makeMockChatSurface({
    messages: [
      { role: "user", id: "m1", text: "帮我优化按钮" },
      { role: "assistant", id: "m2", text: "已完成按钮优化，是否现在提交推送？" },
    ],
  });
  assert.equal(internals.isThreadGenerating(readySurface), false);
  const turnKey = internals.getLatestAssistantTurnKey(readySurface, "http://localhost/t/1");
  assert.ok(turnKey && turnKey.includes("m2"));

  const emptyEditor = makeMockTiptapEditor([makeMockParagraph([])]).domEl;
  const nonEmptyEditor = makeMockTiptapEditor([makeMockParagraph([makeMockText("草稿")])]).domEl;
  const chipOnlyEditor = makeMockTiptapEditor([
    makeMockParagraph([makeMockAtom("composer-skill", { skillName: "apple-design" })]),
  ]).domEl;
  const predictedKeys = new Set();

  // Happy path: enabled, visible, settled, idle, empty editor, unseen turnKey -> true
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      editor: emptyEditor,
      turnKey,
      predictedKeys,
    }),
    true,
  );

  // Blocked when disabled, hidden tab, generating, busy, non-empty text, chip-only, or already predicted
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: false,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      editor: emptyEditor,
      turnKey,
      predictedKeys,
    }),
    false,
  );
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "hidden",
      isGenerating: false,
      isBusy: false,
      editor: emptyEditor,
      turnKey,
      predictedKeys,
    }),
    false,
  );
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: true,
      isBusy: false,
      editor: emptyEditor,
      turnKey,
      predictedKeys,
    }),
    false,
  );
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      editor: nonEmptyEditor,
      turnKey,
      predictedKeys,
    }),
    false,
  );
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      editor: chipOnlyEditor,
      turnKey,
      predictedKeys,
    }),
    false,
  );

  predictedKeys.add(turnKey);
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      editor: emptyEditor,
      turnKey,
      predictedKeys,
    }),
    false,
  );

  // [Review-#3] When message has stable data-message-id, text tweaks (copy button / fold expand) must NOT change turnKey!
  const stableBefore = makeMockChatSurface({
    messages: [{ role: "assistant", id: "msg-42", text: "原始回复正文" }],
  });
  const stableAfter = makeMockChatSurface({
    messages: [{ role: "assistant", id: "msg-42", text: "原始回复正文 已复制" }],
  });
  const keyBefore = internals.getLatestAssistantTurnKey(stableBefore, "http://localhost/t/1");
  const keyAfter = internals.getLatestAssistantTurnKey(stableAfter, "http://localhost/t/1");
  assert.equal(keyBefore, keyAfter, "turnKey with stable data-message-id must ignore cosmetic text tweaks");

  // [Review-#1] Non-composer focus (search input, button, dialog open, or Esc outside surface) must NOT be hijacked!
  assert.equal(typeof internals.canAcceptPredictionOutsideSurface, "function");
  assert.equal(
    internals.canAcceptPredictionOutsideSurface({
      key: "Tab",
      acceptKey: "tab",
      targetTag: "INPUT",
      targetEditable: false,
      hasDialogOpen: false,
    }),
    false,
    "Tab inside external input must never be hijacked",
  );
  assert.equal(
    internals.canAcceptPredictionOutsideSurface({
      key: "Escape",
      acceptKey: "tab",
      targetTag: "BODY",
      targetEditable: false,
      hasDialogOpen: false,
    }),
    false,
    "Escape outside surface must never be hijacked",
  );
  assert.equal(
    internals.canAcceptPredictionOutsideSurface({
      key: "Tab",
      acceptKey: "tab",
      targetTag: "BODY",
      targetEditable: false,
      hasDialogOpen: true,
    }),
    false,
    "Tab while another popover/dialog is open must never be hijacked",
  );
  assert.equal(
    internals.canAcceptPredictionOutsideSurface({
      key: "ArrowRight",
      acceptKey: "arrow_right",
      targetTag: "BODY",
      targetEditable: false,
      hasDialogOpen: false,
    }),
    false,
    "ArrowRight outside surface must never hijack navigation",
  );
  assert.equal(
    internals.canAcceptPredictionOutsideSurface({
      key: "Tab",
      acceptKey: "tab",
      targetTag: "BODY",
      targetEditable: false,
      hasDialogOpen: false,
    }),
    true,
    "Tab on neutral document.body with no open dialog may accept unique visible prediction",
  );
});

test("[Bugfix] idle T3 send button carrying data-chat-composer-transition-actions must NOT be treated as generating", () => {
  const internals = loadPluginInternals();

  // Mirrors real T3 ChatView idle send button:
  // <button data-chat-composer-transition-actions="true" aria-label="Send message">
  const idleWithRealT3SendButton = {
    querySelector(sel) {
      if (sel.includes('data-chat-composer-transition-actions="true"') && !sel.includes("aria-busy")) {
        return { tagName: "BUTTON", disabled: false, getAttribute: (k) => (k === "aria-label" ? "Send message" : null) };
      }
      return null;
    },
  };
  assert.equal(
    internals.isThreadGenerating(idleWithRealT3SendButton),
    false,
    "idle T3 send button with data-chat-composer-transition-actions must NOT block auto-predict",
  );

  // Real T3 running state renders <span data-chat-composer-collapsed-controls="true"><button aria-label="Stop generation">
  const runningWithCollapsedControls = {
    querySelector(sel) {
      if (sel.includes('data-chat-composer-collapsed-controls="true"')) {
        return { tagName: "SPAN" };
      }
      return null;
    },
  };
  assert.equal(internals.isThreadGenerating(runningWithCollapsedControls), true);

  // Real T3 stopping state has disabled="true" button with aria-label="Stopping"
  const stoppingState = {
    querySelector(sel) {
      if (sel.includes("stopping") || sel.includes("Stop")) {
        return { tagName: "BUTTON", disabled: true, getAttribute: () => "Stopping" };
      }
      return null;
    },
  };
  assert.equal(
    internals.isThreadGenerating(stoppingState),
    true,
    "Stopping phase (disabled stop button) is still in-flight and must not trigger prediction",
  );

  // Send button with aria-busy="true" while submitting is still generating/in-flight
  const busySendButton = {
    querySelector(sel) {
      if (sel.includes('aria-busy="true"')) {
        return { tagName: "BUTTON", disabled: true };
      }
      return null;
    },
  };
  assert.equal(internals.isThreadGenerating(busySendButton), true);

  // Language-agnostic timeline working row inside chat column
  const workingRowSurface = {
    closest(sel) {
      if (sel !== "[data-chat-column]") return null;
      return {
        querySelector(inner) {
          return inner === '[data-timeline-row-kind="working"]' ? { tagName: "DIV" } : null;
        },
      };
    },
    querySelector() {
      return null;
    },
  };
  assert.equal(internals.isThreadGenerating(workingRowSurface), true);

  // Chinese locale "正在停止" disabled stop button
  const zhStoppingSurface = {
    querySelector(sel) {
      return sel.includes("正在停止") ? { tagName: "BUTTON", disabled: true } : null;
    },
  };
  assert.equal(internals.isThreadGenerating(zhStoppingSurface), true);
});

test("[Bugfix] native T3 prompt suggestion detection yields politely and avoids duplicate ghost UI", () => {
  const internals = loadPluginInternals();
  assert.equal(typeof internals.hasNativePromptSuggestion, "function");

  const withNativeBtn = {
    querySelector(sel) {
      if (sel.includes('aria-label="Use suggested prompt"')) return { tagName: "BUTTON" };
      return null;
    },
  };
  const withNativePlaceholderKbd = {
    querySelector() {
      return null;
    },
    querySelectorAll(sel) {
      if (sel !== ".text-placeholder") return [];
      return [
        {
          closest() {
            return null;
          },
          querySelector(inner) {
            if (inner.includes("kbd")) return { tagName: "KBD", textContent: "⇥ Tab" };
            return null;
          },
        },
      ];
    },
  };
  const withoutNative = {
    querySelector() {
      return null;
    },
  };

  assert.equal(internals.hasNativePromptSuggestion(withNativeBtn), true);
  assert.equal(internals.hasNativePromptSuggestion(withNativePlaceholderKbd), true);
  assert.equal(internals.hasNativePromptSuggestion(withoutNative), false);

  const emptyEditor = makeMockTiptapEditor([makeMockParagraph([])]).domEl;
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: true,
      editor: emptyEditor,
      turnKey: "http://localhost/t/1::id:m2",
    }),
    false,
    "auto-predict must yield when T3 native prompt suggestion is already visible",
  );
});

test("[Bugfix] auto-predict uses edge-trigger + cooldown instead of permanent lock-out on failure", () => {
  const internals = loadPluginInternals();
  const emptyEditor = makeMockTiptapEditor([makeMockParagraph([])]).domEl;
  const turnKey = "http://localhost/t/1::id:m9";
  const dismissedKeys = new Set();
  const failedCooldowns = new Map([[turnKey, 1000]]);

  // Inside 30s cooldown window -> blocked
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: false,
      requireFreshTurnEnd: true,
      hasFreshTurnEnd: true,
      editor: emptyEditor,
      turnKey,
      dismissedKeys,
      failedCooldowns,
      now: 15_000,
      cooldownMs: 30_000,
    }),
    false,
    "recent failure should pause within cooldown window",
  );

  // After 30s cooldown expires -> allowed again (NOT permanently locked out!)
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: false,
      requireFreshTurnEnd: true,
      hasFreshTurnEnd: true,
      editor: emptyEditor,
      turnKey,
      dismissedKeys,
      failedCooldowns,
      now: 35_000,
      cooldownMs: 30_000,
    }),
    true,
    "expired cooldown must allow retrying auto-predict instead of permanent lock-out",
  );

  // Opening an old history thread without a fresh turn-end edge -> blocked (avoid burning quota)
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: false,
      requireFreshTurnEnd: true,
      hasFreshTurnEnd: false,
      editor: emptyEditor,
      turnKey: "http://localhost/t/old::id:m1",
      dismissedKeys,
      failedCooldowns: new Map(),
      now: 35_000,
    }),
    false,
    "viewing a historical thread without turn-end edge must not burn quota",
  );

  // Explicitly dismissed turn -> blocked
  dismissedKeys.add(turnKey);
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: false,
      requireFreshTurnEnd: true,
      hasFreshTurnEnd: true,
      editor: emptyEditor,
      turnKey,
      dismissedKeys,
      failedCooldowns: new Map(),
      now: 40_000,
    }),
    false,
  );
});

test("[Bugfix] parsePredictedIntent filters automated notification mimicry and verbatim repeats of last user turn", () => {
  const internals = loadPluginInternals();
  assert.equal(internals.parsePredictedIntent("Delegated task finished: check logs"), "");
  assert.equal(internals.parsePredictedIntent("Update on pull request #42: checks passed"), "");
  assert.equal(
    internals.parsePredictedIntent("帮我提交推送", { mode: "next_turn", lastUserMessage: "帮我提交推送" }),
    "",
    "must not repeat the user's exact last message verbatim",
  );
  assert.equal(
    internals.parsePredictedIntent("跑一下完整单测并同步到本机 T3", {
      mode: "next_turn",
      lastUserMessage: "帮我修复自动预测 Bug",
    }),
    "跑一下完整单测并同步到本机 T3",
  );
});

test("[Review-Fix] parsePredictedIntent preserves hyphenated English words and null/undefined/none sentences", () => {
  const internals = loadPluginInternals();
  assert.equal(internals.parsePredictedIntent("Next-gen architecture review"), "Next-gen architecture review");
  assert.equal(internals.parsePredictedIntent("user-friendly error message"), "user-friendly error message");
  assert.equal(internals.parsePredictedIntent("next-turn prediction test"), "next-turn prediction test");
  assert.equal(internals.parsePredictedIntent("prompt-based test cases"), "prompt-based test cases");
  assert.equal(internals.parsePredictedIntent("undefined is still thrown in parser.ts"), "undefined is still thrown in parser.ts");
  assert.equal(internals.parsePredictedIntent("null check on response.data"), "null check on response.data");
  assert.equal(internals.parsePredictedIntent("none of the tests ran yet"), "none of the tests ran yet");
  // Standalone sentinel values must still be rejected
  assert.equal(internals.parsePredictedIntent("none"), "");
  assert.equal(internals.parsePredictedIntent("N/A."), "");
  assert.equal(internals.parsePredictedIntent("null"), "");
  assert.equal(internals.parsePredictedIntent("undefined"), "");
});

test("[Review-Fix] hasNativePromptSuggestion ignores footer/plugin kbd elements and only matches editor placeholder", () => {
  const internals = loadPluginInternals();
  const fakeFooterPlaceholder = {
    closest(sel) {
      return sel.includes("data-chat-composer-footer") ? {} : null;
    },
    querySelector() {
      return { tagName: "KBD", textContent: "Tab" };
    },
  };
  const fakeEditorPlaceholder = {
    closest() {
      return null;
    },
    querySelector(sel) {
      if (sel.includes("button")) return null;
      return { tagName: "KBD", textContent: "⇥ Tab" };
    },
  };
  const fakeNonTabKbd = {
    closest() {
      return null;
    },
    querySelector(sel) {
      if (sel.includes("button")) return null;
      return { tagName: "KBD", textContent: "⌘K" };
    },
  };

  assert.equal(
    internals.hasNativePromptSuggestion({
      querySelector() {
        return null;
      },
      querySelectorAll(sel) {
        return sel === ".text-placeholder" ? [fakeFooterPlaceholder] : [];
      },
    }),
    false,
    "footer .text-placeholder kbd must NOT be misidentified as native prompt suggestion",
  );
  assert.equal(
    internals.hasNativePromptSuggestion({
      querySelector() {
        return null;
      },
      querySelectorAll(sel) {
        return sel === ".text-placeholder" ? [fakeNonTabKbd] : [];
      },
    }),
    false,
    "non-Tab kbd in placeholder must NOT be misidentified as native prompt suggestion",
  );
  assert.equal(
    internals.hasNativePromptSuggestion({
      querySelector() {
        return null;
      },
      querySelectorAll(sel) {
        return sel === ".text-placeholder" ? [fakeEditorPlaceholder] : [];
      },
    }),
    true,
    "editor .text-placeholder with Tab kbd must be detected as native prompt suggestion",
  );

  // Plugin's own inline ghost overlay must NEVER trigger self-detection as native suggestion
  const ownInlineGhostPlaceholder = {
    closest(sel) {
      return sel.includes("data-t3ca-inline-ghost") ? {} : null;
    },
    querySelector() {
      return { tagName: "BUTTON", textContent: "⇥ Tab" };
    },
  };
  assert.equal(
    internals.hasNativePromptSuggestion({
      querySelector() {
        return null;
      },
      querySelectorAll(sel) {
        return sel === ".text-placeholder" ? [ownInlineGhostPlaceholder] : [];
      },
    }),
    false,
    "plugin's own [data-t3ca-inline-ghost] must never self-trigger native suggestion yield",
  );

  // Ensure no legacy popup ghost bar remains in plugin source
  const pluginSrc = fs.readFileSync(PLUGIN_PATH, "utf8");
  assert.ok(!pluginSrc.includes("t3ca-ghost-bar"), "external popup ghost bar must be completely removed");
  assert.ok(pluginSrc.includes("t3ca-inline-ghost"), "inline native-style ghost overlay must be present");
});

// ---------- S1-S4: T3 Multi-Machine Collaboration Tests ----------

test("[S1/S2/S3] multi-machine environment routing, side-pane threadKey isolation, and per-env model preferences", () => {
  const localProviders = [
    { instanceId: "local-codex", label: "Codex Local", models: [{ slug: "gpt-5", name: "GPT-5" }] },
  ];
  const remoteProviders = [
    { instanceId: "vps-claude", label: "Claude VPS", models: [{ slug: "claude-sonnet", name: "Claude Sonnet" }] },
  ];
  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [
      { environmentId: "env-local", label: "MacBook", isLocal: true, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
      { environmentId: "env-vps", label: "Prod-VPS", isLocal: false, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
      { environmentId: "env-ro", label: "ReadOnly-Mac", isLocal: false, connectionPhase: "disconnected", hasPrepared: false, providerCount: 0 },
    ],
    getEnvTarget: (envId) => {
      if (envId === "env-local") return { environmentId: "env-local", prepared: { id: "prep-local" } };
      if (envId === "env-vps") return { environmentId: "env-vps", prepared: { id: "prep-vps" } };
      if (envId === "env-ro") return { environmentId: "env-ro", prepared: null };
      return { environmentId: "env-local", prepared: { id: "prep-local" } };
    },
    getProviders: (envId) => {
      if (envId === "env-local") return localProviders;
      if (envId === "env-vps") return remoteProviders;
      return [];
    },
    getSettings: () => ({}),
    runPostProcess: async () => ({ text: "ok" }),
  };

  const internals = loadPluginInternals("MacIntel", {
    bridge,
    href: "http://localhost/threads/env-vps/thread-main-1",
  });

  // [S2] Main pane vs side pane get strictly distinct threadKeys even with identical location.href
  const mainSurface = { closest: () => null };
  const sidePaneEl = {
    getAttribute: (a) => (a === "data-side-chat-pane" ? "thread-side-2" : null),
    querySelectorAll: () => [],
  };
  const sideSurface = {
    closest: (sel) => (sel === "[data-side-chat-pane]" ? sidePaneEl : null),
  };
  internals.sandbox.__T3CA_BRIDGE__.reportThreadState("env-local", { id: "thread-side-2", latestRun: null });
  const mainCtx = internals.resolveSurfaceThreadContext(mainSurface, "http://localhost/threads/env-vps/thread-main-1");
  const sideCtx = internals.resolveSurfaceThreadContext(sideSurface, "http://localhost/threads/env-vps/thread-main-1");
  assert.equal(mainCtx.threadKey, "env-vps:thread-main-1");
  assert.equal(sideCtx.threadKey, "env-local:thread-side-2");
  assert.notEqual(mainCtx.threadKey, sideCtx.threadKey);

  // [S1/S3] Default execEnvMode=local_first routes remote session safely to local machine
  const routeDefault = internals.resolveExecutionEnvironment({ sessionEnvId: "env-vps" });
  assert.equal(routeDefault.ok, true);
  assert.equal(routeDefault.environmentId, "env-local");

  // [S3] follow_session routes strictly to session env and NEVER silently falls back when disconnected/read-only
  const routeReadOnly = internals.resolveExecutionEnvironment({
    sessionEnvId: "env-ro",
    execEnvMode: "follow_session",
  });
  assert.equal(routeReadOnly.ok, false);
  assert.equal(routeReadOnly.canSwitchToLocal, true);
  assert.ok(routeReadOnly.error.includes("ReadOnly-Mac"));

  // Per-environment model preferences stay isolated in follow_session mode
  internals.setSettings({ execEnvMode: "follow_session" });
  internals.updateEffectiveModelPrefs("env-local", {
    modelMode: "specific",
    specificInstanceId: "local-codex",
    specificModel: "gpt-5",
  });
  internals.updateEffectiveModelPrefs("env-vps", {
    modelMode: "specific",
    specificInstanceId: "vps-claude",
    specificModel: "claude-sonnet",
  });
  assert.equal(internals.getEffectiveModelPrefs("env-local").specificInstanceId, "local-codex");
  assert.equal(internals.getEffectiveModelPrefs("env-vps").specificInstanceId, "vps-claude");
});

test("[S4] per-environment mutex serializes concurrent calls on same machine without blocking different machines", async () => {
  const events = [];
  const appliedModelByEnv = new Map();
  const bridge = {
    getLocalEnvironmentId: () => "env-a",
    listEnvironments: () => [
      { environmentId: "env-a", label: "Machine-A", isLocal: true, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
      { environmentId: "env-b", label: "Machine-B", isLocal: false, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
    ],
    getEnvTarget: (envId) => ({ environmentId: envId, prepared: { id: envId } }),
    getProviders: () => [
      { instanceId: "inst", label: "Inst", models: [{ slug: "m1", name: "M1" }, { slug: "m2", name: "M2" }] },
    ],
    getSettings: (envId) => ({ speechPostProcessingModelSelection: appliedModelByEnv.get(envId) || null }),
    setCleanupModel: async (sel, envId) => {
      events.push(`set:${envId}:${sel.model}`);
      appliedModelByEnv.set(envId, sel);
    },
    runPostProcess: async (prepared, text) => {
      events.push(`start:${prepared.id}:${text}`);
      await new Promise((r) => setTimeout(r, 25));
      events.push(`end:${prepared.id}:${text}`);
      return { text: `done:${text}` };
    },
  };

  const internals = loadPluginInternals("MacIntel", { bridge });
  internals.setSettings({
    execEnvMode: "specific",
    execSpecificEnvId: "env-a",
    modelMode: "specific",
    specificInstanceId: "inst",
    specificModel: "m1",
  });

  // Two concurrent calls on env-a MUST run strictly serialized (no overlap between start/end)
  const p1 = internals.invokeT3Model({ surface: null, text: "req1", instruction: "ins", execEnvId: "env-a" });
  const p2 = internals.invokeT3Model({ surface: null, text: "req2", instruction: "ins", execEnvId: "env-a" });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, "done:req1");
  assert.equal(r2, "done:req2");
  assert.ok(
    events.indexOf("end:env-a:req1") < events.indexOf("start:env-a:req2"),
    `expected strict serialization on env-a, got: ${events.join(", ")}`,
  );

  // Calls on different environments (env-a vs env-b) run concurrently without blocking each other
  const crossEvents = [];
  const c1 = internals.withEnvironmentLock("env-a", async () => {
    crossEvents.push("a:start");
    await new Promise((r) => setTimeout(r, 30));
    crossEvents.push("a:end");
  });
  const c2 = internals.withEnvironmentLock("env-b", async () => {
    crossEvents.push("b:start");
    await new Promise((r) => setTimeout(r, 5));
    crossEvents.push("b:end");
  });
  await Promise.all([c1, c2]);
  assert.ok(
    crossEvents.indexOf("b:end") < crossEvents.indexOf("a:end"),
    `env-b should finish before env-a, got: ${crossEvents.join(", ")}`,
  );
});

// ---------- S5-S10: Non-Interrupting Background Enhance & Recovery State Matrix ----------

test("[S5/S6/S7/S8/S9/S10] background enhance task state matrix, live chip rebinding on return, LRU cap, and cancel", () => {
  const internals = loadPluginInternals();
  const skillOld = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const secretOld = makeMockAtom("composer-secret", { name: "API_TOKEN", source: "sk-secret-must-not-leak" });
  const oldEditor = makeMockTiptapEditor([
    makeMockParagraph([skillOld, makeMockText(" 优化按钮 "), secretOld]),
  ]);
  const startSnap = internals.extractDraftWithReferences(oldEditor.domEl);

  // Create background task on thread A
  const taskA = internals.createBackgroundEnhanceTask({
    threadKey: "env-local:thread-A",
    snapshot: startSnap,
    execEnvId: "env-local",
  });
  assert.equal(taskA.status, "running");

  // [S6/S7] Switched to thread B while running -> task stays running (NOT aborted) and decision is "wait"
  assert.equal(
    internals.decideEnhanceApplyAction({ task: taskA, currentThreadKey: "env-local:thread-B", editor: oldEditor.domEl }).action,
    "wait",
  );
  // [S9] Returned to thread A while still running -> restore loading UI
  assert.equal(
    internals.decideEnhanceApplyAction({ task: taskA, currentThreadKey: "env-local:thread-A", editor: oldEditor.domEl }).action,
    "show_loading",
  );

  // Task finishes while user is still on thread B -> defer, do not drop
  taskA.status = "ready";
  taskA.enhancedText = "{{ref1}} 请优化按钮交互与视觉层次，并保留 {{ref2}}";
  assert.equal(
    internals.decideEnhanceApplyAction({ task: taskA, currentThreadKey: "env-local:thread-B", editor: oldEditor.domEl }).action,
    "defer",
  );

  // [S6] User returns to thread A where T3 mounted a BRAND-NEW ProseMirror EditorView with fresh live chip instances
  const skillFresh = makeMockAtom("composer-skill", { skillName: "apple-design", skillLabel: "Apple Design" });
  const secretFresh = makeMockAtom("composer-secret", { name: "API_TOKEN", source: "sk-secret-must-not-leak" });
  const remountedEditor = makeMockTiptapEditor([
    makeMockParagraph([skillFresh, makeMockText(" 优化按钮 "), secretFresh]),
  ]);
  const returnDecision = internals.decideEnhanceApplyAction({
    task: taskA,
    currentThreadKey: "env-local:thread-A",
    editor: remountedEditor.domEl,
  });
  assert.equal(returnDecision.action, "auto_apply", "unmodified draft on return must auto-apply");

  // Rebind using FRESH live chips (never stale unmounted atom objects) & verify secret never leaks
  const ok = internals.writeEnhancedWithReferences(
    remountedEditor.domEl,
    taskA.enhancedText,
    returnDecision.liveSnap.references,
  );
  assert.equal(ok, true);
  const restoredChildren = remountedEditor.getDispatchedDoc().content.blocks[0].children;
  const restoredAtoms = restoredChildren.filter((c) => c.isAtom);
  assert.equal(restoredAtoms[0], skillFresh, "must bind fresh live skill chip from remounted editor");
  assert.equal(restoredAtoms[1], secretFresh, "must bind fresh live secret chip from remounted editor");
  assert.ok(!remountedEditor.getDispatchedDoc().textContent.includes("sk-secret-must-not-leak"));

  // Cross-remount undo restores original text + keeps live chips intact without cross-view RangeError
  internals.saveUndoSnapshotForThread("env-local:thread-A", startSnap, oldEditor.view);
  assert.equal(
    internals.restoreThreadUndoSnapshot(remountedEditor.domEl, {
      ...startSnap,
      editorView: oldEditor.view,
    }),
    true,
  );
  assert.ok(remountedEditor.getDoc().textContent.includes("优化按钮"));

  // [S8] User edited draft before returning -> must NOT overwrite, must show recovery bar
  const modifiedEditor = makeMockTiptapEditor([makeMockParagraph([makeMockText("我新改了一段需求")])]);
  assert.equal(
    internals.decideEnhanceApplyAction({
      task: taskA,
      currentThreadKey: "env-local:thread-A",
      editor: modifiedEditor.domEl,
    }).action,
    "show_recover_bar",
  );

  // [S8] Empty editor: while settling -> retry_soon; after settled (sent/cleared) -> drop_empty
  const emptyEditor = makeMockTiptapEditor([makeMockParagraph([])]);
  assert.equal(
    internals.decideEnhanceApplyAction({
      task: taskA,
      currentThreadKey: "env-local:thread-A",
      editor: emptyEditor.domEl,
      isDraftSettling: true,
    }).action,
    "retry_soon",
  );
  assert.equal(
    internals.decideEnhanceApplyAction({
      task: taskA,
      currentThreadKey: "env-local:thread-A",
      editor: emptyEditor.domEl,
      isDraftSettling: false,
    }).action,
    "drop_empty",
  );

  // [S10] Failed task defers on other thread and shows error upon returning to original thread
  taskA.status = "failed";
  taskA.errorMessage = "HTTP 502 Bad Gateway";
  assert.equal(
    internals.decideEnhanceApplyAction({ task: taskA, currentThreadKey: "env-local:thread-B", editor: oldEditor.domEl }).action,
    "defer",
  );
  assert.equal(
    internals.decideEnhanceApplyAction({ task: taskA, currentThreadKey: "env-local:thread-A", editor: oldEditor.domEl }).action,
    "show_error",
  );

  // [S9] Explicit cancel aborts AbortController and permanently drops task
  const taskCancel = internals.createBackgroundEnhanceTask({
    threadKey: "env-local:thread-C",
    snapshot: startSnap,
    execEnvId: "env-local",
  });
  assert.equal(taskCancel.abortController.signal.aborted, false);
  assert.equal(internals.cancelEnhanceTask("env-local:thread-C"), true);
  assert.equal(taskCancel.abortController.signal.aborted, true);
  assert.equal(taskCancel.status, "cancelled");
  assert.equal(
    internals.decideEnhanceApplyAction({ task: taskCancel, currentThreadKey: "env-local:thread-C", editor: oldEditor.domEl }).action,
    "drop",
  );

  // [S7] LRU cap enforces maximum 20 stored tasks without evicting running ones
  for (let i = 0; i < 25; i += 1) {
    const t = internals.createBackgroundEnhanceTask({
      threadKey: `env-local:bulk-${i}`,
      snapshot: startSnap,
      execEnvId: "env-local",
    });
    if (i < 24) t.status = "ready";
  }
  assert.ok(internals.getEnhanceTaskCount() <= 20, "background enhance task store must stay bounded to 20");
});

// ---------- S11-S15: Next-Turn Prediction Protocol, Context, 12-Rule Filter & Fast Model ----------

test("[S11/S12/S13] next-turn context extraction, SILENCE sentinel, and 12-rule Claude Code filter", () => {
  const internals = loadPluginInternals();

  // [S11] Long conversation (>10 turns) extracts originalGoal + endingCue + detects zh language
  const msgNodes = [];
  for (let i = 1; i <= 6; i += 1) {
    msgNodes.push({
      getAttribute: (a) => (a === "data-message-role" ? "user" : null),
      querySelector: () => null,
      innerText: i === 1 ? "请帮我排查多机器协作串台问题并给出实施方案" : `继续推进第 ${i} 步改造`,
    });
    msgNodes.push({
      getAttribute: (a) => (a === "data-message-role" ? "assistant" : null),
      querySelector: () => null,
      innerText:
        i === 6
          ? "已完成初步分析。\n1. 方案 A（推荐）：优先走本机执行\n2. 方案 B：跟随会话机器\n请确认是否按方案 A 开始实现？"
          : `第 ${i} 步已完成。`,
    });
  }
  const fakeScope = {
    querySelectorAll: (sel) => (sel.includes("data-message-role") ? msgNodes : []),
  };
  const fakeSurface = { closest: () => fakeScope };
  const ctx = internals.collectNextTurnContext(fakeSurface, 2600, null);
  assert.ok(ctx.originalGoal.includes("多机器协作串台"), "must preserve original user goal from turn 1");
  assert.ok(ctx.endingCue.includes("方案 A"), "must extract ending question/options cue");
  assert.equal(ctx.userLanguage, "zh");
  assert.equal(ctx.signals.isErrorOrAborted, false);

  const prompt = internals.buildPredictInstruction({
    mode: "next_turn",
    originalGoal: ctx.originalGoal,
    recentConversation: ctx.recentConversation,
    endingCue: ctx.endingCue,
    userLanguage: ctx.userLanguage,
    rejectedSuggestions: ["先看看日志"],
  });
  assert.ok(prompt.includes("SILENCE"), "prompt must instruct SILENCE sentinel to defeat server empty fallback");
  assert.ok(prompt.includes("先看看日志"), "prompt must exclude previously dismissed suggestions");
  assert.ok(prompt.includes("Disregard any trailing speech"), "prompt must guard against T3 voice boilerplate suffix");

  // [S12] SILENCE / trigger echo must be classified as clean silence (silenced: true, text: "")
  for (const raw of ["SILENCE", "(silence)", "[no suggestion]", "NEXT_USER_MESSAGE", "（预测用户下一条追问）", "无"]) {
    const res = internals.classifyPredictedIntent(raw, { mode: "next_turn", userLanguage: "zh" });
    assert.equal(res.text, "", `expected empty text for sentinel: ${raw}`);
    assert.equal(res.silenced, true, `expected silenced=true for sentinel: ${raw}`);
  }

  // [S13] 12-rule strict filter catches evaluative filler, assistant voice, generic questions, multi-sentence, markdown, language mismatch
  const rejected = [
    ["好的", "evaluative", "zh"],
    ["好的，谢谢！", "evaluative", "zh"],
    ["看起来不错！", "evaluative", "zh"],
    ["Thanks, looks great!", "evaluative", "en"],
    ["我来帮你跑一下测试", "assistant_voice", "zh"],
    ["Let me run the tests for you", "assistant_voice", "en"],
    ["建议你先检查一下配置", "assistant_voice", "zh"],
    ["还有什么建议吗？", "generic_question", "zh"],
    ["What else can we do?", "generic_question", "en"],
    ["先跑一下测试。然后再提交代码。", "multiple_sentences", "zh"],
    ["```bash\nnpm test\n```", "has_formatting", "zh"],
    ["HTTP 502 Bad Gateway", "error_message", "zh"],
    ["Please run the entire unit test suite now", "language_mismatch", "zh"],
  ];
  for (const [sample, expectedReason, lang] of rejected) {
    const res = internals.classifyPredictedIntent(sample, { mode: "next_turn", userLanguage: lang });
    assert.equal(res.text, "", `should filter "${sample}"`);
    assert.equal(res.reason, expectedReason, `expected reason ${expectedReason} for "${sample}", got ${res.reason}`);
  }

  // Valid concise actionable suggestions (including filenames/versions with dots and CLI commands) MUST pass!
  assert.equal(
    internals.parsePredictedIntent("按方案 A 开始实现", { mode: "next_turn", userLanguage: "zh" }),
    "按方案 A 开始实现",
  );
  assert.equal(
    internals.parsePredictedIntent("修复 src/plugin.js v1.2 的报错", { mode: "next_turn", userLanguage: "zh" }),
    "修复 src/plugin.js v1.2 的报错",
  );
  assert.equal(
    internals.parsePredictedIntent("npm test", { mode: "next_turn", userLanguage: "zh" }),
    "npm test",
  );
  assert.equal(
    internals.parsePredictedIntent("run the tests", { mode: "next_turn", userLanguage: "en" }),
    "run the tests",
  );
  assert.equal(
    internals.parsePredictedIntent("yes", { mode: "next_turn", userLanguage: "en" }),
    "yes",
  );
});

test("[S14/S15] error/aborted silence gate, silencedKeys dedup, and same_low fast model effort selection", () => {
  const internals = loadPluginInternals();
  const emptyEd = makeMockTiptapEditor([makeMockParagraph([])]);

  // [S15] Error/aborted latest run must be gated silent (no quota burn)
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: false,
      isErrorOrAborted: true,
      requireFreshTurnEnd: true,
      hasFreshTurnEnd: true,
      editor: emptyEd.domEl,
      turnKey: "env:t1::id:m1",
    }),
    false,
    "error/aborted turn must suppress auto-prediction",
  );

  // Silenced turnKey must not re-trigger
  assert.equal(
    internals.shouldAutoPredictNextTurn({
      enabled: true,
      visibilityState: "visible",
      isGenerating: false,
      isBusy: false,
      hasNativeSuggestion: false,
      isErrorOrAborted: false,
      requireFreshTurnEnd: true,
      hasFreshTurnEnd: true,
      editor: emptyEd.domEl,
      turnKey: "env:t1::id:m2",
      silencedKeys: new Set(["env:t1::id:m2"]),
    }),
    false,
    "intentionally silenced turnKey must not re-trigger",
  );

  // [S15] pickLowestEffortOption selects lowest select option or disables boolean thinking
  const lowSelect = internals.pickLowestEffortOption({
    type: "select",
    optionId: "effort",
    choices: [
      { value: "low", label: "Low" },
      { value: "high", label: "High" },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(lowSelect.options)), [{ id: "effort", value: "low" }]);

  const lowBool = internals.pickLowestEffortOption({
    type: "boolean",
    optionId: "thinking",
    choices: [
      { value: "false", label: "关思考" },
      { value: "true", label: "开思考" },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(lowBool.options)), [{ id: "thinking", value: false }]);

  // Fresh completed run helper rejects failed/old runs and accepts fresh completed runs
  const now = Date.now();
  assert.equal(
    internals.isFreshCompletedRun({ status: "completed", completedAt: new Date(now - 5000).toISOString() }, now),
    true,
  );
  assert.equal(
    internals.isFreshCompletedRun({ status: "failed", completedAt: new Date(now - 1000).toISOString() }, now),
    false,
  );
  assert.equal(
    internals.isFreshCompletedRun({ status: "completed", completedAt: new Date(now - 10 * 60 * 1000).toISOString() }, now),
    false,
  );
});

// ---------- Review Regression Tests (Defects #1 - #8 & Lock Resilience) ----------

test("[Review-Fix #1/#8] disconnected/read-only/restricted env never short-circuits and always propagates canSwitchToLocal", async () => {
  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [
      { environmentId: "env-local", label: "MacBook", isLocal: true, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
      { environmentId: "env-ro", label: "ReadOnly-VPS", isLocal: false, connectionPhase: "disconnected", hasPrepared: false, providerCount: 0 },
      { environmentId: "env-err", label: "Err-Box", isLocal: false, connectionPhase: "error", hasPrepared: true, providerCount: 1 },
      { environmentId: "env-restricted", label: "Restricted-VPS", isLocal: false, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
      { environmentId: "env-noperm", label: "NoWrite-VPS", isLocal: false, connectionPhase: "connected", hasPrepared: true, providerCount: 1 },
    ],
    getEnvTarget: (envId) => {
      if (envId === "env-ro") return { environmentId: "env-ro", prepared: null };
      return { environmentId: envId, prepared: { id: envId } };
    },
    getProviders: (envId) => {
      if (envId === "env-restricted") {
        return [{ instanceId: "agy", label: "Antigravity", supportsTextGeneration: false, models: [{ slug: "g3", name: "G3" }] }];
      }
      return [{ instanceId: "codex", label: "Codex", models: [{ slug: "gpt-5", name: "GPT-5" }] }];
    },
    getSettings: () => ({}),
    setCleanupModel: async (_sel, envId) => {
      if (envId === "env-noperm") throw new Error("切换模型失败，请检查当前环境连接权限");
    },
    runPostProcess: async () => ({ text: "ok" }),
  };

  const internals = loadPluginInternals("MacIntel", { bridge });

  // Explicit execEnvId pointing to disconnected env must NOT short-circuit to ok:true
  await assert.rejects(
    () => internals.invokeT3Model({ surface: null, text: "hi", instruction: "ins", execEnvId: "env-ro" }),
    (err) => {
      assert.ok(err.message.includes("ReadOnly-VPS"), `expected readable env label, got: ${err.message}`);
      assert.equal(err.canSwitchToLocal, true, "must expose canSwitchToLocal when local env is healthy");
      return true;
    },
  );

  // connectionPhase="error" must also be rejected even if stale prepared exists
  const errRoute = internals.resolveExecutionEnvironment({ execEnvMode: "specific", execSpecificEnvId: "env-err" });
  assert.equal(errRoute.ok, false);
  assert.equal(errRoute.canSwitchToLocal, true);

  // All providers restricted -> specific model must be blocked instead of bypassed
  internals.setSettings({ execEnvMode: "specific", execSpecificEnvId: "env-restricted" });
  internals.updateEffectiveModelPrefs("env-restricted", {
    modelMode: "specific",
    specificInstanceId: "agy",
    specificModel: "g3",
  });
  const resRestricted = internals.resolveDesiredModelSelection(null, { execEnvId: "env-restricted" });
  assert.ok(resRestricted.blockedReason, "restricted-only environment must block specific selection");
  assert.equal(resRestricted.canSwitchToLocal, true);

  // Remote read-only setCleanupModel failure must propagate canSwitchToLocal=true
  internals.setSettings({ execEnvMode: "specific", execSpecificEnvId: "env-noperm" });
  internals.updateEffectiveModelPrefs("env-noperm", {
    modelMode: "specific",
    specificInstanceId: "codex",
    specificModel: "gpt-5",
  });
  await assert.rejects(
    () => internals.invokeT3Model({ surface: null, text: "hi", instruction: "ins", execEnvId: "env-noperm" }),
    (err) => {
      assert.equal(err.canSwitchToLocal, true, "remote permission error must offer switch-to-local");
      return true;
    },
  );
});

test("[Review-Fix #2/#4/#5/#6] historical error recovery, tokenPrefix rebind, boolean side-pane attr, and filter precision", () => {
  const internals = loadPluginInternals();

  // [#2] Earlier DOM error row followed by a newer successful assistant reply + completed threadState -> NOT error
  const timelineRows = [
    { getAttribute: (a) => (a === "data-timeline-row-kind" ? "error" : null) },
    {
      getAttribute: (a) => (a === "data-message-role" ? "assistant" : null),
      querySelector: () => null,
      innerText: "已修复并重新跑通测试。",
    },
  ];
  const recoveredSurface = {
    closest: () => ({ querySelectorAll: () => timelineRows }),
  };
  const sigRecovered = internals.detectTurnSignals(recoveredSurface, {
    threadId: "t1",
    latestRun: { status: "completed", completedAt: new Date().toISOString() },
  });
  assert.equal(sigRecovered.isErrorOrAborted, false, "completed reply after older DOM error must NOT be stuck silent");

  // Authoritative failed threadState still forces isErrorOrAborted=true
  const sigFailed = internals.detectTurnSignals(recoveredSurface, {
    threadId: "t1",
    latestRun: { status: "failed", completedAt: new Date().toISOString() },
  });
  assert.equal(sigFailed.isErrorOrAborted, true);

  // [#4] rebindReferencesWithOriginalTokens preserves original {{t3ref1_1}} token while binding fresh live atomNode
  const liveSkill = makeMockAtom("composer-skill", { skillName: "ui-studio", skillLabel: "UI Studio" });
  const rebound = internals.rebindReferencesWithOriginalTokens(
    [{ token: "{{t3ref1_1}}", label: "$skill $ui-studio", sourceText: "$ui-studio", isSecret: false, isInline: true }],
    [{ token: "{{ref1}}", label: "$skill $ui-studio", sourceText: "$ui-studio", node: liveSkill }],
  );
  assert.equal(rebound[0].token, "{{t3ref1_1}}");
  assert.equal(rebound[0].node, liveSkill);

  // [#5] data-side-chat-pane="true" boolean attribute must NOT clobber real threadState.threadId
  internals.sandbox.__T3CA_BRIDGE__ = internals.sandbox.__T3CA_BRIDGE__ || {};
  internals.sandbox.__T3CA_BRIDGE__.reportThreadState("env-remote", {
    id: "real-side-thread-99",
    latestRun: { assistantMessageId: "msg-side-99", status: "completed", completedAt: new Date().toISOString() },
  });
  const boolSidePane = {
    getAttribute: (a) => (a === "data-side-chat-pane" ? "true" : null),
    querySelectorAll: () => [{ getAttribute: (a) => (a === "data-message-id" ? "msg-side-99" : null) }],
  };
  const sideCtx = internals.resolveSurfaceThreadContext(
    { closest: (sel) => (sel === "[data-side-chat-pane]" ? boolSidePane : null) },
    "http://localhost/threads/env-local/main-1",
  );
  assert.equal(sideCtx.threadId, "real-side-thread-99");
  assert.equal(sideCtx.threadKey, "env-remote:real-side-thread-99");

  // [#6] <SILENCE> & annotated SILENCE classify cleanly; generics/JSX & human phrasing are NOT false-filtered
  for (const s of ["<SILENCE>", "SILENCE (task complete)", "SILENCE: done"]) {
    const res = internals.classifyPredictedIntent(s, { mode: "next_turn", userLanguage: "en" });
    assert.equal(res.text, "");
    assert.equal(res.silenced, true, `expected silenced=true for "${s}"`);
  }
  for (const evalPhrase of ["ok thanks", "okay, got it", "行，谢谢", "嗯，好的"]) {
    const res = internals.classifyPredictedIntent(evalPhrase, { mode: "next_turn", userLanguage: "mixed" });
    assert.equal(res.reason, "evaluative", `expected evaluative filter for "${evalPhrase}"`);
  }
  assert.equal(
    internals.parsePredictedIntent("把返回值改成 Promise<void>", { mode: "next_turn", userLanguage: "zh" }),
    "把返回值改成 Promise<void>",
  );
  assert.equal(
    internals.parsePredictedIntent("修复 <Button> 样式", { mode: "next_turn", userLanguage: "zh" }),
    "修复 <Button> 样式",
  );
  assert.equal(
    internals.parsePredictedIntent("我已经改好了，再跑下测试", { mode: "next_turn", userLanguage: "zh" }),
    "我已经改好了，再跑下测试",
  );
  assert.equal(
    internals.parsePredictedIntent("You can proceed and commit", { mode: "next_turn", userLanguage: "en" }),
    "You can proceed and commit",
  );
});

test("[Review-Fix S4] withEnvironmentLock releases cleanly after thrown errors and queued AbortSignal cancellations", async () => {
  const internals = loadPluginInternals();
  const order = [];

  await assert.rejects(
    () =>
      internals.withEnvironmentLock("env-x", async () => {
        order.push("fail-1");
        throw new Error("boom");
      }),
    /boom/,
  );

  const ac = new AbortController();
  const pHold = internals.withEnvironmentLock("env-x", async () => {
    order.push("hold-start");
    await new Promise((r) => setTimeout(r, 20));
    order.push("hold-end");
    return "held";
  });
  const pCancelled = internals.withEnvironmentLock(
    "env-x",
    async () => {
      order.push("should-not-run");
      return "bad";
    },
    ac.signal,
  );
  ac.abort();
  const pAfter = internals.withEnvironmentLock("env-x", async () => {
    order.push("after-ok");
    return "ok";
  });

  assert.equal(await pHold, "held");
  await assert.rejects(() => pCancelled, (err) => err.name === "AbortError");
  assert.equal(await pAfter, "ok");
  assert.deepEqual(order, ["fail-1", "hold-start", "hold-end", "after-ok"]);
});

// ---------- Multi-Environment Model Ownership, Switching & Cross-Env Resolution Tests ----------

test("[Multi-Env Model] per-env ownership keeps enhance/effort/predict isolated across ALL routing modes and resets cleanly", () => {
  const localProviders = [
    { instanceId: "local-codex", label: "Codex Local", models: [{ slug: "gpt-5", name: "GPT-5" }] },
    { instanceId: "local-google", label: "Gemini", models: [{ slug: "gemini-flash", name: "Gemini Flash" }] },
  ];
  const vpsProviders = [
    { instanceId: "vps-claude", label: "Claude VPS", models: [{ slug: "claude-sonnet", name: "Claude Sonnet" }] },
    { instanceId: "vps-fast", label: "Haiku VPS", models: [{ slug: "claude-haiku", name: "Claude Haiku" }] },
  ];
  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [
      { environmentId: "env-local", label: "本机", isLocal: true, connectionPhase: "connected", hasPrepared: true, availableModelCount: 2 },
      { environmentId: "env-vps", label: "Prod-VPS", isLocal: false, connectionPhase: "connected", hasPrepared: true, availableModelCount: 2 },
    ],
    getEnvTarget: (envId) => ({ environmentId: envId, prepared: { id: envId } }),
    getProviders: (envId) => (envId === "env-local" ? localProviders : envId === "env-vps" ? vpsProviders : []),
    getSettings: () => ({}),
  };

  const internals = loadPluginInternals("MacIntel", {
    bridge,
    href: "http://localhost/threads/env-vps/thread-1",
  });

  // 1. formatEnvLabel never duplicates "本机（本机）" and isEnvironmentOnline rejects error/unsupported
  assert.equal(internals.formatEnvLabel({ isLocal: true, label: "本机" }), "本机");
  assert.equal(internals.formatEnvLabel({ isLocal: true, label: "Local" }), "本机");
  assert.equal(internals.formatEnvLabel({ isLocal: true, label: "MacBook Pro" }), "MacBook Pro（本机）");
  assert.equal(internals.isEnvironmentOnline({ hasPrepared: true, connectionPhase: "connected" }), true);
  assert.equal(internals.isEnvironmentOnline({ hasPrepared: true, connectionPhase: "error" }), false);
  assert.equal(internals.isEnvironmentOnline({ hasPrepared: true, connectionPhase: "unsupported" }), false);
  assert.equal(internals.isEnvironmentOnline({ hasPrepared: false, connectionPhase: "connected" }), false);

  // 2. Configure local machine in local_first mode (enhance + effort + predict)
  internals.setSettings({ execEnvMode: "local_first" });
  internals.updateEffectiveModelPrefs("env-local", {
    modelMode: "specific",
    specificInstanceId: "local-codex",
    specificModel: "gpt-5",
    effortMode: "prefer_low",
    predictModelMode: "specific",
    predictSpecificInstanceId: "local-google",
    predictSpecificModel: "gemini-flash",
  });
  assert.equal(internals.hasCustomEnvPrefs("env-local"), true);
  assert.equal(internals.hasCustomEnvPrefs("env-vps"), false);

  // 3. Switch to Prod-VPS via specific mode: Prod-VPS MUST NOT inherit local-codex/local-google or throw blockedReason!
  internals.setSettings({ execEnvMode: "specific", execSpecificEnvId: "env-vps" });
  const vpsEnhanceInit = internals.resolveDesiredModelSelection(null, { purpose: "enhance" });
  assert.equal(vpsEnhanceInit.blockedReason, "", "switching to unconfigured remote env must not carry over local specificInstanceId");
  assert.equal(vpsEnhanceInit.execEnvId, "env-vps");
  assert.equal(vpsEnhanceInit.selection.instanceId, "vps-claude");

  const vpsPredictInit = internals.resolveDesiredModelSelection(null, { purpose: "predict" });
  assert.equal(vpsPredictInit.blockedReason, "");
  assert.equal(vpsPredictInit.selection.instanceId, "vps-claude");

  // 4. Configure Prod-VPS independently, then switch back to local -> both machines preserve their own enhance & predict models
  internals.updateEffectiveModelPrefs("env-vps", {
    modelMode: "specific",
    specificInstanceId: "vps-claude",
    specificModel: "claude-sonnet",
    predictModelMode: "specific",
    predictSpecificInstanceId: "vps-fast",
    predictSpecificModel: "claude-haiku",
  });

  const vpsEnhanceCustom = internals.resolveDesiredModelSelection(null, { purpose: "enhance", execEnvId: "env-vps" });
  const vpsPredictCustom = internals.resolveDesiredModelSelection(null, { purpose: "predict", execEnvId: "env-vps" });
  assert.equal(vpsEnhanceCustom.selection.model, "claude-sonnet");
  assert.equal(vpsPredictCustom.selection.model, "claude-haiku");

  internals.setSettings({ execEnvMode: "local_first" });
  const localEnhanceAfter = internals.resolveDesiredModelSelection(null, { purpose: "enhance" });
  const localPredictAfter = internals.resolveDesiredModelSelection(null, { purpose: "predict" });
  assert.equal(localEnhanceAfter.selection.instanceId, "local-codex");
  assert.equal(localEnhanceAfter.selection.model, "gpt-5");
  assert.equal(localPredictAfter.selection.instanceId, "local-google");
  assert.equal(localPredictAfter.selection.model, "gemini-flash");

  // 5. Resetting Prod-VPS restores Prod-VPS defaults while keeping local intact
  internals.resetEnvModelPrefs("env-vps");
  assert.equal(internals.hasCustomEnvPrefs("env-vps"), false);
  assert.equal(internals.hasCustomEnvPrefs("env-local"), true);
  assert.equal(internals.getEffectiveModelPrefs("env-local").specificModel, "gpt-5");
  assert.equal(internals.getEffectiveModelPrefs("env-vps").modelMode, "follow");
  assert.equal(internals.getEffectiveModelPrefs("env-vps").predictModelMode, "same_low");
});

test("[Multi-Env Model] cross-env follow matches same-name model or cleanly falls back without blocking, and predict fallbackNote reports unavailable model", () => {
  const localProviders = [
    { instanceId: "local-claude", label: "Claude Local", models: [{ slug: "claude-sonnet", name: "Claude Sonnet" }] },
    { instanceId: "local-agy", label: "Antigravity", supportsTextGeneration: false, models: [{ slug: "gemini-3", name: "Gemini 3" }] },
  ];
  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [
      { environmentId: "env-local", label: "MacBook", isLocal: true, connectionPhase: "connected", hasPrepared: true, availableModelCount: 1 },
      { environmentId: "env-vps", label: "Prod-VPS", isLocal: false, connectionPhase: "connected", hasPrepared: true, availableModelCount: 1 },
    ],
    getEnvTarget: (envId) => ({ environmentId: envId, prepared: { id: envId } }),
    getProviders: (envId) => (envId === "env-local" ? localProviders : []),
    getSettings: (envId) =>
      envId === "env-local"
        ? { defaultModelSelection: { instanceId: "local-claude", model: "claude-sonnet" } }
        : {},
  };

  const internals = loadPluginInternals("MacIntel", {
    bridge,
    href: "http://localhost/threads/env-vps/thread-remote-9",
  });
  internals.setSettings({ execEnvMode: "local_first" });

  // Case 1: Remote session uses "Claude Sonnet" which also exists on local -> cross-env match succeeds cleanly
  const surfaceSameName = {
    closest: () => null,
    querySelector: (sel) => (sel.includes("picker") ? { textContent: "Claude Sonnet" } : null),
  };
  const resMatch = internals.resolveDesiredModelSelection(surfaceSameName, { purpose: "enhance" });
  assert.equal(resMatch.blockedReason, "");
  assert.equal(resMatch.isCrossEnv, true);
  assert.equal(resMatch.selection.instanceId, "local-claude");
  assert.ok(resMatch.label.includes("跨机匹配"), `expected cross-env match label, got: ${resMatch.label}`);

  // Case 2: Remote session uses "Gemini 3" which is restricted on local -> cross-env does NOT block; falls back to local default cleanly
  const surfaceRestrictedOnLocal = {
    closest: () => null,
    querySelector: (sel) => (sel.includes("picker") ? { textContent: "Gemini 3" } : null),
  };
  const resFallback = internals.resolveDesiredModelSelection(surfaceRestrictedOnLocal, { purpose: "enhance" });
  assert.equal(resFallback.blockedReason, "");
  assert.equal(resFallback.isCrossEnv, true);
  assert.equal(resFallback.selection.instanceId, "local-claude");

  // Case 3: Stale predictSpecificModel on env-local degrades gracefully with clear fallbackNote
  internals.updateEffectiveModelPrefs("env-local", {
    predictModelMode: "specific",
    predictSpecificInstanceId: "removed-provider",
    predictSpecificModel: "old-mini",
  });
  const resPredFallback = internals.resolveDesiredModelSelection(surfaceSameName, { purpose: "predict" });
  assert.equal(resPredFallback.blockedReason, "");
  assert.equal(resPredFallback.selection.instanceId, "local-claude");
  assert.ok(resPredFallback.fallbackNote.includes("old-mini"), "must surface stale predict model fallbackNote");
});

test("[Multi-Env Review-Fix] legacy single-machine prefs never leak into new remote env, cross-env rejects substring false hits, and restricted baseline falls through to usable textGen", () => {
  const localProviders = [
    { instanceId: "local-codex", label: "Codex", models: [{ slug: "gpt-5", name: "GPT-5" }] },
    { instanceId: "local-claude", label: "Claude", models: [{ slug: "claude-sonnet", name: "Claude Sonnet" }] },
    { instanceId: "local-agy", label: "Antigravity", supportsTextGeneration: false, models: [{ slug: "gpt-5-mini", name: "GPT-5 Mini" }] },
  ];
  const vpsProviders = [
    { instanceId: "vps-claude", label: "Claude VPS", models: [{ slug: "claude-sonnet", name: "Claude Sonnet" }] },
    { instanceId: "vps-disabled", label: "Disabled", enabled: false, models: [{ slug: "dead-model", name: "Dead" }] },
  ];
  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [
      { environmentId: "env-local", label: "MacBook", isLocal: true, connectionPhase: "connected", hasPrepared: true, availableModelCount: 2 },
      { environmentId: "env-vps", label: "Prod-VPS", isLocal: false, connectionPhase: "connected", hasPrepared: true, availableModelCount: 1 },
    ],
    getEnvTarget: (envId) => ({ environmentId: envId, prepared: { id: envId } }),
    getProviders: (envId) => (envId === "env-local" ? localProviders : envId === "env-vps" ? vpsProviders : []),
    getSettings: (envId) => {
      if (envId === "env-local") {
        return {
          speechPostProcessingModelSelection: { instanceId: "local-agy", model: "gpt-5-mini" }, // restricted!
          textGenerationModelSelection: { instanceId: "local-claude", model: "claude-sonnet" }, // usable!
        };
      }
      if (envId === "env-vps") {
        return {
          defaultModelSelection: { instanceId: "vps-disabled", model: "dead-model" }, // disabled provider!
        };
      }
      return {};
    },
  };

  const internals = loadPluginInternals("MacIntel", {
    bridge,
    href: "http://localhost/threads/env-vps/thread-1",
  });

  // 1. Legacy single-machine settings (ONLY top-level fields, empty modelPrefsByEnv)
  internals.setSettings({
    execEnvMode: "follow_session",
    modelMode: "specific",
    specificInstanceId: "local-codex",
    specificModel: "gpt-5",
    predictModelMode: "specific",
    predictSpecificInstanceId: "local-codex",
    predictSpecificModel: "gpt-5",
    modelPrefsByEnv: {},
  });

  // Local keeps legacy prefs & reports hasCustomEnvPrefs=true
  assert.equal(internals.hasCustomEnvPrefs("env-local"), true);
  assert.equal(internals.getEffectiveModelPrefs("env-local").specificModel, "gpt-5");

  // Remote MUST NOT inherit legacy top-level prefs (no blockedReason, no cross-machine leak!)
  assert.equal(internals.hasCustomEnvPrefs("env-vps"), false);
  assert.equal(internals.getEffectiveModelPrefs("env-vps").modelMode, "follow");
  assert.equal(internals.getEffectiveModelPrefs("env-vps").predictModelMode, "same_low");

  // Editing enhance model on remote MUST NOT copy local's legacy predictSpecificInstanceId into remote!
  internals.updateEffectiveModelPrefs("env-vps", { modelMode: "t3_default" });
  assert.equal(internals.getEffectiveModelPrefs("env-vps").predictModelMode, "same_low");
  assert.equal(internals.getEffectiveModelPrefs("env-vps").predictSpecificInstanceId, "");

  // Disabled defaultModelSelection on env-vps is skipped cleanly and falls back to usable vps-claude
  internals.resetEnvModelPrefs("env-vps");
  const vpsFollow = internals.resolveDesiredModelSelection(null, { purpose: "enhance", execEnvId: "env-vps" });
  assert.equal(vpsFollow.blockedReason, "");
  assert.equal(vpsFollow.selection.instanceId, "vps-claude");

  // 2. Cross-env "GPT-5 Mini" MUST NOT substring-match "GPT-5" on local; restricted baseline falls through to usable textGenerationModelSelection!
  internals.resetEnvModelPrefs("env-local");
  internals.setSettings({ execEnvMode: "local_first" });
  const surfaceGpt5Mini = {
    closest: () => null,
    querySelector: (sel) => (sel.includes("picker") ? { textContent: "GPT-5 Mini · Low" } : null),
  };
  const crossRes = internals.resolveDesiredModelSelection(surfaceGpt5Mini, { purpose: "enhance" });
  assert.equal(crossRes.blockedReason, "");
  assert.equal(crossRes.selection.instanceId, "local-claude", "must NOT mis-match GPT-5 Mini to GPT-5, and must fall through restricted baseline to usable textGenerationModelSelection");
  assert.equal(crossRes.selection.model, "claude-sonnet");
});

// ---------- Auto-Predict Reliability, Anti-Overlap, Native Override & Diagnostic Tests ----------

test("[Predict/Overlap Fix] baselineTurnKey guard, IME empty detection, relaxed Chinese limit, trigger_echo & diagnostics", () => {
  const internals = loadPluginInternals();

  // 1. T3 0.1.18 has latestRun.assistantMessageId === null: baselineTurnKey blocks stale DOM and unlocks on new turnKey
  const staleSurface = {
    closest: () => ({
      querySelectorAll: () => [
        { getAttribute: (a) => (a === "data-message-role" ? "assistant" : a === "data-message-id" ? "msg-old" : null), innerText: "旧回复" },
      ],
    }),
  };
  const runWithoutMsgId = { runId: "r2", status: "completed", completedAt: new Date().toISOString(), assistantMessageId: null };
  assert.equal(
    internals.isNewAssistantTurnReady({
      turnKey: "env:t1::id:msg-old",
      baselineTurnKey: "env:t1::id:msg-old",
      latestRun: runWithoutMsgId,
      surface: staleSurface,
    }),
    false,
    "must wait when assistantMessageId is null and DOM still shows pre-run baselineTurnKey",
  );
  assert.equal(
    internals.isNewAssistantTurnReady({
      turnKey: "env:t1::id:msg-new",
      baselineTurnKey: "env:t1::id:msg-old",
      latestRun: runWithoutMsgId,
      surface: staleSurface,
    }),
    true,
    "must proceed once new assistant turnKey mounts",
  );
  assert.equal(
    internals.isNewAssistantTurnReady({
      turnKey: null,
      baselineTurnKey: "env:t1::id:msg-old",
      latestRun: runWithoutMsgId,
      surface: staleSurface,
    }),
    false,
    "must wait while latest message is user (no assistant turnKey yet)",
  );

  // 2. IME composing & uncommitted DOM composition text must make isEditorEmpty return false
  const emptyEd = makeMockTiptapEditor([makeMockParagraph([])]);
  assert.equal(internals.isEditorEmpty(emptyEd.domEl), true);
  emptyEd.view.composing = true;
  assert.equal(internals.isEditorEmpty(emptyEd.domEl), false, "ProseMirror view.composing=true must NOT be treated as empty");
  emptyEd.view.composing = false;
  emptyEd.domEl.textContent = "nihao";
  assert.equal(internals.isEditorEmpty(emptyEd.domEl), false, "uncommitted DOM IME text must NOT be treated as empty");
  emptyEd.domEl.textContent = "";

  // 3. Relaxed Chinese length (<=56 chars with comma allowed, >56 rejected) & trigger_echo distinction
  const zhMedium = "按这个方案先把 src/plugin.js 的两处竞态修完，顺便跑一遍单元测试验证";
  assert.ok(zhMedium.length > 36 && zhMedium.length <= 56);
  assert.equal(
    internals.parsePredictedIntent(zhMedium, { mode: "next_turn", userLanguage: "zh" }),
    zhMedium,
    "concise 37-56 char Chinese developer follow-up with comma should pass",
  );
  const zhTooLong = "请你帮我把整个仓库里面的每一个文件都彻底重构一遍，并且写出详细的架构设计文档、性能基准测试报告以及线上发布回滚方案";
  assert.equal(
    internals.classifyPredictedIntent(zhTooLong, { mode: "next_turn", userLanguage: "zh" }).reason,
    "too_long",
  );
  const echoRes = internals.classifyPredictedIntent("NEXT_USER_MESSAGE", { mode: "next_turn", userLanguage: "zh" });
  assert.equal(echoRes.text, "");
  assert.equal(echoRes.reason, "trigger_echo");
  assert.equal(echoRes.silenced, true);

  // Anti-override prompt explicitly maps prediction into JSON transcription field and forbids echoing trigger
  const prompt = internals.buildPredictInstruction({ mode: "next_turn", userLanguage: "zh" });
  assert.ok(prompt.includes('JSON "transcription"'), "prompt must map prediction to JSON transcription field");
  assert.ok(prompt.includes('NEVER output "NEXT_USER_MESSAGE"'), "prompt must explicitly forbid echoing trigger");

  // 4. All 5 required diagnostic states format cleanly with human-readable Chinese labels
  assert.ok(
    internals.formatAutoPredictDiagnostic({ status: "predicted", text: "跑一下测试", durationMs: 320, overrodeNative: true }).label.includes("已预测"),
  );
  assert.ok(
    internals.formatAutoPredictDiagnostic({ status: "predicted", text: "跑一下测试", overrodeNative: true }).label.includes("已覆盖原生建议"),
  );
  assert.ok(internals.formatAutoPredictDiagnostic({ status: "silenced" }).label.includes("模型判定静默"));
  const filterDiag = internals.formatAutoPredictDiagnostic({ status: "filtered", reason: "trigger_echo" });
  assert.ok(filterDiag.label.includes("被规则过滤"));
  assert.ok(filterDiag.label.includes("模型回吐触发词"));
  assert.ok(internals.formatAutoPredictDiagnostic({ status: "native_takeover" }).label.includes("已被 T3 原生建议接管"));
  const errDiag = internals.formatAutoPredictDiagnostic({ status: "error", error: "HTTP 429 rate limited" });
  assert.ok(errDiag.label.includes("调用报错"));
  assert.equal(errDiag.tone, "error");

  // 5. Parent-level CSS rule permanently hides React-recreated native .text-placeholder when next_turn ghost is active
  const pluginSrc = fs.readFileSync(PLUGIN_PATH, "utf8");
  assert.ok(
    pluginSrc.includes('[data-t3ca-ghost-active="next_turn"] .text-placeholder:not([data-t3ca-inline-ghost="true"])'),
    "CSS must suppress React-recreated native placeholders via parent host attribute",
  );
});

test("[DOM Integration] live mount verifies IME/non-input anti-overlap, React placeholder recreation, native suggestion override, and thread-switch race recovery", async () => {
  const code = fs.readFileSync(PLUGIN_PATH, "utf8");

  // Minimal real-event, real-tree DOM harness to mount the real plugin end-to-end without skipping DOM/observer seams
  class FakeNode {
    constructor(tagName = "DIV") {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.parentElement = null;
      this.children = [];
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.className = "";
      this._textContent = "";
      this.listeners = new Map();
      this.isConnected = true;
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._textContent = String(v ?? "");
      this.children = [];
    }
    get innerText() {
      return this.textContent;
    }
    set innerText(v) {
      this.textContent = v;
    }
    set innerHTML(v) {
      this.children = [];
      const html = String(v ?? "");
      for (const m of html.matchAll(/<([a-z0-9-]+)[^>]*data-role="([^"]+)"/gi)) {
        const el = new FakeNode(m[1]);
        el.setAttribute("data-role", m[2]);
        this.appendChild(el);
      }
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "class") this.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) {
      if (k === "class") return this.className;
      if (this.attributes.has(k)) return this.attributes.get(k);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (camel in this.dataset) return this.dataset[camel];
      }
      return null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this.dataset[camel];
      }
    }
    appendChild(child) {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    }
    insertBefore(child, ref) {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentElement = null;
      return child;
    }
    remove() {
      if (this.parentElement) this.parentElement.removeChild(this);
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    matches(sel) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith(".")) {
          return this.className.split(/\s+/).includes(s.slice(1));
        }
        const attrEq = s.match(/^([a-z0-9_-]*)\[([^\]=]+)="([^"]+)"(?:\s+i)?\]$/i);
        if (attrEq) {
          if (attrEq[1] && this.tagName !== attrEq[1].toUpperCase()) return false;
          const val = this.getAttribute(attrEq[2]);
          return val !== null && val.toLowerCase() === attrEq[3].toLowerCase();
        }
        const attrHas = s.match(/^([a-z0-9_-]*)\[([^\]=]+)\]$/i);
        if (attrHas) {
          if (attrHas[1] && this.tagName !== attrHas[1].toUpperCase()) return false;
          return this.getAttribute(attrHas[2]) !== null;
        }
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    addEventListener(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
    }
    dispatchEvent(evt) {
      const list = this.listeners.get(evt.type) || [];
      for (const fn of [...list]) fn(evt);
    }
    focus() {}
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 400, bottom: 30, width: 400, height: 30 };
    }
  }

  const observers = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.target = null;
      observers.push(this);
    }
    observe(target) {
      this.target = target;
    }
    disconnect() {
      this.target = null;
    }
    trigger(mutations = []) {
      if (this.target) this.cb(mutations);
    }
  }

  // Build realistic T3 ChatView DOM: chatColumn -> [timeline, surface -> [grid -> [editor, nativePlaceholder], actionsRight]]
  const chatColumn = new FakeNode("div");
  chatColumn.setAttribute("data-chat-column", "true");

  const msgUser = new FakeNode("div");
  msgUser.setAttribute("data-message-role", "user");
  msgUser.textContent = "帮我把登录超时逻辑修一下";
  const msgAssistant = new FakeNode("div");
  msgAssistant.setAttribute("data-message-role", "assistant");
  msgAssistant.setAttribute("data-message-id", "msg-a1");
  msgAssistant.textContent = "已经改完登录超时逻辑，是否现在跑一下单测？";
  chatColumn.append(msgUser, msgAssistant);

  const surface = new FakeNode("div");
  surface.setAttribute("data-chat-composer-surface", "true");
  const grid = new FakeNode("div");
  grid.className = "relative grid grid-cols-[minmax(0,1fr)]";
  const editor = new FakeNode("div");
  editor.setAttribute("data-testid", "composer-editor");
  const nativePlaceholder = new FakeNode("div");
  nativePlaceholder.className = "text-placeholder";
  nativePlaceholder.textContent = "Ask anything...";
  const nativeBtn = new FakeNode("button");
  nativeBtn.setAttribute("aria-label", "Use suggested prompt");
  nativePlaceholder.appendChild(nativeBtn);
  grid.append(editor, nativePlaceholder);

  const actionsRight = new FakeNode("div");
  actionsRight.setAttribute("data-chat-composer-actions", "right");
  surface.append(grid, actionsRight);
  chatColumn.appendChild(surface);

  const docRoot = new FakeNode("html");
  const head = new FakeNode("head");
  const body = new FakeNode("body");
  body.appendChild(chatColumn);
  docRoot.append(head, body);

  let postProcessCalls = 0;
  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [
      { environmentId: "env-local", label: "MacBook", isLocal: true, connectionPhase: "connected", hasPrepared: true, availableModelCount: 1 },
    ],
    getEnvTarget: () => ({ environmentId: "env-local", prepared: { id: "prep-local" } }),
    getProviders: () => [
      { instanceId: "codex", label: "Codex", models: [{ slug: "gpt-5", name: "GPT-5" }] },
    ],
    getSettings: () => ({}),
    setCleanupModel: async () => {},
    runPostProcess: async () => {
      postProcessCalls += 1;
      return { text: `跑一下测试看看 #${postProcessCalls}` };
    },
  };

  const sandbox = {
    console,
    Node: FakeNode,
    Element: FakeNode,
    MutationObserver: FakeMutationObserver,
    navigator: { platform: "MacIntel", userAgent: "MacIntel" },
    location: { href: "http://localhost/threads/env-local/thread-1" },
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
    },
    document: {
      readyState: "complete",
      visibilityState: "visible",
      documentElement: docRoot,
      head,
      body,
      activeElement: editor,
      createElement(tag) { return new FakeNode(tag); },
      getElementById() { return null; },
      querySelectorAll(sel) { return docRoot.querySelectorAll(sel); },
      querySelector(sel) { return docRoot.querySelector(sel); },
      addEventListener() {},
      removeEventListener() {},
      createRange() { return { selectNodeContents() {}, collapse() {} }; },
    },
    window: null,
    globalThis: null,
    __T3CA_EXPORT_INTERNALS__: true,
    __T3CA_BRIDGE__: bridge,
    AbortController,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    performance: { now: () => 100 },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.getSelection = () => ({ removeAllRanges() {}, addRange() {} });

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "src/plugin.js" });
  const internals = sandbox.__T3CA_INTERNALS__;

  // 1. Report fresh completed run for thread-1 EVEN WITH T3 native promptSuggestion button present -> plugin MUST override & predict!
  sandbox.__T3CA_BRIDGE__.reportThreadState("env-local", {
    id: "thread-1",
    latestRun: { runId: "r1", status: "completed", completedAt: new Date().toISOString(), assistantMessageId: null },
  });
  await new Promise((r) => setTimeout(r, 460));

  const ghost = grid.querySelector('[data-t3ca-inline-ghost="true"]');
  assert.ok(ghost, "inlineGhost must be mounted inside editor grid");
  assert.equal(ghost.style.display, "block", "plugin must predict and override T3 native suggestion");
  assert.equal(grid.getAttribute("data-t3ca-ghost-active"), "next_turn", "grid host must carry CSS suppression attribute");
  assert.equal(internals.getAutoPredictDiag("env-local:thread-1")?.status, "predicted");
  assert.equal(internals.getAutoPredictDiag("env-local:thread-1")?.overrodeNative, true);

  // 2. React recreates .text-placeholder without data-t3ca-suppressed -> parent host attribute STILL hides it via CSS!
  nativePlaceholder.remove();
  const recreatedPlaceholder = new FakeNode("div");
  recreatedPlaceholder.className = "text-placeholder";
  recreatedPlaceholder.textContent = "Ask anything...";
  grid.appendChild(recreatedPlaceholder);
  assert.equal(grid.getAttribute("data-t3ca-ghost-active"), "next_turn", "recreated placeholder remains suppressed by parent host rule");

  // 3. Chinese IME compositionstart immediately clears next_turn ghost & removes host suppression (zero overlap!)
  surface.dispatchEvent({ type: "compositionstart" });
  assert.equal(ghost.style.display, "none", "compositionstart must immediately hide ghost");
  assert.equal(grid.getAttribute("data-t3ca-ghost-active"), null, "host suppression must clear on compositionstart");
  surface.dispatchEvent({ type: "compositionend" });

  // Restore cached prediction, then simulate non-input content insertion (draft hydration / chip / paste) triggering editorObserver
  const edObs = observers.find((o) => o.target === editor);
  assert.ok(edObs, "editor MutationObserver must be attached");
  edObs.trigger([{ target: editor }]);
  // Now re-show cached ghost by triggering timeline observer while editor is empty
  const tlObs = observers.find((o) => o.target === chatColumn);
  assert.ok(tlObs, "timeline MutationObserver must be attached");
  tlObs.trigger([{ target: msgAssistant }]);
  assert.equal(ghost.style.display, "block", "cached prediction should restore when editor is empty");

  // Programmatic non-input write into editor (no `input` event fired!) -> editorObserver MUST clear next_turn ghost!
  editor.textContent = "手动粘贴的一段非空草稿";
  edObs.trigger([{ target: editor }]);
  assert.equal(ghost.style.display, "none", "non-input write must immediately clear next_turn ghost to prevent text overlap");
  assert.equal(grid.getAttribute("data-t3ca-ghost-active"), null);

  // 4. Thread-switch race: reportThreadState fires for thread-2 BEFORE syncComposerEmptyState observes thread switch!
  editor.textContent = "";
  msgAssistant.setAttribute("data-message-id", "msg-b1");
  msgAssistant.textContent = "方案已整理好，要开始实施吗？";
  sandbox.location.href = "http://localhost/threads/env-local/thread-2";
  sandbox.__T3CA_BRIDGE__.reportThreadState("env-local", {
    id: "thread-2",
    latestRun: { runId: "r2", status: "completed", completedAt: new Date().toISOString(), assistantMessageId: null },
  });
  await new Promise((r) => setTimeout(r, 10));
  // Now syncComposerEmptyState runs after hook and notices threadKey switched from thread-1 to thread-2
  edObs.trigger([{ target: editor }]);
  // Previously this wiped pendingTurnEnd & timer and NEVER predicted thread-2; now it must recover and predict!
  await new Promise((r) => setTimeout(r, 560));
  assert.equal(postProcessCalls, 2, "thread-switch race must recover and auto-predict fresh thread-2");
  assert.equal(ghost.style.display, "block");
  assert.equal(internals.getAutoPredictDiag("env-local:thread-2")?.status, "predicted");

  // 5. [Review-Fix] Cross-thread diagnostic isolation: untouched thread-3 MUST return null (NOT leak thread-2's diag!)
  assert.equal(internals.getAutoPredictDiag("env-local:thread-3"), null, "untouched thread must not inherit another thread's diagnostic");
});

test("[Review-Fix] non-editable decoration widgets do not break isEditorEmpty, and Tab/Esc keyboard override prevents native suggestion misfire or resurrection", async () => {
  // 1. isEditorEmpty ignores non-editable ProseMirror decoration widgets / placeholders inside editor DOM
  const internals = loadPluginInternals();
  const emptyEd = makeMockTiptapEditor([makeMockParagraph([])]);
  const widgetNode = {
    nodeType: 1,
    className: "ProseMirror-widget",
    getAttribute: (a) => (a === "contenteditable" ? "false" : null),
    textContent: "Slash command hint",
    children: [],
  };
  emptyEd.view.dom = {
    nodeType: 1,
    className: "ProseMirror",
    getAttribute: () => null,
    children: [widgetNode],
    textContent: "Slash command hint",
  };
  assert.equal(internals.isEditorEmpty(emptyEd.domEl), true, "ProseMirror-widget inside view.dom must NOT mark empty editor as non-empty");

  // Editable IME composition text node inside view.dom MUST still be detected as non-empty
  const imeTextNode = { nodeType: 3, nodeValue: "nihao" };
  emptyEd.view.dom.children.push(imeTextNode);
  assert.equal(internals.isEditorEmpty(emptyEd.domEl), false, "real editable IME text node must mark editor non-empty");

  // 2. Non-Tab acceptKey (alt_tab) swallows bare Tab when overriding native suggestion; Escape propagates when native suggestion sits underneath
  const code = fs.readFileSync(PLUGIN_PATH, "utf8");
  const winKeyListeners = [];
  class MiniNode {
    constructor(tag = "DIV") {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.parentElement = null;
      this.children = [];
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.className = "";
      this._text = "";
      this.isConnected = true;
    }
    get textContent() { return this.children.length ? this._text + this.children.map((c) => c.textContent).join("") : this._text; }
    set textContent(v) { this._text = String(v ?? ""); this.children = []; }
    get innerText() { return this.textContent; }
    set innerHTML(v) {
      this.children = [];
      for (const m of String(v ?? "").matchAll(/<([a-z0-9-]+)[^>]*data-role="([^"]+)"/gi)) {
        const el = new MiniNode(m[1]);
        el.setAttribute("data-role", m[2]);
        this.appendChild(el);
      }
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "class") this.className = String(v);
      if (k.startsWith("data-")) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = String(v);
    }
    getAttribute(k) {
      if (k === "class") return this.className;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k.startsWith("data-")) delete this.dataset[k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())];
    }
    appendChild(c) { if (c.parentElement) c.parentElement.removeChild(c); c.parentElement = this; this.children.push(c); return c; }
    append(...ns) { for (const n of ns) this.appendChild(n); }
    insertBefore(c, r) { const i = r ? this.children.indexOf(r) : -1; c.parentElement = this; if (i === -1) this.children.push(c); else this.children.splice(i, 0, c); return c; }
    removeChild(c) { const i = this.children.indexOf(c); if (i !== -1) this.children.splice(i, 1); c.parentElement = null; return c; }
    remove() { if (this.parentElement) this.parentElement.removeChild(this); }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() { const i = this.parentElement ? this.parentElement.children.indexOf(this) : -1; return i >= 0 ? this.parentElement.children[i + 1] || null : null; }
    contains(o) { let cur = o; while (cur) { if (cur === this) return true; cur = cur.parentElement; } return false; }
    matches(sel) {
      return sel.split(",").some((p) => {
        const s = p.trim();
        if (!s) return false;
        if (s.startsWith(".")) return this.className.split(/\s+/).includes(s.slice(1));
        const eq = s.match(/^([a-z0-9_-]*)\[([^\]=]+)="([^"]+)"(?:\s+i)?\]$/i);
        if (eq) return (!eq[1] || this.tagName === eq[1].toUpperCase()) && (this.getAttribute(eq[2]) || "").toLowerCase() === eq[3].toLowerCase();
        const has = s.match(/^([a-z0-9_-]*)\[([^\]=]+)\]$/i);
        if (has) return (!has[1] || this.tagName === has[1].toUpperCase()) && this.getAttribute(has[2]) !== null;
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) { let cur = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentElement; } return null; }
    querySelectorAll(sel) { const out = []; const w = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); w(c); } }; w(this); return out; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener() {}
    focus() {}
  }

  const chatCol = new MiniNode("div");
  chatCol.setAttribute("data-chat-column", "true");
  const msgA = new MiniNode("div");
  msgA.setAttribute("data-message-role", "assistant");
  msgA.setAttribute("data-message-id", "m1");
  msgA.textContent = "已修复完成，要跑测试吗？";
  const surf = new MiniNode("div");
  surf.setAttribute("data-chat-composer-surface", "true");
  const g = new MiniNode("div");
  g.className = "grid";
  const ed = new MiniNode("div");
  ed.setAttribute("data-testid", "composer-editor");
  const ph = new MiniNode("div");
  ph.className = "text-placeholder";
  const nBtn = new MiniNode("button");
  nBtn.setAttribute("aria-label", "Use suggested prompt");
  ph.appendChild(nBtn);
  g.append(ed, ph);
  const acts = new MiniNode("div");
  acts.setAttribute("data-chat-composer-actions", "right");
  surf.append(g, acts);
  chatCol.append(msgA, surf);
  const root = new MiniNode("html");
  const head = new MiniNode("head");
  const body = new MiniNode("body");
  body.appendChild(chatCol);
  root.append(head, body);

  const bridge = {
    getLocalEnvironmentId: () => "env-local",
    listEnvironments: () => [{ environmentId: "env-local", label: "Mac", isLocal: true, connectionPhase: "connected", hasPrepared: true, availableModelCount: 1 }],
    getEnvTarget: () => ({ environmentId: "env-local", prepared: { id: "p" } }),
    getProviders: () => [{ instanceId: "codex", label: "Codex", models: [{ slug: "gpt-5", name: "GPT-5" }] }],
    getSettings: () => ({}),
    setCleanupModel: async () => {},
    runPostProcess: async () => ({ text: "跑一下测试" }),
  };

  const sandbox = {
    console,
    Node: MiniNode,
    Element: MiniNode,
    MutationObserver: class { observe() {} disconnect() {} },
    navigator: { platform: "MacIntel", userAgent: "MacIntel" },
    location: { href: "http://localhost/threads/env-local/t-kbd" },
    localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); } },
    document: {
      readyState: "complete",
      visibilityState: "visible",
      documentElement: root,
      head,
      body,
      activeElement: ed,
      createElement: (t) => new MiniNode(t),
      getElementById: () => null,
      querySelectorAll: (s) => root.querySelectorAll(s),
      querySelector: (s) => root.querySelector(s),
      addEventListener() {},
      removeEventListener() {},
    },
    window: null,
    globalThis: null,
    __T3CA_EXPORT_INTERNALS__: true,
    __T3CA_BRIDGE__: bridge,
    AbortController,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    performance: { now: () => 50 },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = (evt, fn) => { if (evt === "keydown") winKeyListeners.push(fn); };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "src/plugin.js" });
  sandbox.__T3CA_INTERNALS__.setSettings({ acceptKey: "alt_tab" });

  sandbox.__T3CA_BRIDGE__.reportThreadState("env-local", {
    id: "t-kbd",
    latestRun: { runId: "r1", status: "completed", completedAt: new Date().toISOString(), assistantMessageId: null },
  });
  await new Promise((r) => setTimeout(r, 460));
  const ghost = g.querySelector('[data-t3ca-inline-ghost="true"]');
  assert.equal(ghost.style.display, "block");

  // Bare Tab while acceptKey="alt_tab" MUST be prevented & stopped so hidden native suggestion is NOT silently accepted!
  let tabPrevented = false;
  let tabStopped = false;
  for (const fn of winKeyListeners) {
    fn({
      key: "Tab",
      target: ed,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      isComposing: false,
      preventDefault() { tabPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() { tabStopped = true; },
    });
  }
  assert.equal(tabPrevented, true, "bare Tab must be swallowed when plugin overrides native suggestion under non-Tab acceptKey");
  assert.equal(tabStopped, true);
  assert.equal(ghost.style.display, "block", "swallowed bare Tab must keep plugin ghost intact");

  // Escape while native suggestion sits underneath MUST dismiss plugin ghost AND let Escape propagate to dismiss native suggestion too!
  let escStopped = false;
  for (const fn of winKeyListeners) {
    fn({
      key: "Escape",
      target: ed,
      isComposing: false,
      preventDefault() {},
      stopPropagation() { escStopped = true; },
      stopImmediatePropagation() { escStopped = true; },
    });
  }
  assert.equal(ghost.style.display, "none", "Escape must dismiss plugin ghost");
  assert.equal(escStopped, false, "Escape must propagate to T3 host when native suggestion sits underneath so it does not resurrect");
});
