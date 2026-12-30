# T3 Composer Assist

> English | [简体中文](./README.md)

A zero-dependency composer enhancement plugin for **T3 Code Desktop** — **no `app.asar` modification, keeps official code signatures 100% intact, and requires no separate API keys**. It reuses the providers you have already configured in T3 Code and integrates natively into the composer action bar.

> **Disclaimer**: This is an independent community open-source project and is not affiliated with the official T3 Code team. All requests go strictly through your local authenticated T3 Code backend; the plugin sends zero external network requests. See [SECURITY.md](./SECURITY.md).

## Features

- **✨ Prompt Enhancer (`⌥E` / `Alt+E`)**
  - Preserves your original intent, request type (questions stay questions), identifiers, paths, and error strings without hallucinating unmentioned libraries or steps.
  - Losslessly preserves ProseMirror inline chips (`@file`, `$skill`, citations, protected secrets) via placeholder round-tripping and provides one-click **Undo (`↩ 原文`)** that auto-clears when you send or empty the composer.
  - Grounded with the latest 1–2 turns of sanitized conversation and workspace hints (automatically redacts common API keys / Bearer tokens).
- **⚡ Inline Continuation & Next-Turn Intent Prediction**
  - Predicts mid-typing completions or guesses your next follow-up when the composer is empty (with one-click regenerate `↻`).
  - Top-level `window` capture interception prevents T3 built-in `Tab` handlers from stealing prediction acceptance (configurable: `Tab`, `⌥Tab` / `Alt+Tab`, or `→` at line end).
- **🎛️ Zero-Friction Reasoning Effort Slider**
  - Reads T3's official model capability descriptor dynamically to expose the real supported effort levels or thinking toggle for the selected model.
  - Smooth pixel-following pointer drag with gentle snap-to-tick on release, plus click-on-tick and keyboard arrow support.
- **🛡️ Safe, Reversible Architecture**
  - Uses T3 Desktop's built-in `customFrontend.directory` setting by extracting `app.asar` read-only into `~/.t3/plugins/t3-composer-assist/frontend` with atomic `staging` swap and syntax verification before switching.
  - Protects existing `customFrontend` configurations (requires `--force` to override and restores your original setting on `uninstall`).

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

## Contributing & Security

- [CONTRIBUTING.md](./CONTRIBUTING.md)
- [SECURITY.md](./SECURITY.md)
- [CHANGELOG.md](./CHANGELOG.md)

## License

[MIT](./LICENSE)
