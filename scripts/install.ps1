# T3 Composer Assist 一键安装脚本 (Windows PowerShell)
# 用法:
#   irm https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.ps1 | iex

param(
  [string]$AppPath = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"

function Resolve-T3Home {
  if ($env:T3CODE_HOME) {
    if ($env:T3CODE_HOME -eq "~") { return $HOME }
    if ($env:T3CODE_HOME.StartsWith("~/") -or $env:T3CODE_HOME.StartsWith("~\")) {
      return Join-Path $HOME $env:T3CODE_HOME.Substring(2)
    }
    return $env:T3CODE_HOME
  }
  return Join-Path $HOME ".t3"
}

function Find-NodeRuntime {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) { return $node.Source }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\T3 Code (Nightly)\T3 Code (Nightly).exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\T3 Code\T3 Code.exe"),
    (Join-Path $env:ProgramFiles "T3 Code (Nightly)\T3 Code (Nightly).exe"),
    (Join-Path $env:ProgramFiles "T3 Code\T3 Code.exe")
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  throw "未找到 Node.js，也未在默认路径找到 T3 Code 内置 Electron。请先安装 Node.js >= 18 或安装 T3 Code。"
}

$NodeBin = Find-NodeRuntime
$T3Home = Resolve-T3Home
$PluginDir = Join-Path $T3Home "plugins\t3-composer-assist"

$CliArgs = @("install")
if ($AppPath) { $CliArgs += @("--app", $AppPath) }
if ($Force) { $CliArgs += "--force" }

$LocalScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { "" }
$LocalCli = if ($LocalScriptDir) { Join-Path (Split-Path $LocalScriptDir -Parent) "bin\cli.mjs" } else { "" }

$env:ELECTRON_RUN_AS_NODE = "1"
if ($LocalCli -and (Test-Path $LocalCli)) {
  Write-Host "[T3CA] 使用本地仓库安装: $(Split-Path $LocalScriptDir -Parent)"
  & $NodeBin $LocalCli @CliArgs
} else {
  $Repo = if ($env:T3CA_REPO) { $env:T3CA_REPO } else { "panda-z519/t3-composer-assist" }
  $Branch = if ($env:T3CA_BRANCH) { $env:T3CA_BRANCH } else { "main" }
  $RawBase = "https://raw.githubusercontent.com/$Repo/$Branch"
  New-Item -ItemType Directory -Force -Path (Join-Path $PluginDir "bin"), (Join-Path $PluginDir "src") | Out-Null
  Write-Host "[T3CA] 正在从 $RawBase 下载插件..."
  Invoke-WebRequest -UseBasicParsing "$RawBase/package.json" -OutFile (Join-Path $PluginDir "package.json")
  Invoke-WebRequest -UseBasicParsing "$RawBase/bin/cli.mjs" -OutFile (Join-Path $PluginDir "bin/cli.mjs")
  Invoke-WebRequest -UseBasicParsing "$RawBase/src/plugin.js" -OutFile (Join-Path $PluginDir "src/plugin.js")
  & $NodeBin (Join-Path $PluginDir "bin\cli.mjs") @CliArgs
}

Write-Host ""
Write-Host "[T3CA] 安装完成！请重启 T3 Code（若已启用自定义前端，按 Ctrl+R 刷新窗口即可生效）。"
