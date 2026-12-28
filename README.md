<p align="center">
  <img src="apps/web/assets/rawaq-ai-brand-logo.svg" alt="RawaQ AI" width="560">
</p>

<p align="center"><b>One self-hosted gateway for free AI models.</b><br>Connect your own provider keys, chat in the terminal or the web console, and run governed agents with your approval.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/rawaq-ai"><img src="https://img.shields.io/npm/v/rawaq-ai?label=rawaq-ai&logo=npm&color=cb3837" alt="npm version"></a>
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache 2.0">
  <img src="https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white" alt="Node.js 22+">
  <img src="https://img.shields.io/badge/models-free%20by%20default-2ea44f" alt="Free models by default">
  <img src="https://img.shields.io/badge/status-pre--release-orange" alt="Pre-release">
</p>

<p align="center">
  <a href="https://softwaredeveloperai.cloud">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="#use-it">Use it</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#status">Status</a>
</p>

## What it is

RawaQ AI sits between your projects and AI providers. Every request goes through one gateway that picks an eligible model (free unless the request names the paid tier), checks that it answers, enforces its quota and records usage. Agents act only through roles, skills and approvals that you control.

- **Free by default, paid strictly separate.** Free requests never reach a paid model. The paid tier is off until the owner enables it, authorizes spending, sets a monthly limit and enters model prices; a request uses it only by naming it (`paid:provider/model` or `paid:auto`).
- **Bring your own keys.** Paste a provider key in the web console and press Connect. The key is verified automatically and stored encrypted.
- **Web console and terminal.** One package gives you the API, the console and the `rawaq` command.
- **Governed agents.** Roles and skills are JSON. Anything external or irreversible needs a single-use approval from you.
- **Isolated data.** Tenants and projects are separated by PostgreSQL row-level security.

## Install

Requires Node.js 22+ and a PostgreSQL server you control. The CLI never installs PostgreSQL, never downloads models and never drops your database.

**Linux and macOS**

```bash
npm install --global rawaq-ai
export RAWAQ_ADMIN_DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/postgres"
rawaq install
rawaq start
```

**Windows (PowerShell)**

```powershell
npm install --global rawaq-ai
$env:RAWAQ_ADMIN_DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/postgres"
rawaq install
rawaq start
```

`rawaq start` creates the administrator account for you (no sign-up form) and opens the console. Run `rawaq account` to see how to sign in.

**Desktop app:** `npm install --global rawaq-ai-desktop`, then `rawaq-ai-desktop`.

## Use it

| Where | How |
|---|---|
| Web console | `rawaq open` opens it already signed in with a one-time link |
| Terminal chat | `rawaq` for an interactive session, `rawaq -p "question"` for one answer |
| Other tools | Point OpenAI- or Anthropic-compatible clients at the local API with a project key |

## Commands

`rawaq help` is the complete, always-current list.

| Group | Commands |
|---|---|
| Start | `install`, `start`, `open`, `account`, `passwd` |
| Control | `stop`, `restart`, `status`, `url`, `api-url`, `logs`, `doctor`, `config` |
| Data | `migrate`, `backup`, `restore`, `update`, `rollback`, `uninstall` |
| Catalog (after `rawaq login`) | `skills`, `roles`, `plugins`, `agents`, `approvals`, `plan` |

## How it works

1. A user, workflow step or agent sends a request to a project. Nothing talks to a provider directly.
2. The gateway filters models by capability and context window, ranks them, and re-checks the choice: provider healthy, model enabled, free tier, quota.
3. Before a model is used, it is probed once; a model that asks for payment is blocked and excluded.
4. The key is decrypted only for that call. On a retryable failure the next best model is tried.

Free quotas are enforced per tenant and model from the limits stored for each approved model. Provider names and logos belong to their owners and imply no partnership.

## Status

Pre-release. The API, web console and CLI run on Linux and are published on npm. Not yet verified: clean installs on Windows and macOS, desktop installers (unsigned), and long end-to-end agent runs against a live provider. The owner removed automated test suites, so changes are checked by build, type, dependency and security checks.

## Security and license

See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md). Licensed under Apache-2.0.

© 2027 RawaQ AI Platform. All rights reserved.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/assets/signature-dark.svg">
    <img src="apps/web/assets/signature-light.svg" alt="Signature of Mr. Joe, copyright 2027" width="260">
  </picture>
</p>
