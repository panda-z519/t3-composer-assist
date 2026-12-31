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
  safeReadJson,
  getPluginVersion,
  patchComposerSpeechButton,
  patchOwnerWindow,
  patchChatViewThreadState,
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

test("[S2/S3/S16] CLI patches inject multi-environment bridge with strict envId isolation and graceful 4th-hook fallback", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-test-hooks-"));
  try {
    const assetsDir = path.join(root, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });

    // 1. ComposerSpeechButton fixture: ensure Map isolation and null-prepared does NOT wipe previous _envTarget
    const csbPath = path.join(assetsDir, "ComposerSpeechButton-demo.js");
    fs.writeFileSync(
      csbPath,
      `let st={input:e,cleanupPrepared:b,session:N};export{st};`,
      "utf8",
    );
    const p2 = patchComposerSpeechButton(assetsDir);
    assert.equal(p2.inputVar, "e");
    assert.equal(p2.preparedVar, "b");
    const csbOut = fs.readFileSync(csbPath, "utf8");
    assert.ok(csbOut.includes("_envTargetsById"), "must store prepared connections in per-env Map");
    execFileSync(process.execPath, ["--check", "--input-type=module"], { input: csbOut, stdio: "pipe" });

    // 2. ownerWindow fixture: ensure listEnvironments / getLocalEnvironmentId / strict envId isolation
    const owPath = path.join(assetsDir, "ownerWindow-demo.js");
    fs.writeFileSync(
      owPath,
      [
        `const AQ="localAtom";`,
        `const cfg={localEnvironmentIdAtom:AQ};`,
        `function getS(e){return fnA(gH.get(WQ.settingsValueAtom(e))??DEF,fnB())}`,
        `function getP(e){return gH.get(E$.providersByEnvironmentAtom).get(e)}`,
        `function mM(e,t,n,r={},i=console){return fnC(fnD(()=>t.run(e,n)),{...r,label:r.label??t.label},i)}`,
        `function mTn(e){return fnE(gH.get(RQ.preparedConnectionValueAtom(e)))}`,
        `export{cfg};`,
      ].join("\n"),
      "utf8",
    );
    const p3 = patchOwnerWindow(assetsDir);
    assert.equal(p3.localEnvAtomVar, "AQ");
    const owOut = fs.readFileSync(owPath, "utf8");
    assert.ok(owOut.includes("listEnvironments:"));
    assert.ok(owOut.includes("getLocalEnvironmentId:"));
    assert.ok(owOut.includes("bridgeVersion:3"));
    execFileSync(process.execPath, ["--check", "--input-type=module"], { input: owOut, stdio: "pipe" });

    // 3. [S16] ChatView 4th hook: graceful null when ChatView does not match, and valid patch when it does
    const cvNoMatch = path.join(assetsDir, "ChatView-old.js");
    fs.writeFileSync(cvNoMatch, `export const ok = 1;`, "utf8");
    assert.equal(patchChatViewThreadState(assetsDir), null, "missing anchor must degrade cleanly to null");

    const cvMatch = path.join(assetsDir, "ChatView-new.js");
    fs.writeFileSync(
      cvMatch,
      `function UD(e,t,n){let r=$.c(17),i=xw().get(e)?.settings.promptSuggestionsEnabled===!0,a;return i}\nexport{UD};`,
      "utf8",
    );
    const p4 = patchChatViewThreadState(assetsDir);
    assert.ok(p4);
    assert.equal(p4.fnName, "UD");
    const cvOut = fs.readFileSync(cvMatch, "utf8");
    assert.ok(cvOut.includes("reportThreadState?.(e,t)"));
    assert.ok(cvOut.includes("hasThreadStateHook:!0"));
    execFileSync(process.execPath, ["--check", "--input-type=module"], { input: cvOut, stdio: "pipe" });

    // 4. Runtime execution verification of injected ownerWindow bridge snippet (strict envId isolation)
    const injectedBridgeJs = owOut.slice(owOut.indexOf(";(()=>{const __getPrepared="), owOut.lastIndexOf("export{"));
    const runtimeProbe = `
      const localAtom = Symbol("local");
      const providersMap = new Map([
        ["env-local", [
          { instanceId: "local-codex", models: [{ slug: "gpt-5" }, { slug: "gpt-5-mini" }] },
          { instanceId: "local-agy", supportsTextGeneration: false, models: [{ slug: "g3" }] },
        ]],
        ["env-vps", [{ instanceId: "vps-claude", models: [{ slug: "sonnet" }] }]],
      ]);
      const presMap = new Map([
        ["env-local", { entry: { target: { _tag: "PrimaryConnectionTarget", label: "MacBook" } }, connection: { phase: "connected", error: null } }],
        ["env-vps", { entry: { target: { _tag: "RelayConnectionTarget", label: "Prod-VPS" } }, connection: { phase: "connected", error: null } }],
        ["env-ro", { entry: { target: { _tag: "SshConnectionTarget", label: "ReadOnly" } }, connection: { phase: "disconnected", error: "offline" } }],
      ]);
      const AQ = localAtom;
      const E$ = { providersByEnvironmentAtom: "provAtom", presentationsAtom: "presAtom" };
      const WQ = { settingsValueAtom: (id) => "settings:" + id, updateSettings: {} };
      const gH = {
        get(atom) {
          if (atom === localAtom) return "env-local";
          if (atom === "provAtom") return providersMap;
          if (atom === "presAtom") return presMap;
          if (atom === "settings:env-local") return { k: "local" };
          return null;
        }
      };
      const mTn = (id) => (id === "env-ro" ? null : { id });
      const mM = async () => ({ _tag: "Success" });
      ${injectedBridgeJs}
      const b = globalThis.__T3CA_BRIDGE__;
      console.log(JSON.stringify({
        localId: b.getLocalEnvironmentId(),
        envs: b.listEnvironments(),
        roTarget: b.getEnvTarget("env-ro"),
        roProviders: b.getProviders("env-ro"),
        vpsProviders: b.getProviders("env-vps"),
      }));
    `;
    const probeOut = JSON.parse(execFileSync(process.execPath, ["-e", runtimeProbe], { encoding: "utf8" }).trim());
    assert.equal(probeOut.localId, "env-local");
    assert.equal(probeOut.envs.length, 3);
    assert.equal(probeOut.envs[0].availableModelCount, 2);
    assert.equal(probeOut.envs[0].restrictedProviderCount, 1);
    assert.equal(probeOut.envs[0].isLocal, true);
    assert.equal(probeOut.roTarget.environmentId, "env-ro");
    assert.equal(probeOut.roTarget.prepared, null, "explicit envId must never silently fall back to another env");
    assert.deepEqual(probeOut.roProviders, [], "explicit envId with no providers must never leak another env's providers");
    assert.equal(probeOut.vpsProviders[0].instanceId, "vps-claude");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
