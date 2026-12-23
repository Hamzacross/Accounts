# accounts-cli

[![npm version](https://img.shields.io/npm/v/accounts-cli.svg)](https://www.npmjs.com/package/accounts-cli)
[![npm downloads](https://img.shields.io/npm/dm/accounts-cli.svg)](https://www.npmjs.com/package/accounts-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Manage multiple Supabase, Vercel, Cloudflare, and AWS CLI accounts in one place.

`accounts` manages named profiles and native authentication for your CLIs. Cloudflare uses native, directory-scoped profiles. AWS uses existing AWS CLI named profiles and records a selection without copying or modifying AWS credentials; set `AWS_PROFILE=<name>` in the shell running AWS commands to select it. It supports Windows and Linux.

## Quick Start

```bash
# Install globally
npm install -g accounts-cli

# Or run without installing
npx accounts-cli
```

Requires Node.js `^22.23.0`, `^24.22.0`, or `^26.12.0` for the bundled Cloudflare CLI. Verified with Node.js 26.12.1. No separate Cloudflare CLI installation is required.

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
| `accounts switch <tool>` | Choose a profile for `supabase`, `vercel`, `cloudflare`, or `aws` |
| `accounts switch <tool> <profile>` | Switch directly and verify the native session |
| `accounts new [tool]` | Create a profile and authenticate with the native CLI |
| `accounts remove [tool] [profile]` | Interactively or directly remove a saved profile |
| `accounts package [name]` | List saved packages and their profile mappings |
| `accounts package new [name]` | Create a package by selecting tools and profiles |
| `accounts package list` | List saved packages and flag missing profiles |
| `accounts package edit [name]` | Change the tools and profiles in a package |
| `accounts package remove [name]` | Remove a package without deleting profiles or native credentials |
| `accounts package switch [name]` | Switch and verify every profile in a package together |
| `accounts doctor` | Diagnose CLI availability, credential source, and authentication |
| `accounts help` | Show commands and options |
| `accounts <tool> verify` | Verify the active native CLI session without switching |
| `accounts <tool> login` | Log in natively and save the session to a named profile |
| `accounts <tool> switch [profile]` | Switch using the same selection, spinner, and verification flow |

`<tool>` is `supabase`, `vercel`, `cloudflare`, or `aws`. Supabase verification runs `supabase projects list`; Vercel uses `vercel whoami`; Cloudflare manages named profiles and binds the selection to the current directory; AWS verifies an existing named profile with `aws sts get-caller-identity --profile <name>`. AWS switching does not modify the parent shell: use `AWS_PROFILE=<name> aws ...` for subsequent commands.

### Packages

A package groups profiles from different tools so they can be switched and verified together. Run `accounts package new`, select the tools, then choose the profile for each tool. For example, a `work` package can map `supabase=work`, `vercel=Main`, and `cloudflare=main`. Run `accounts package switch work` to activate all of them at once. `accounts package list` shows saved packages and marks any profile that was later removed; `accounts package edit` changes the mapping and `accounts package remove` deletes only the package.

## Security and Privacy

- Credentials and profiles remain local. Supabase credentials are read from the supported OS keychain or native token file; Vercel credentials from its local `auth.json`; Cloudflare profiles remain in the native Cloudflare auth store; AWS named profiles remain in the AWS CLI config and credentials files.
- Windows uses Credential Manager when the standard keyring lookup does not find the Supabase credential. Linux uses the available keyring backend or the CLI token file.
- Profile snapshots and credential backups are stored under the local `~/.accounts/` directory. Backups are created before switching overwrites an existing credential. Vercel CLI rotates access and refresh tokens; `accounts` writes the refreshed credentials back to the active Vercel profile before switching away so saved profiles stay usable.
- Secrets are masked in diagnostics. Credential file paths are normalized in the status display.
- **No telemetry or analytics are collected.** The app makes no telemetry calls; verification commands contact the corresponding provider only when you request verification or switching.

## Contributing: Add a CLI Adapter

1. Add an adapter under `src/adapters/` implementing `ToolAdapter` from `src/adapters/base.ts`. Extend `FileStateAdapter` when the CLI stores its state in a file; use the native profile API where available.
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
