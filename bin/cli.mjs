#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_ROOT = path.resolve(__dirname, "..");

const LAUNCH_AGENT_LABEL = "com.t3ca.autosync";

export function safeReadJson(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getPluginVersion() {
  const pkg = safeReadJson(path.join(PKG_ROOT, "package.json"));
  return typeof pkg?.version === "string" && pkg.version.trim() ? pkg.version.trim() : "1.0.0";
}

export function resolveT3BaseDir(env = process.env, homeDir = os.homedir()) {
  const raw = (env.T3CODE_HOME || "").trim();
  if (!raw) return path.join(homeDir, ".t3");
  if (raw === "~") return homeDir;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.join(homeDir, raw.slice(2));
  }
  return path.resolve(raw);
}

export function resolvePaths(env = process.env, homeDir = os.homedir()) {
  const t3BaseDir = resolveT3BaseDir(env, homeDir);
  const stateDir = path.join(t3BaseDir, "userdata");
  const pluginDir = path.join(t3BaseDir, "plugins", "t3-composer-assist");
  return {
    t3BaseDir,
    stateDir,
    pluginDir,
    frontendDir: path.join(pluginDir, "frontend"),
    stagingDir: path.join(pluginDir, "frontend.staging"),
    backupFrontendDir: path.join(pluginDir, "frontend.prev"),
    metaPath: path.join(pluginDir, "install-meta.json"),
    desktopSettingsPath: path.join(stateDir, "desktop-settings.json"),
    desktopSettingsBak: path.join(stateDir, "desktop-settings.json.t3ca-backup"),
    launchAgentPath: path.join(homeDir, "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
    autoSyncLogPath: path.join(pluginDir, "autosync.log"),
  };
}

export function resolvePluginSourcePath() {
  const candidates = [
    path.join(PKG_ROOT, "src", "plugin.js"),
    path.join(PKG_ROOT, "plugin.js"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`未找到插件前端脚本（已检查：${candidates.join(", ")}）`);
}

export function getDefaultAppCandidates(platform = process.platform, env = process.env, homeDir = os.homedir()) {
  if (platform === "darwin") {
    return [
      "/Applications/T3 Code (Nightly).app",
      "/Applications/T3 Code.app",
      path.join(homeDir, "Applications", "T3 Code (Nightly).app"),
      path.join(homeDir, "Applications", "T3 Code.app"),
    ];
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    const progFiles = env.ProgramFiles || "C:\\Program Files";
    const progFilesX86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    return [
      path.join(localAppData, "Programs", "T3 Code (Nightly)"),
      path.join(localAppData, "Programs", "T3 Code"),
      path.join(localAppData, "Programs", "t3-code-nightly"),
      path.join(localAppData, "Programs", "t3-code"),
      path.join(progFiles, "T3 Code (Nightly)"),
      path.join(progFiles, "T3 Code"),
      path.join(progFilesX86, "T3 Code (Nightly)"),
      path.join(progFilesX86, "T3 Code"),
    ];
  }
  return [
    "/opt/T3 Code (Nightly)",
    "/opt/T3 Code",
    "/usr/lib/t3-code-nightly",
    "/usr/lib/t3-code",
    path.join(homeDir, ".local", "share", "T3 Code (Nightly)"),
    path.join(homeDir, ".local", "share", "T3 Code"),
    path.join(homeDir, ".local", "share", "t3-code"),
  ];
}

export function resolveAsarFromCandidate(candidatePath) {
  if (!candidatePath) return null;
  const resolved = path.resolve(candidatePath);
  if (resolved.endsWith(".asar") && fs.existsSync(resolved)) {
    return resolved;
  }
  const probeList = [
    path.join(resolved, "Contents", "Resources", "app.asar"), // macOS .app
    path.join(resolved, "resources", "app.asar"), // Windows / Linux
    path.join(resolved, "Resources", "app.asar"),
    path.join(resolved, "app.asar"),
  ];
  for (const p of probeList) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function findAsarPath(explicitAppPath, platform = process.platform, env = process.env, homeDir = os.homedir()) {
  const manual = explicitAppPath || env.T3CA_APP_PATH || "";
  const candidates = manual ? [manual] : getDefaultAppCandidates(platform, env, homeDir);
  const found = [];
  for (const appPath of candidates) {
    const asarPath = resolveAsarFromCandidate(appPath);
    if (asarPath) {
      found.push({ appPath: path.resolve(appPath), asarPath });
    }
  }
  if (found.length === 0) {
    throw new Error(
      `未找到 T3 Code 应用包（已检查：${candidates.join(", ")}）。可通过 --app "<T3安装路径或app.asar路径>" 手动指定。`,
    );
  }
  return { ...found[0], allFound: found };
}

function readAsarHeader(fd) {
  const sizeBuf = Buffer.alloc(16);
  fs.readSync(fd, sizeBuf, 0, 16, 0);
  const headerSize = sizeBuf.readUInt32LE(4);
  const jsonLen = sizeBuf.readUInt32LE(12);
  const jsonBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
  const header = JSON.parse(jsonBuf.toString("utf8"));
  const dataOffset = 8 + headerSize;
  return { header, dataOffset };
}

function readAsarEntryString(fd, header, dataOffset, entryPath) {
  let node = header;
  for (const part of entryPath.split("/")) {
    node = node?.files?.[part];
    if (!node) return null;
  }
  if (node.offset === undefined || node.size === undefined) return null;
  const size = Number(node.size);
  const buf = Buffer.alloc(size);
  if (size > 0) {
    fs.readSync(fd, buf, 0, size, dataOffset + Number(node.offset));
  }
  return buf.toString("utf8");
}

function getAppVersion(appPath, asarPath) {
  if (asarPath && fs.existsSync(asarPath)) {
    const fd = fs.openSync(asarPath, "r");
    try {
      const { header, dataOffset } = readAsarHeader(fd);
      for (const pkgPath of ["package.json", "apps/desktop/package.json"]) {
        const raw = readAsarEntryString(fd, header, dataOffset, pkgPath);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (typeof parsed?.version === "string" && parsed.version.trim()) {
            return parsed.version.trim();
          }
        } catch {
          // continue
        }
      }
    } catch {
      // fallback to Info.plist
    } finally {
      fs.closeSync(fd);
    }
  }
  const plist = path.join(appPath, "Contents", "Info.plist");
  if (fs.existsSync(plist)) {
    const text = fs.readFileSync(plist, "utf8");
    const m = text.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
    if (m) return m[1];
  }
  return "unknown";
}

function extractClientFromAsar(asarPath, destDir) {
  const fd = fs.openSync(asarPath, "r");
  try {
    const { header, dataOffset } = readAsarHeader(fd);
    const clientNode = header?.files?.apps?.files?.server?.files?.dist?.files?.client;
    if (!clientNode || !clientNode.files) {
      throw new Error("app.asar 中未找到 apps/server/dist/client 目录结构");
    }

    fs.rmSync(destDir, { recursive: true, force: true });
    fs.mkdirSync(destDir, { recursive: true });

    let fileCount = 0;
    function walk(node, relDir) {
      for (const [name, entry] of Object.entries(node.files || {})) {
        const target = path.join(relDir, name);
        if (entry.files) {
          fs.mkdirSync(target, { recursive: true });
          walk(entry, target);
        } else if (entry.offset !== undefined && entry.size !== undefined) {
          const offset = Number(entry.offset);
          const size = Number(entry.size);
          const buf = Buffer.alloc(size);
          if (size > 0) {
            fs.readSync(fd, buf, 0, size, dataOffset + offset);
          }
          fs.writeFileSync(target, buf);
          fileCount += 1;
        }
      }
    }
    walk(clientNode, destDir);
    return fileCount;
  } finally {
    fs.closeSync(fd);
  }
}

function findAssetWithFingerprint(assetsDir, preferredPrefix, predicate, label) {
  const files = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
  const preferred = files.filter((f) => f.startsWith(preferredPrefix));
  const others = files.filter((f) => !f.startsWith(preferredPrefix));
  for (const name of [...preferred, ...others]) {
    const fullPath = path.join(assetsDir, name);
    const code = fs.readFileSync(fullPath, "utf8");
    const hit = predicate(code, name);
    if (hit) {
      return { filePath: fullPath, fileName: name, code, hit };
    }
  }
  throw new Error(`未在 frontend/assets 中匹配到 ${label} 桥接锚点（T3 前端可能已大幅重构）`);
}

function patchIndexHtml(frontendDir, pluginJsSrc, buildMeta) {
  const indexPath = path.join(frontendDir, "index.html");
  let html = fs.readFileSync(indexPath, "utf8");
  const tag = `<script src="/t3-composer-assist.js" defer></script>`;
  if (!html.includes(tag)) {
    if (!html.includes("</body>")) {
      throw new Error("index.html 中未找到 </body> 锚点");
    }
    html = html.replace("</body>", `    ${tag}\n  </body>`);
    fs.writeFileSync(indexPath, html, "utf8");
  }
  const metaHeader = `window.__T3CA_BUILD_META__=${JSON.stringify(buildMeta)};\n`;
  const pluginCode = fs.readFileSync(pluginJsSrc, "utf8");
  fs.writeFileSync(path.join(frontendDir, "t3-composer-assist.js"), metaHeader + pluginCode, "utf8");
}

function patchAttachmentImage(assetsDir) {
  const kkRe =
    /([A-Za-z0-9_$]+)=\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>[A-Za-z0-9_$]+\(\{group:`voice`,prepared:\2,method:`POST`,path:[A-Za-z0-9_$]+=>[A-Za-z0-9_$]+\.postProcess\(\)/;
  const legacyPqRe =
    /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return [A-Za-z0-9_$]+\([A-Za-z0-9_$]+\(\2\),\3\)\}(?=var [A-Za-z0-9_$]+=[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\);function [A-Za-z0-9_$]+\([A-Za-z0-9_$]+\)\{return [A-Za-z0-9_$]+\()/;

  const found = findAssetWithFingerprint(
    assetsDir,
    "AttachmentImage-",
    (code) => {
      if (!code.includes(".postProcess()")) return null;
      const kkMatch = code.match(kkRe);
      if (!kkMatch) return null;
      const kkName = kkMatch[1];
      // Primary: locate runner directly at its callsite `<runner>(<kkName>(<x>.cleanupPrepared,`
      const escapedKk = kkName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const callsiteRe = new RegExp(`([A-Za-z0-9_$]+)\\(${escapedKk}\\([A-Za-z0-9_$]+\\.cleanupPrepared,`);
      const callsiteMatch = code.match(callsiteRe);
      if (callsiteMatch) {
        return { kkName, pqName: callsiteMatch[1] };
      }
      const pqMatch = code.match(legacyPqRe);
      if (!pqMatch) return null;
      return { kkName, pqName: pqMatch[1] };
    },
    "postProcess 请求构造器",
  );

  let code = found.code;
  const { kkName, pqName } = found.hit;
  const exportIdx = code.lastIndexOf("\nexport{");
  const fallbackExportIdx = exportIdx !== -1 ? exportIdx : code.lastIndexOf("export{");
  if (fallbackExportIdx === -1) {
    throw new Error(`${found.fileName} 未找到 export 语句`);
  }

  const snippet = `;globalThis.__T3CA_BRIDGE__=Object.assign(globalThis.__T3CA_BRIDGE__||{},{runPostProcess:(prepared,text,draft,options,signal)=>${pqName}(${kkName}(prepared,text,draft,options,()=>!0),signal?{signal}:void 0)});`;
  code = code.slice(0, fallbackExportIdx) + snippet + code.slice(fallbackExportIdx);
  fs.writeFileSync(found.filePath, code, "utf8");
  return { file: found.fileName, kkName, pqName };
}

export function patchComposerSpeechButton(assetsDir) {
  const re =
    /([A-Za-z0-9_$]+)=\{input:([A-Za-z0-9_$]+),cleanupPrepared:([A-Za-z0-9_$]+),session:/;

  const found = findAssetWithFingerprint(
    assetsDir,
    "ComposerSpeechButton-",
    (code) => {
      if (!code.includes("cleanupPrepared:")) return null;
      const match = code.match(re);
      return match ? { match } : null;
    },
    "ComposerSpeechButton cleanupPrepared 上下文",
  );

  const { match } = found.hit;
  const inputVar = match[2];
  const preparedVar = match[3];
  const replacement = match[0].replace(
    `cleanupPrepared:${preparedVar},`,
    `cleanupPrepared:((()=>{const __b=globalThis.__T3CA_BRIDGE__=globalThis.__T3CA_BRIDGE__||{};const __id=${inputVar}?.environmentId??null;const __m=__b._envTargetsById||(__b._envTargetsById=new Map());if(__id)__m.set(__id,${preparedVar});if(__id&&${preparedVar}){__b._envTarget={environmentId:__id,prepared:${preparedVar}}}else if(__id&&__b._envTarget?.environmentId===__id){__b._envTarget=null}return ${preparedVar}})()),`,
  );

  const code = found.code.replace(re, () => replacement);
  fs.writeFileSync(found.filePath, code, "utf8");
  return { file: found.fileName, inputVar, preparedVar };
}

export function patchOwnerWindow(assetsDir) {
  const settingsFnRe =
    /function ([A-Za-z0-9_$]+)\(e\)\{return [A-Za-z0-9_$]+\(([A-Za-z0-9_$]+)\.get\(([A-Za-z0-9_$]+)\.settingsValueAtom\(e\)\)\?\?[A-Za-z0-9_$]+,[A-Za-z0-9_$]+\(\)\)\}/;
  const providersFnRe =
    /function ([A-Za-z0-9_$]+)\(e\)\{return ([A-Za-z0-9_$]+)\.get\(([A-Za-z0-9_$]+)\.providersByEnvironmentAtom\)\.get\(e\)\}/;
  const runMutRe =
    /function ([A-Za-z0-9_$]+)\(e,t,n,r=\{\},i=console\)\{return [A-Za-z0-9_$]+\([A-Za-z0-9_$]+\(\(\)=>t\.run\(e,n\)\),\{\.\.\.r,label:r\.label\?\?t\.label\},i\)\}/;
  const preparedFnRe =
    /function ([A-Za-z0-9_$]+)\(e\)\{return [A-Za-z0-9_$]+\(([A-Za-z0-9_$]+)\.get\(([A-Za-z0-9_$]+)\.preparedConnectionValueAtom\(e\)\)\)\}/;
  const modelOptsFnRe =
    /function ([A-Za-z0-9_$]+)\(e,t,n,r,i,a,o,s=[A-Za-z0-9_$]+\)\{let [A-Za-z0-9_$]+=[A-Za-z0-9_$]+\(t,n,e,o\),/;
  const localEnvAtomRe = /localEnvironmentIdAtom:([A-Za-z0-9_$]+)/;

  const found = findAssetWithFingerprint(
    assetsDir,
    "ownerWindow-",
    (code) => {
      if (!code.includes("providersByEnvironmentAtom") || !code.includes("settingsValueAtom")) return null;
      const settingsMatch = code.match(settingsFnRe);
      const providersMatch = code.match(providersFnRe);
      const runMutMatch = code.match(runMutRe);
      if (!settingsMatch || !providersMatch || !runMutMatch) return null;
      const preparedMatch = code.match(preparedFnRe);
      const modelOptsMatch = code.match(modelOptsFnRe);
      const localEnvMatch = code.match(localEnvAtomRe);
      return {
        registryVar: settingsMatch[2],
        envDataVar: settingsMatch[3],
        providersStoreVar: providersMatch[3],
        runMutVar: runMutMatch[1],
        preparedFnVar: preparedMatch ? preparedMatch[1] : null,
        modelOptsFnVar: modelOptsMatch ? modelOptsMatch[1] : null,
        localEnvAtomVar: localEnvMatch ? localEnvMatch[1] : null,
      };
    },
    "ownerWindow 状态与设置桥接",
  );

  let code = found.code;
  const { registryVar, envDataVar, providersStoreVar, runMutVar, preparedFnVar, modelOptsFnVar, localEnvAtomVar } =
    found.hit;
  const exportIdx = code.lastIndexOf("\nexport{");
  const fallbackExportIdx = exportIdx !== -1 ? exportIdx : code.lastIndexOf("export{");
  if (fallbackExportIdx === -1) {
    throw new Error(`${found.fileName} 未找到 export 语句`);
  }

  const getPreparedExpr = preparedFnVar
    ? `(envId)=>{if(!envId)return null;try{const p=${preparedFnVar}(envId);if(p)return p}catch{}return globalThis.__T3CA_BRIDGE__?._envTargetsById?.get(envId)??null}`
    : `(envId)=>{if(!envId)return null;return globalThis.__T3CA_BRIDGE__?._envTargetsById?.get(envId)??null}`;

  const getLocalEnvIdExpr = localEnvAtomVar
    ? `()=>{try{const lid=${registryVar}.get(${localEnvAtomVar});if(typeof lid==="string"&&lid)return lid}catch{}try{const pm=${providersStoreVar}.presentationsAtom?${registryVar}.get(${providersStoreVar}.presentationsAtom):null;if(pm){for(const[id,p]of pm.entries()){if(p?.entry?.target?._tag==="PrimaryConnectionTarget"||p?.entry?.target?.kind==="local"||p?.entry?.kind==="local")return id}}}catch{}return null}`
    : `()=>{try{const pm=${providersStoreVar}.presentationsAtom?${registryVar}.get(${providersStoreVar}.presentationsAtom):null;if(pm){for(const[id,p]of pm.entries()){if(p?.entry?.target?._tag==="PrimaryConnectionTarget"||p?.entry?.target?.kind==="local"||p?.entry?.kind==="local")return id}}}catch{}return null}`;

  const describeOptsExpr = modelOptsFnVar
    ? `(provider,models,model,modelOptions)=>{try{return ${modelOptsFnVar}(provider,models,model,"none",modelOptions??[],!1)}catch{return null}}`
    : `()=>null`;

  const snippet = `;(()=>{const __getPrepared=${getPreparedExpr};const __getLocalEnvId=${getLocalEnvIdExpr};const __countEnvModels=(provs)=>{let avail=0,restr=0;if(!Array.isArray(provs))return{avail,restr};for(const p of provs){if(!p||p.enabled===!1)continue;const cnt=Array.isArray(p.models)?p.models.length:0;if(p.supportsTextGeneration===!1||p.availability==="unavailable"||p.status==="error"){restr+=1}else{avail+=cnt}}return{avail,restr}};const __listEnvs=()=>{const out=[];const seen=new Set();const localId=__getLocalEnvId();const provMap=(()=>{try{return ${registryVar}.get(${providersStoreVar}.providersByEnvironmentAtom)}catch{return null}})();const presMap=(()=>{try{return ${providersStoreVar}.presentationsAtom?${registryVar}.get(${providersStoreVar}.presentationsAtom):null}catch{return null}})();const addId=(id)=>{if(!id||seen.has(id))return;seen.add(id);const pres=presMap?.get?.(id)??null;const provs=provMap?.get?.(id)??[];const prep=__getPrepared(id);const kind=pres?.entry?.target?._tag||pres?.entry?.target?.kind||pres?.entry?.kind||"";const isLocal=(localId!==null&&id===localId)||kind==="PrimaryConnectionTarget"||kind==="local";const rawLabel=pres?.entry?.target?.label||pres?.entry?.label||pres?.serverConfig?.environment?.label||"";const label=rawLabel||(isLocal?"本机":id);const phase=pres?.connection?.phase||(prep?"connected":"unknown");const stats=__countEnvModels(provs);out.push({environmentId:id,label,isLocal,connectionKind:kind,connectionPhase:phase,connectionError:pres?.connection?.error??null,hasPrepared:Boolean(prep),providerCount:Array.isArray(provs)?provs.length:0,availableModelCount:stats.avail,restrictedProviderCount:stats.restr})};if(localId)addId(localId);if(presMap){for(const id of presMap.keys())addId(id)}if(provMap){for(const id of provMap.keys())addId(id)}const byId=globalThis.__T3CA_BRIDGE__?._envTargetsById;if(byId){for(const id of byId.keys())addId(id)}return out};globalThis.__T3CA_BRIDGE__=Object.assign(globalThis.__T3CA_BRIDGE__||{},{bridgeVersion:3,describeModelOptions:${describeOptsExpr},getLocalEnvironmentId:__getLocalEnvId,getPrepared:__getPrepared,listEnvironments:__listEnvs,getEnvTarget:(envId)=>{if(typeof envId==="string"&&envId){return{environmentId:envId,prepared:__getPrepared(envId)}}const localId=__getLocalEnvId();if(localId){const lp=__getPrepared(localId);if(lp)return{environmentId:localId,prepared:lp}}const cur=globalThis.__T3CA_BRIDGE__?._envTarget;if(cur?.environmentId&&cur?.prepared)return cur;const map=${registryVar}.get(${providersStoreVar}.providersByEnvironmentAtom);if(map){for(const id of map.keys()){const p=__getPrepared(id);if(p)return{environmentId:id,prepared:p}}}return null},getProviders:(envId)=>{const explicit=typeof envId==="string"&&envId.length>0;const id=explicit?envId:globalThis.__T3CA_BRIDGE__?.getEnvTarget?.()?.environmentId;const map=${registryVar}.get(${providersStoreVar}.providersByEnvironmentAtom);if(id){const hit=map?.get(id);return Array.isArray(hit)?hit:[]}if(explicit)return[];for(const v of map?.values?.()??[])if(Array.isArray(v)&&v.length)return v;return[]},getSettings:(envId)=>{const explicit=typeof envId==="string"&&envId.length>0;const id=explicit?envId:globalThis.__T3CA_BRIDGE__?.getEnvTarget?.()?.environmentId;if(!id)return null;return ${registryVar}.get(${envDataVar}.settingsValueAtom(id))??null},setCleanupModel:async(selection,envId)=>{const explicit=typeof envId==="string"&&envId.length>0;const id=explicit?envId:globalThis.__T3CA_BRIDGE__?.getEnvTarget?.()?.environmentId;if(!id)throw new Error("未找到当前环境 ID");const res=await ${runMutVar}(${registryVar},${envDataVar}.updateSettings,{environmentId:id,input:{patch:{speechPostProcessingModelSelection:selection}}},{label:"t3ca-set-model",reportFailure:!1,reportDefect:!1});if(res&&res._tag==="Failure")throw new Error("切换模型失败，请检查当前环境连接权限");return res}})})();`;

  code = code.slice(0, fallbackExportIdx) + snippet + code.slice(fallbackExportIdx);
  fs.writeFileSync(found.filePath, code, "utf8");
  return {
    file: found.fileName,
    registryVar,
    envDataVar,
    providersStoreVar,
    runMutVar,
    preparedFnVar,
    modelOptsFnVar,
    localEnvAtomVar,
  };
}

// Optional 4th read-only hook: taps T3's ChatView prompt-suggestion hook to read authoritative thread.latestRun & runtime status.
// Gracefully returns null if future T3 versions refactor ChatView (plugin automatically falls back to DOM edge detection).
export function patchChatViewThreadState(assetsDir) {
  const re =
    /(function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{)(let [A-Za-z0-9_$]+=(?:\(0,[A-Za-z0-9_$]+\.c\)|[A-Za-z0-9_$]+\.c)\(\d+\),[A-Za-z0-9_$]+=[A-Za-z0-9_$]+\(\)\.get\(\3\)\?\.settings\.promptSuggestionsEnabled===!0,)/;
  const files = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
  const preferred = files.filter((f) => f.startsWith("ChatView-"));
  const others = files.filter((f) => !f.startsWith("ChatView-"));

  for (const name of [...preferred, ...others]) {
    const fullPath = path.join(assetsDir, name);
    const code = fs.readFileSync(fullPath, "utf8");
    if (!code.includes("promptSuggestionsEnabled")) continue;
    const match = code.match(re);
    if (!match) continue;

    const fnName = match[2];
    const envVar = match[3];
    const threadVar = match[4];
    const injectedHead = `${match[1]}globalThis.__T3CA_BRIDGE__?.reportThreadState?.(${envVar},${threadVar});${match[6]}`;
    let nextCode = code.replace(re, () => injectedHead);
    const exportIdx = nextCode.lastIndexOf("\nexport{");
    const fallbackExportIdx = exportIdx !== -1 ? exportIdx : nextCode.lastIndexOf("export{");
    if (fallbackExportIdx === -1) continue;

    const flagSnippet = `;globalThis.__T3CA_BRIDGE__=Object.assign(globalThis.__T3CA_BRIDGE__||{},{hasThreadStateHook:!0});`;
    nextCode = nextCode.slice(0, fallbackExportIdx) + flagSnippet + nextCode.slice(fallbackExportIdx);
    fs.writeFileSync(fullPath, nextCode, "utf8");
    return { file: name, fnName, envVar, threadVar, originalCode: code };
  }
  return null;
}

function verifyPatchedSyntax(stagingDir, patchedAssetNames) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3ca-syntax-"));
  try {
    const assetsDir = path.join(stagingDir, "assets");
    for (const name of patchedAssetNames) {
      const src = path.join(assetsDir, name);
      const tmpMjs = path.join(tmpDir, name.replace(/\.js$/, ".mjs"));
      fs.copyFileSync(src, tmpMjs);
      execFileSync(process.execPath, ["--check", tmpMjs], {
        stdio: "pipe",
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      });
    }
    execFileSync(process.execPath, ["--check", path.join(stagingDir, "t3-composer-assist.js")], {
      stdio: "pipe",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function copySelfToPluginDir(pluginDir) {
  const targetBin = path.join(pluginDir, "bin");
  const targetSrc = path.join(pluginDir, "src");
  fs.mkdirSync(targetBin, { recursive: true });
  fs.mkdirSync(targetSrc, { recursive: true });

  const pluginJsSrc = resolvePluginSourcePath();
  const destPluginJs = path.join(targetSrc, "plugin.js");
  if (path.resolve(pluginJsSrc) !== path.resolve(destPluginJs)) {
    fs.copyFileSync(pluginJsSrc, destPluginJs);
  }
  const destCliMjs = path.join(targetBin, "cli.mjs");
  if (path.resolve(__filename) !== path.resolve(destCliMjs)) {
    fs.copyFileSync(__filename, destCliMjs);
    try {
      fs.chmodSync(destCliMjs, 0o755);
    } catch {
      // ignore on Windows
    }
  }
  const pkgSrc = path.join(PKG_ROOT, "package.json");
  const destPkg = path.join(pluginDir, "package.json");
  if (fs.existsSync(pkgSrc) && path.resolve(pkgSrc) !== path.resolve(destPkg)) {
    fs.copyFileSync(pkgSrc, destPkg);
  }
  // Compatibility shim for users invoking legacy ~/.t3/plugins/t3-composer-assist/cli.mjs
  const legacyShimPath = path.join(pluginDir, "cli.mjs");
  const shimContent = `#!/usr/bin/env node\nimport "./bin/cli.mjs";\n`;
  fs.writeFileSync(legacyShimPath, shimContent, "utf8");
  try {
    fs.chmodSync(legacyShimPath, 0o755);
  } catch {
    // ignore
  }
}

function atomicSwapFrontend(stagingDir, frontendDir, backupDir) {
  fs.rmSync(backupDir, { recursive: true, force: true });
  const hadOld = fs.existsSync(frontendDir);
  if (hadOld) {
    fs.renameSync(frontendDir, backupDir);
  }
  try {
    fs.renameSync(stagingDir, frontendDir);
  } catch (err) {
    if (hadOld && fs.existsSync(backupDir) && !fs.existsSync(frontendDir)) {
      fs.renameSync(backupDir, frontendDir);
    }
    throw err;
  }
  fs.rmSync(backupDir, { recursive: true, force: true });
}

export function updateDesktopSettings(paths, { enable, force = false, restorePrevious = undefined } = {}) {
  fs.mkdirSync(path.dirname(paths.desktopSettingsPath), { recursive: true });
  let doc = {};
  if (fs.existsSync(paths.desktopSettingsPath)) {
    const raw = fs.readFileSync(paths.desktopSettingsPath, "utf8").trim();
    if (raw) {
      try {
        doc = JSON.parse(raw);
      } catch (err) {
        throw new Error(`desktop-settings.json 解析失败（${paths.desktopSettingsPath}）：${err.message}`);
      }
    }
    if (enable && !fs.existsSync(paths.desktopSettingsBak)) {
      fs.copyFileSync(paths.desktopSettingsPath, paths.desktopSettingsBak);
    }
  }

  let previousCustomFrontend = null;
  if (enable) {
    const existing = doc.customFrontend;
    const isOurs = existing && typeof existing === "object" && existing.directory === paths.frontendDir;
    if (existing && !isOurs) {
      if (!force) {
        throw new Error(
          `检测到 desktop-settings.json 已配置其他 customFrontend（${JSON.stringify(existing)}）。为防止误覆盖，请添加 --force 参数继续（原配置将被安全备份，卸载时自动恢复）。`,
        );
      }
      previousCustomFrontend = existing;
    }
    doc.customFrontend = { directory: paths.frontendDir };
  } else {
    if (restorePrevious !== undefined && restorePrevious !== null) {
      doc.customFrontend = restorePrevious;
    } else if (doc.customFrontend?.directory === paths.frontendDir) {
      delete doc.customFrontend;
    }
  }

  const tmpPath = `${paths.desktopSettingsPath}.t3ca-tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, paths.desktopSettingsPath);
  return { previousCustomFrontend };
}

export function doInstall({ appPathArg, skipSettings = false, force = false, paths = resolvePaths() } = {}) {
  const pluginJsSrc = resolvePluginSourcePath();
  const { appPath, asarPath, allFound } = findAsarPath(appPathArg);
  const stat = fs.statSync(asarPath);
  const version = getAppVersion(appPath, asarPath);

  if (allFound.length > 1 && !appPathArg) {
    console.log(`检测到多个 T3 Code 安装，默认选择：${appPath}（可通过 --app 指定其他版本）`);
  }
  console.log(`正在从官方应用包同步前端资源（不修改 app.asar）: ${appPath} (${version})`);

  const existingMeta = safeReadJson(paths.metaPath);
  const pluginVersion = getPluginVersion();

  fs.mkdirSync(paths.pluginDir, { recursive: true });
  fs.rmSync(paths.stagingDir, { recursive: true, force: true });

  let p1;
  let p2;
  let p3;
  let p4 = null;
  let count = 0;

  try {
    count = extractClientFromAsar(asarPath, paths.stagingDir);
    const assetsDir = path.join(paths.stagingDir, "assets");
    const buildMeta = {
      pluginVersion,
      appVersion: version,
      syncedAt: new Date().toISOString(),
    };
    patchIndexHtml(paths.stagingDir, pluginJsSrc, buildMeta);
    p1 = patchAttachmentImage(assetsDir);
    p2 = patchComposerSpeechButton(assetsDir);
    p3 = patchOwnerWindow(assetsDir);

    verifyPatchedSyntax(paths.stagingDir, [p1.file, p2.file, p3.file]);

    // Optional 4th hook: validate independently so any syntax surprise degrades cleanly to DOM mode
    const rawP4 = patchChatViewThreadState(assetsDir);
    if (rawP4) {
      try {
        verifyPatchedSyntax(paths.stagingDir, [rawP4.file]);
        p4 = { file: rawP4.file, fnName: rawP4.fnName, envVar: rawP4.envVar, threadVar: rawP4.threadVar };
      } catch {
        fs.writeFileSync(path.join(assetsDir, rawP4.file), rawP4.originalCode, "utf8");
        p4 = null;
      }
    }

    atomicSwapFrontend(paths.stagingDir, paths.frontendDir, paths.backupFrontendDir);
  } catch (err) {
    fs.rmSync(paths.stagingDir, { recursive: true, force: true });
    throw err;
  }

  copySelfToPluginDir(paths.pluginDir);

  let previousCustomFrontend = existingMeta?.previousCustomFrontend ?? null;
  if (!skipSettings) {
    const res = updateDesktopSettings(paths, { enable: true, force });
    if (res.previousCustomFrontend !== null) {
      previousCustomFrontend = res.previousCustomFrontend;
    }
  }

  const meta = {
    pluginVersion,
    installedAt: new Date().toISOString(),
    appPath,
    asarPath,
    appVersion: version,
    asarMtimeMs: stat.mtimeMs,
    asarSize: stat.size,
    frontendDir: paths.frontendDir,
    previousCustomFrontend,
    hooks: {
      attachmentImage: p1,
      composerSpeechButton: p2,
      ownerWindow: p3,
      chatViewThreadState: p4,
    },
  };
  fs.writeFileSync(paths.metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");

  console.log(`已原子同步前端文件 ${count} 个 -> ${paths.frontendDir}`);
  console.log("桥接钩子注入并通过语法校验：");
  console.log(`  1. ${p1.file} (postProcess=${p1.kkName}, runner=${p1.pqName})`);
  console.log(`  2. ${p2.file} (env=${p2.inputVar}, prepared=${p2.preparedVar})`);
  console.log(
    `  3. ${p3.file} (registry=${p3.registryVar}, envData=${p3.envDataVar}, mut=${p3.runMutVar}, modelOpts=${p3.modelOptsFnVar || "none"}, localEnv=${p3.localEnvAtomVar || "fallback"})`,
  );
  if (p4) {
    console.log(`  4. ${p4.file} (threadState=${p4.fnName}, env=${p4.envVar}, thread=${p4.threadVar})`);
  } else {
    console.log("  4. ChatView 线程状态钩子未命中（已自动降级为 DOM 边沿检测模式）");
  }
  if (!skipSettings) {
    console.log(`已启用 desktop-settings.json -> customFrontend.directory = ${paths.frontendDir}`);
  }
  return meta;
}

export function doUninstall({ paths = resolvePaths() } = {}) {
  const meta = safeReadJson(paths.metaPath);
  const restorePrevious = meta?.previousCustomFrontend ?? null;
  updateDesktopSettings(paths, { enable: false, restorePrevious });

  if (process.platform === "darwin" && fs.existsSync(paths.launchAgentPath)) {
    try {
      execFileSync("launchctl", ["unload", paths.launchAgentPath], { stdio: "ignore" });
    } catch {
      // ignore
    }
    fs.rmSync(paths.launchAgentPath, { force: true });
  }

  fs.rmSync(paths.frontendDir, { recursive: true, force: true });
  fs.rmSync(paths.stagingDir, { recursive: true, force: true });
  fs.rmSync(paths.backupFrontendDir, { recursive: true, force: true });
  fs.rmSync(paths.metaPath, { force: true });

  console.log(
    restorePrevious
      ? "已还原你原有的 customFrontend 配置并清理本地前端副本。重启 T3 桌面端生效。"
      : "已移除 customFrontend 配置并清理本地前端副本。重启 T3 桌面端即可完全恢复官方内置前端。",
  );
}

function inspectAntigravityTextGenBlockers(stateDir) {
  const agyRoot = path.join(stateDir, "providers", "antigravity");
  const warnings = [];
  if (!fs.existsSync(agyRoot)) return warnings;
  for (const entry of fs.readdirSync(agyRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const cfgDir = path.join(agyRoot, entry.name, "config");
    for (const fname of ["mcp_config.json", "hooks.json"]) {
      const fpath = path.join(cfgDir, fname);
      if (!fs.existsSync(fpath)) continue;
      try {
        const raw = fs.readFileSync(fpath, "utf8").trim();
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const key = fname === "hooks.json" ? "hooks" : "mcpServers";
        const obj = parsed?.[key] ?? parsed;
        if (obj && typeof obj === "object" && Object.keys(obj).length > 0) {
          warnings.push({
            profile: entry.name,
            file: fpath,
            reason: `检测到非空 ${fname}（T3 官方会因此禁用该 Antigravity 实例的后台文本生成能力）`,
          });
        }
      } catch {
        // ignore parse errors
      }
    }
  }
  return warnings;
}

export function doStatus({ appPathArg, paths = resolvePaths() } = {}) {
  let appInfo = null;
  let appError = null;
  try {
    const found = findAsarPath(appPathArg);
    const stat = fs.statSync(found.asarPath);
    appInfo = {
      appPath: found.appPath,
      asarPath: found.asarPath,
      version: getAppVersion(found.appPath, found.asarPath),
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
  } catch (err) {
    appError = err.message;
  }

  const desktopSettings = safeReadJson(paths.desktopSettingsPath) || {};
  const meta = safeReadJson(paths.metaPath);
  const active = desktopSettings?.customFrontend?.directory === paths.frontendDir;
  const upToDate =
    !!meta && !!appInfo && meta.asarMtimeMs === appInfo.mtimeMs && meta.asarSize === appInfo.size;

  const result = {
    installed: !!meta && fs.existsSync(paths.frontendDir),
    enabledInDesktopSettings: active,
    currentAppVersion: appInfo?.version ?? null,
    syncedAppVersion: meta?.appVersion ?? null,
    upToDate,
    autoUpdateAgentInstalled: process.platform === "darwin" ? fs.existsSync(paths.launchAgentPath) : false,
    frontendDir: paths.frontendDir,
    desktopSettingsPath: paths.desktopSettingsPath,
    ...(appError ? { appError } : {}),
  };
  console.log(JSON.stringify(result, null, 2));
  return result;
}

export function doDoctor({ appPathArg, paths = resolvePaths() } = {}) {
  console.log("=== T3 Composer Assist 环境诊断 (doctor) ===");
  const status = doStatus({ appPathArg, paths });
  const agyWarnings = inspectAntigravityTextGenBlockers(paths.stateDir);
  if (agyWarnings.length > 0) {
    console.log("\n[提示] 检测到以下 Antigravity profile 被 T3 禁用后台文本生成：");
    for (const w of agyWarnings) {
      console.log(`  - ${w.file}: ${w.reason}`);
    }
    console.log("  建议：若 MCP 已由 T3 全局设置托管，可将该冗余软链替换为普通空文件 {\"mcpServers\":{}}（勿直接删除以免被自动重建），或在 T3 新建不挂全局 MCP 的 Antigravity 实例。");
  } else {
    console.log("\n[OK] 未发现阻塞 Antigravity 后台文本生成的冗余 profile 配置文件。");
  }
  if (status.installed && !status.upToDate) {
    console.log("\n[提示] 检测到 T3 Code 已更新，请运行 sync 命令同步新版前端。");
  }
  console.log(
    "\n[多机器协作说明] 本插件运行在当前 T3 桌面端前端，连接任意远程/云端环境时自动生效（无需在无头远端服务器重复安装）。以上诊断仅检查本机环境；远程环境的模型可用性与执行路由请在输入框右下角「助手设置」中按环境查看与切换。",
  );
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function doAutoUpdate(action, { appPathArg, paths = resolvePaths() } = {}) {
  if (process.platform !== "darwin") {
    console.log("当前 autoupdate 守护仅原生支持 macOS LaunchAgent；其他系统可在 T3 更新后执行 sync 命令。");
    return;
  }
  if (action === "status") {
    console.log(
      JSON.stringify(
        {
          enabled: fs.existsSync(paths.launchAgentPath),
          plistPath: paths.launchAgentPath,
          logPath: paths.autoSyncLogPath,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (action === "disable") {
    if (fs.existsSync(paths.launchAgentPath)) {
      try {
        execFileSync("launchctl", ["unload", paths.launchAgentPath], { stdio: "ignore" });
      } catch {
        // ignore
      }
      fs.rmSync(paths.launchAgentPath, { force: true });
      console.log("已停用并移除 macOS 自动同步 LaunchAgent。");
    } else {
      console.log("未启用自动同步 LaunchAgent。");
    }
    return;
  }
  if (action === "enable") {
    const { asarPath } = findAsarPath(appPathArg);
    const cliTarget = path.join(paths.pluginDir, "bin", "cli.mjs");
    if (!fs.existsSync(cliTarget)) {
      copySelfToPluginDir(paths.pluginDir);
    }
    fs.mkdirSync(path.dirname(paths.launchAgentPath), { recursive: true });
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(process.execPath)}</string>
    <string>${escapeXml(cliTarget)}</string>
    <string>sync</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ELECTRON_RUN_AS_NODE</key>
    <string>1</string>
  </dict>
  <key>WatchPaths</key>
  <array>
    <string>${escapeXml(asarPath)}</string>
  </array>
  <key>StandardOutPath</key>
  <string>${escapeXml(paths.autoSyncLogPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(paths.autoSyncLogPath)}</string>
  <key>ThrottleInterval</key>
  <integer>5</integer>
</dict>
</plist>
`;
    fs.writeFileSync(paths.launchAgentPath, plist, "utf8");
    try {
      execFileSync("launchctl", ["unload", paths.launchAgentPath], { stdio: "ignore" });
    } catch {
      // ignore
    }
    execFileSync("launchctl", ["load", paths.launchAgentPath], { stdio: "pipe" });
    console.log(`已启用 macOS 自动同步监听：当 ${asarPath} 更新时自动同步插件前端。`);
    return;
  }
  throw new Error(`未知 autoupdate 子命令：${action}（可选 enable | disable | status）`);
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  let cmd = "status";
  let subCmd = "";
  let appPathArg = "";
  let force = false;

  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--force" || a === "-f") {
      force = true;
    } else if (a === "--app" && args[i + 1]) {
      appPathArg = args[i + 1];
      i += 1;
    } else if (a.startsWith("--app=")) {
      appPathArg = a.slice(6);
    } else if (a === "--help" || a === "-h") {
      cmd = "help";
    } else if (a === "--version" || a === "-v") {
      cmd = "version";
    } else {
      positional.push(a);
    }
  }
  if (cmd !== "help" && cmd !== "version" && positional.length > 0) {
    cmd = positional[0];
    if (cmd === "autoupdate") {
      subCmd = positional[1] || "status";
    } else if (positional[1] && !appPathArg) {
      appPathArg = positional[1];
    }
  }
  return { cmd, subCmd, appPathArg, force };
}

function printHelp() {
  console.log(`T3 Composer Assist CLI

用法:
  t3ca install [--app <路径>] [--force]   从官方 app.asar 解包挂载并启用插件
  t3ca sync [--app <路径>] [--force]      T3 Code 更新后重新同步最新前端
  t3ca status [--app <路径>]              查看安装与版本同步状态
  t3ca doctor [--app <路径>]              诊断环境与 Antigravity 文本生成阻塞项
  t3ca autoupdate <enable|disable|status> macOS 自动监听 app.asar 更新并静默同步
  t3ca uninstall                          卸载插件并还原官方内置前端
  t3ca --version                          查看插件版本号`);
}

function samePath(a, b) {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

const isDirectExecution =
  process.argv[1] &&
  (() => {
    try {
      const a = fs.realpathSync(process.argv[1]);
      const b = fs.realpathSync(__filename);
      if (samePath(a, b)) return true;
      return path.basename(a).toLowerCase() === "cli.mjs";
    } catch {
      return true;
    }
  })();

if (isDirectExecution) {
  const { cmd, subCmd, appPathArg, force } = parseCliArgs(process.argv);
  try {
    if (cmd === "help") {
      printHelp();
    } else if (cmd === "version") {
      console.log(`t3-composer-assist v${getPluginVersion()}`);
    } else if (cmd === "install" || cmd === "sync") {
      doInstall({ appPathArg, force });
    } else if (cmd === "build-only") {
      doInstall({ appPathArg, force, skipSettings: true });
    } else if (cmd === "uninstall") {
      doUninstall();
    } else if (cmd === "status") {
      doStatus({ appPathArg });
    } else if (cmd === "doctor") {
      doDoctor({ appPathArg });
    } else if (cmd === "autoupdate") {
      doAutoUpdate(subCmd, { appPathArg });
    } else {
      printHelp();
      process.exit(1);
    }
  } catch (err) {
    console.error(`[T3CA 错误] ${err.message}`);
    process.exit(1);
  }
}
