# accounts-cli

[![npm version](https://img.shields.io/npm/v/accounts-cli.svg)](https://www.npmjs.com/package/accounts-cli)
[![npm downloads](https://img.shields.io/npm/dm/accounts-cli.svg)](https://www.npmjs.com/package/accounts-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Switch between multiple Supabase, Vercel, and developer CLI accounts in seconds—just like `gh auth switch`.

`accounts` stores named profiles and switches the credentials used by your native CLIs. It supports Windows and Linux.

## Quick Start

```bash
# Install globally
npm install -g accounts-cli

# Or run without installing
npx accounts-cli
```

On first launch, `accounts` detects supported CLIs and offers to save an existing authenticated session. Create another profile with `accounts new`.

## Preview

```text
$ accounts list
Accounts status

Supabase (v2.115.0)
├─ Profiles
│  ├─ ● work (active)
   └─ ○ personal
   Credential storage: Windows Credential Manager

Vercel (v41.0.0)
├─ Profiles
   └─ ● main (active)
   Credential storage: auth.json

Run "accounts switch" to change active profile or "accounts new" to add one.

$ accounts switch
◆ Choose a CLI tool to switch
◇ Select supabase profile
⠋ Switching supabase to personal and verifying session...
✔ Switched supabase to "personal" — verified active session
```

The profile names and versions above are illustrative.

## Commands

| Command | Description |
| --- | --- |
| `accounts` | Show current tool and profile status |
| `accounts list` | Alias for `accounts status` |
| `accounts status` | Show CLI versions, saved profiles, active profile, and credential storage |
| `accounts switch` | Interactively choose a tool and profile |
| `accounts switch <tool>` | Choose a profile for `supabase` or `vercel` |
| `accounts switch <tool> <profile>` | Switch directly and verify the native session |
| `accounts new [tool]` | Create a profile and authenticate with the native CLI |
| `accounts remove [tool] [profile]` | Interactively or directly remove a saved profile |
| `accounts doctor` | Diagnose CLI availability, credential source, and authentication |
| `accounts help` | Show commands and options |
| `accounts <tool> verify` | Verify the active native CLI session without switching |
| `accounts <tool> login` | Log in natively and save the session to a named profile |
| `accounts <tool> switch [profile]` | Switch using the same selection, spinner, and verification flow |

`<tool>` is currently `supabase` or `vercel`. Supabase verification runs `supabase projects list`; Vercel verification runs `vercel whoami`.

## Security and Privacy

- Credentials and profiles remain local. Supabase credentials are read from the supported OS keychain or the native CLI token file; Vercel credentials are read from its local `auth.json`.
- Windows uses Credential Manager when the standard keyring lookup does not find the Supabase credential. Linux uses the available keyring backend or the CLI token file.
- Profile snapshots and credential backups are stored under the local `~/.accounts/` directory. Backups are created before switching overwrites an existing credential.
- Secrets are masked in diagnostics. Credential file paths are normalized in the status display.
- **No telemetry or analytics are collected.** The app makes no telemetry calls; verification commands contact the corresponding provider only when you request verification or switching.

## Contributing: Add a CLI Adapter

1. Add an adapter under `src/adapters/` implementing `ToolAdapter` from `src/adapters/base.ts`. Extend `FileStateAdapter` when the CLI stores its state in a file; override credential import/export for keychain-backed tools.
2. Give it a stable `name`, executable, login arguments, state discovery, profile import/export, diagnostics, and a safe native verification check.
3. Register the adapter in the `adapters` list in `src/index.ts` and cover discovery, switching, masking, and failures with tests under `src/`.
4. Run `npm install`, `npm run build`, and `npm test` before opening a pull request.

## Development

```bash
npm install
npm run build
npm test
```

MIT License. See [LICENSE](LICENSE).
