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
  let lastExecCommand = null;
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
    setTimeout,
    clearTimeout,
    queueMicrotask,
    URL,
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
  return { ...sandbox.__T3CA_INTERNALS__, getLastExecCommand: () => lastExecCommand };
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

test("[Upgrade] authoritative latestRun helpers, 5-minute freshness gate, lowest-effort picker, and persisted LRU cache", () => {
  const internals = loadPluginInternals();

  // 1. Thread ID extraction from T3 URLs
  assert.equal(
    internals.extractThreadIdFromHref("http://localhost:5173/threads/env-1/thread-abc-123?tab=chat"),
    "thread-abc-123",
  );
  assert.equal(internals.extractThreadIdFromHref("http://localhost:5173/settings"), "");

  // 2. Running detection from authoritative thread state
  assert.equal(internals.isThreadStateRunning({ activeRunId: "run-1", latestRun: null }), true);
  assert.equal(
    internals.isThreadStateRunning({ activeRunId: null, latestRun: { status: "running", completedAt: null } }),
    true,
  );
  assert.equal(
    internals.isThreadStateRunning({
      activeRunId: null,
      latestRun: { status: "completed", completedAt: "2026-12-30T10:00:00.000Z" },
    }),
    false,
  );

  // 3. Fresh completed run window (<= 5 min allowed; > 5 min or interrupted/failed blocked)
  const now = Date.parse("2026-12-30T10:05:00.000Z");
  assert.equal(
    internals.isFreshCompletedRun({ status: "completed", completedAt: "2026-12-30T10:03:00.000Z" }, now),
    true,
  );
  assert.equal(
    internals.isFreshCompletedRun({ status: "completed", completedAt: "2026-12-30T09:50:00.000Z" }, now),
    false,
    "historical run older than 5 minutes must not auto-backfill",
  );
  assert.equal(
    internals.isFreshCompletedRun({ status: "interrupted", completedAt: "2026-12-30T10:04:50.000Z" }, now),
    false,
    "interrupted run must not auto-backfill",
  );
  assert.equal(
    internals.isFreshCompletedRun({ status: "failed", completedAt: "2026-12-30T10:04:50.000Z" }, now),
    false,
    "failed run must not auto-backfill",
  );

  // 4. Lowest-effort option picker for fast background prediction
  const selectLow = internals.pickLowestEffortOption({
    type: "select",
    optionId: "thought_level",
    choices: [
      { value: "high", label: "High" },
      { value: "medium", label: "Medium" },
      { value: "low", label: "Low" },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(selectLow.options)), [{ id: "thought_level", value: "low" }]);

  const boolLow = internals.pickLowestEffortOption({
    type: "boolean",
    optionId: "thinking",
    choices: [
      { value: "false", label: "关思考" },
      { value: "true", label: "开思考" },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(boolLow.options)), [{ id: "thinking", value: false }]);

  // 5. Persisted next-turn cache round-trip & TTL expiry
  internals.rememberNextTurnCache("thread:t1::id:m1", "帮我提交并推送", now);
  internals.persistNextTurnCache(now);
  assert.equal(internals.loadPersistedNextTurnCache(now + 60_000), 1);
  assert.equal(
    internals.loadPersistedNextTurnCache(now + 25 * 60 * 60 * 1000),
    0,
    "entries older than 24h TTL must be dropped on load",
  );
});

test("[Upgrade-ReviewFix] DOM alignment gate, persisted dismiss tombstones, port-independent keys, and editor-scoped ArrowRight", () => {
  const internals = loadPluginInternals();
  const now = Date.parse("2026-12-30T11:00:00.000Z");

  // 1. latestRun completed with m2 before DOM renders m2 -> must NOT align on stale m1!
  function makeSurfaceWithMsg(msgId, { sidePane = false } = {}) {
    const scope = {
      querySelectorAll(sel) {
        if (sel !== "[data-message-role]") return [];
        return [
          {
            getAttribute(a) {
              if (a === "data-message-role") return "assistant";
              if (a === "data-message-id") return msgId;
              return null;
            },
            querySelector() {
              return null;
            },
            innerText: "已完成的回复内容",
            textContent: "已完成的回复内容",
          },
        ];
      },
    };
    return {
      closest(sel) {
        if (sidePane && sel === "[data-side-chat-pane]") return scope;
        if (!sidePane && sel === "[data-chat-column]") return scope;
        return null;
      },
    };
  }

  const staleDomSurface = makeSurfaceWithMsg("m1");
  const alignedDomSurface = makeSurfaceWithMsg("m2");
  assert.equal(
    internals.isAssistantDomAlignedWithRun(staleDomSurface, { assistantMessageId: "m2" }),
    false,
    "stale DOM m1 must not align with newer latestRun m2",
  );
  assert.equal(
    internals.isAssistantDomAlignedWithRun(alignedDomSurface, { assistantMessageId: "m2" }),
    true,
  );

  // 2. Port/query-independent thread turnKey & side-pane isolation
  const keyPortA = internals.getLatestAssistantTurnKey(
    alignedDomSurface,
    "http://127.0.0.1:41001/threads/env1/th-99?foo=1",
  );
  const keyPortB = internals.getLatestAssistantTurnKey(
    alignedDomSurface,
    "http://127.0.0.1:52002/threads/env1/th-99?bar=2",
  );
  assert.equal(keyPortA, "thread:th-99::id:m2");
  assert.equal(keyPortA, keyPortB, "main turnKey must survive local port/query changes across restarts");

  const sideSurface = makeSurfaceWithMsg("m2", { sidePane: true });
  assert.equal(
    internals.getLatestAssistantTurnKey(sideSurface, "http://127.0.0.1:41001/threads/env1/th-99"),
    "side::id:m2",
    "side-pane turnKey must be isolated from main thread location.href",
  );

  // 3. Dismiss tombstones survive reload via localStorage (prevents 5m freshness resurrection)
  internals.rememberNextTurnCache("thread:th-99::id:m2", "继续跑单测", now);
  internals.rememberDismissedTurnKey("thread:th-99::id:m2", now + 1000);
  // Simulate fresh reload by reading persisted storage back in the same sandbox
  const loadedPredCount = internals.loadPersistedNextTurnCache(now + 5000);
  assert.equal(loadedPredCount, 0, "dismissed prediction must be removed from persisted cache");
  const emptyEditor = makeMockTiptapEditor([makeMockParagraph([])]).domEl;
  const fakeEditorChild = { nodeType: 3 };
  emptyEditor.contains = (node) => node === emptyEditor || node === fakeEditorChild;
  const toolbarButton = { tagName: "BUTTON" };

  // 4. Empty-composer ArrowRight accepts ONLY when focus is inside editor, never on toolbar/picker buttons
  assert.equal(
    internals.matchesAcceptKey(
      { key: "ArrowRight", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false },
      emptyEditor,
      { predictionMode: "next_turn", target: fakeEditorChild },
    ),
    true,
  );
  assert.equal(
    internals.matchesAcceptKey(
      { key: "ArrowRight", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false },
      emptyEditor,
      { predictionMode: "next_turn", target: toolbarButton },
    ),
    false,
    "ArrowRight on model picker / toolbar button inside surface must never accept ghost text",
  );

  // 5. Stopped / timeout terminal runs must not trigger 5m freshness backfill
  assert.equal(
    internals.isFreshCompletedRun({ status: "stopped", completedAt: "2026-12-30T10:59:30.000Z" }, now),
    false,
  );
  assert.equal(
    internals.isFreshCompletedRun({ status: "timeout", completedAt: "2026-12-30T10:59:30.000Z" }, now),
    false,
  );
});
