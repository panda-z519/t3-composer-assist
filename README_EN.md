<div align="center">

# ✨ T3 Composer Assist

**Zero-dependency prompt enhancer, intent predictor & smooth reasoning-effort slider for T3 Code Desktop**

No `app.asar` modification · Keeps code signatures intact · No extra API keys · Reuses your configured providers

<p>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-7c3aed?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Node-%3E%3D18-0284c7?style=flat-square" alt="Node >= 18" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-059669?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/Dependencies-0-f59e0b?style=flat-square" alt="Zero Dependencies" />
  <a href="https://github.com/panda-z519/t3-composer-assist/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/panda-z519/t3-composer-assist/ci.yml?style=flat-square&label=CI" alt="CI Status" /></a>
</p>

<p>
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#quick-install">Quick Install</a> ·
  <a href="#everyday-commands">Commands</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a>
</p>

</div>

---

> **Disclaimer**: This is an independent community open-source project and is not affiliated with the official T3 Code team. All requests go strictly through your local authenticated T3 Code backend; the plugin sends zero external network requests. See [SECURITY.md](./SECURITY.md).

<br />

## Features

| Module | Highlights |
| :---: | :--- |
| **✨ Prompt Enhancer**<br />`⌥E` / `Alt+E` | Preserves your original intent, request type (questions stay questions), identifiers, paths, and error strings without hallucinating unmentioned libraries or steps. Losslessly keeps ProseMirror inline chips (`@file`, `$skill`, citations, secrets) and provides one-click **Undo (`↩ 原文`)** that auto-clears on send/empty. |
| **⚡ Intent & Continuation**<br />`Tab` / `⌥Tab` / `→` | Automatically predicts your next follow-up once the assistant finishes replying and supports mid-typing continuation, rendered natively as **inline composer ghost placeholder text + `⇥ Tab` keycap** (zero popup bars, yields to native suggestions, cached across thread switches). Top-level `window` capture prevents `Tab` hijacking. |
| **🎛️ Effort Slider**<br />Zero-Friction Drag | Reads T3's official model capability descriptor dynamically to expose real reasoning levels or thinking toggles. Smooth pixel-following pointer drag with gentle snap-to-tick on release, plus click-on-tick and arrow-key support. |
| **🧩 Native-Grade UI**<br />Non-Blocking Alerts | Minimal toolbar controls with a refined sliders settings button and status indicator, adapting seamlessly to light/dark themes. Structured error cards sit safely above the composer with `HTTP` status badges, one-click model switcher, expand, and copy. |
| **🛡️ Safe & Reversible**<br />Atomic Swap | Uses T3 Desktop's built-in `customFrontend.directory` setting by extracting `app.asar` read-only into an isolated directory, verifying syntax in `staging` before atomic swap, and preserving any existing `customFrontend` on uninstall. |

<br />

## Quick Install

### Option 1: One-liner via `npx` (macOS / Windows / Linux)

```bash
npx -y github:panda-z519/t3-composer-assist install
```

### Option 2: Zero-Node installer scripts (falls back to T3's bundled Electron runtime)

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/panda-z519/t3-composer-assist/main/scripts/install.ps1 | iex
```

### Option 3: Local clone

```bash
git clone https://github.com/panda-z519/t3-composer-assist.git
cd t3-composer-assist
node bin/cli.mjs install
```

Restart **T3 Code** after installation (or press `⌘R` / `Ctrl+R` if a custom frontend was already enabled).

<br />

## Everyday Commands

```bash
# Check install & sync status
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs status

# Re-sync after T3 Code updates
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs sync

# Run environment diagnostics (including Antigravity text-gen blocker checks)
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs doctor

# Optional (macOS): auto-sync whenever T3 updates app.asar via LaunchAgent
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs autoupdate enable

# Uninstall and restore bundled frontend (or use T3 menu: Restore Bundled Frontend)
node ~/.t3/plugins/t3-composer-assist/bin/cli.mjs uninstall
```

| Flag | Description |
| :---: | :--- |
| `--app "<path>"` | Manually specify T3 Code app bundle or `app.asar` path |
| `--force` | Override an existing `customFrontend` entry (backed up and restored on uninstall) |
| `--version` / `-v` | Print current plugin version |

---

<div align="center">

<p>
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

<sub>Copyright © 2026 panda-z519 · Built for T3 Code Desktop</sub>

</div>
