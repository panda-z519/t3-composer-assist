import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  resolveT3BaseDir,
  resolvePaths,
  getDefaultAppCandidates,
  resolveAsarFromCandidate,
  updateDesktopSettings,
  patchChatViewThreadState,
  safeReadJson,
  getPluginVersion,
} from "../bin/cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");

test("resolveT3BaseDir respects default, ~ expansion, and custom T3CODE_HOME", () => {
  assert.equal(resolveT3BaseDir({}, "/tmp/fakehome"), path.join("/tmp/fakehome", ".t3"));
  assert.equal(resolveT3BaseDir({ T3CODE_HOME: "~" }, "/tmp/fakehome"), "/tmp/fakehome");
  assert.equal(
    resolveT3BaseDir({ T3CODE_HOME: "~/my-t3" }, "/tmp/fakehome"),
    path.join("/tmp/fakehome", "my-t3"),
  );
  assert.equal(
    resolveT3BaseDir({ T3CODE_HOME: "/opt/custom-t3" }, "/tmp/fakehome"),
    path.resolve("/opt/custom-t3"),
  );
});

test("getDefaultAppCandidates provides platform-specific candidates", () => {
  const mac = getDefaultAppCandidates("darwin", {}, "/Users/demo");
  assert.ok(mac.some((p) => p.includes("T3 Code (Nightly).app")));

  const win = getDefaultAppCandidates("win32", { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" }, "C:\\Users\\demo");
  assert.ok(win.some((p) => p.includes("T3 Code (Nightly)")));

  const linux = getDefaultAppCandidates("linux", {}, "/home/demo");
  assert.ok(linux.some((p) => p.includes("/opt/T3 Code")));
});

test("resolveAsarFromCandidate detects macOS .app, Windows/Linux resources, and direct .asar", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-test-asar-"));
  try {
    const macApp = path.join(root, "T3 Code.app");
    const macAsar = path.join(macApp, "Contents", "Resources", "app.asar");
    fs.mkdirSync(path.dirname(macAsar), { recursive: true });
    fs.writeFileSync(macAsar, "stub");
    assert.equal(resolveAsarFromCandidate(macApp), macAsar);
    assert.equal(resolveAsarFromCandidate(macAsar), macAsar);

    const winDir = path.join(root, "T3 Win");
    const winAsar = path.join(winDir, "resources", "app.asar");
    fs.mkdirSync(path.dirname(winAsar), { recursive: true });
    fs.writeFileSync(winAsar, "stub");
    assert.equal(resolveAsarFromCandidate(winDir), winAsar);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("updateDesktopSettings protects foreign customFrontend and restores it on uninstall", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-test-settings-"));
  try {
    const paths = resolvePaths({ T3CODE_HOME: root }, root);
    fs.mkdirSync(path.dirname(paths.desktopSettingsPath), { recursive: true });
    const foreign = { directory: "/somewhere/custom-dev-ui" };
    fs.writeFileSync(
      paths.desktopSettingsPath,
      JSON.stringify({ customFrontend: foreign, updateChannel: "nightly" }, null, 2),
      "utf8",
    );

    // Without --force must refuse to overwrite foreign customFrontend
    assert.throws(
      () => updateDesktopSettings(paths, { enable: true, force: false }),
      /已配置其他 customFrontend/,
    );

    // With --force captures previousCustomFrontend and writes ours
    const res = updateDesktopSettings(paths, { enable: true, force: true });
    assert.deepEqual(res.previousCustomFrontend, foreign);
    const enabledDoc = JSON.parse(fs.readFileSync(paths.desktopSettingsPath, "utf8"));
    assert.deepEqual(enabledDoc.customFrontend, { directory: paths.frontendDir });
    assert.equal(enabledDoc.updateChannel, "nightly");
    assert.ok(fs.existsSync(paths.desktopSettingsBak));

    // Uninstall restores previousCustomFrontend cleanly
    updateDesktopSettings(paths, { enable: false, restorePrevious: res.previousCustomFrontend });
    const restoredDoc = JSON.parse(fs.readFileSync(paths.desktopSettingsPath, "utf8"));
    assert.deepEqual(restoredDoc.customFrontend, foreign);
    assert.equal(restoredDoc.updateChannel, "nightly");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("updateDesktopSettings creates missing userdata directory and removes customFrontend cleanly on uninstall", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-test-fresh-"));
  try {
    const paths = resolvePaths({ T3CODE_HOME: root }, root);
    assert.equal(fs.existsSync(paths.stateDir), false);

    updateDesktopSettings(paths, { enable: true });
    const doc1 = JSON.parse(fs.readFileSync(paths.desktopSettingsPath, "utf8"));
    assert.deepEqual(doc1.customFrontend, { directory: paths.frontendDir });

    // Idempotent second enable succeeds without --force
    updateDesktopSettings(paths, { enable: true, force: false });

    // Uninstall removes customFrontend
    updateDesktopSettings(paths, { enable: false, restorePrevious: null });
    const doc2 = JSON.parse(fs.readFileSync(paths.desktopSettingsPath, "utf8"));
    assert.equal("customFrontend" in doc2, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("CLI --version matches package.json and safeReadJson tolerates corrupted files", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
  assert.equal(getPluginVersion(), pkg.version);
  const out = execFileSync(process.execPath, [path.join(PKG_ROOT, "bin", "cli.mjs"), "--version"], {
    encoding: "utf8",
  }).trim();
  assert.equal(out, `t3-composer-assist v${pkg.version}`);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-test-corrupt-"));
  try {
    const broken = path.join(root, "broken.json");
    fs.writeFileSync(broken, "{not valid json", "utf8");
    assert.equal(safeReadJson(broken), null);
    assert.equal(safeReadJson(path.join(root, "missing.json")), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("patchChatViewThreadState injects read-only reportThreadState hook and degrades gracefully when absent", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-test-chatview-"));
  try {
    // 1. Missing match returns null without throwing
    fs.writeFileSync(path.join(root, "ChatView-empty.js"), "export function noop(){}\n", "utf8");
    assert.equal(patchChatViewThreadState(root), null);

    // 2. Real T3 ChatView LD fingerprint matches, injects valid ESM, and marks hasThreadStateHook
    const sample =
      "function LD(e,t,n){let r=$.c(17),i=bw().get(e)?.settings.promptSuggestionsEnabled===!0,a;return{suggestion:null}}\nexport{LD};\n";
    const filePath = path.join(root, "ChatView-Demo123.js");
    fs.writeFileSync(filePath, sample, "utf8");

    const hit = patchChatViewThreadState(root);
    assert.ok(hit);
    assert.equal(hit.file, "ChatView-Demo123.js");
    assert.equal(hit.fnName, "LD");
    assert.equal(hit.envVar, "e");
    assert.equal(hit.threadVar, "t");

    const patched = fs.readFileSync(filePath, "utf8");
    assert.ok(patched.includes("reportThreadState?.(e,t)"));
    assert.ok(patched.includes("hasThreadStateHook:!0"));

    // Verify patched ESM file passes real Node syntax check
    const checkMjs = path.join(root, "ChatView-Demo123.mjs");
    fs.copyFileSync(filePath, checkMjs);
    execFileSync(process.execPath, ["--check", checkMjs], { stdio: "pipe" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
