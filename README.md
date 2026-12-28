<p align="center">
  <img src="apps/web/assets/rawaq-ai-brand-logo.svg" alt="RawaQ AI" width="560">
</p>

<p align="center"><b>One self-hosted gateway for free AI models.</b><br>Connect your own provider keys, chat in the terminal or the web console, and run governed agents with your approval.</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#project-layout">Layout</a> ·
  <a href="#the-three-applications">Applications</a> ·
  <a href="#build-the-package">Packaging</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#development">Development</a>
</p>

## What it is

RawaQ AI sits between your projects and AI providers. Every request goes through one gateway that picks an eligible free model, checks that it answers, enforces its quota and records usage. There is no paid tier. Agents act only through roles, skills and approvals that you control; a workflow that needs approval pauses and resumes from the same step.

## Project layout

| Path | What it is |
|---|---|
| `apps/web/` | Web admin console (browser) |
| `apps/desktop/` | Desktop chat app (Electron) |
| `apps/terminal/` | Terminal: the `rawaq` command, installer and packaging |
| `apps/api/` | Server: API, gateway, database schema and migrations |
| `services/ai-runtime/` | Paired-device runtime (run separately) |
| `packages/config/`, `packages/contracts/`, `packages/shared/` | Shared libraries |
| `.github/` | CI, security scans, desktop and npm release workflows |

The three applications share no code with each other. All of them talk to the same local API.

## The three applications

| | Web admin | Terminal | Desktop |
|---|---|---|---|
| Folder | `apps/web` | `apps/terminal` | `apps/desktop` |
| For | Providers, keys, models, projects, agents, approvals, settings | Install and run the platform, chat, scripts | Chat |
| Start | `rawaq open` | `rawaq` | `npm start` in `apps/desktop` |
| Address | `http://127.0.0.1:4173` | none | native window |

The API listens on `http://127.0.0.1:3000`. Details: [web](apps/web/README.md), [terminal](apps/terminal/README.md), [desktop](apps/desktop/README.md).

## Install

Requires Node.js 22+, Git and pnpm 9.12 (`corepack enable`). The packages are **not published on npm**, so install from source.

```bash
git clone https://github.com/Mohamed-Joe/RawaQ-AI-Platform.git
cd RawaQ-AI-Platform
pnpm install --frozen-lockfile
pnpm prisma:generate
pnpm cli:build
node apps/terminal/bin/rawaq.js start
```

The last command sets up a local PostgreSQL, applies migrations, creates the administrator account (no sign-up form) and opens the console. To use a PostgreSQL server you control, first run `node apps/terminal/bin/rawaq.js install --admin-database-url URL`.

Then, in the console, paste a provider key and press Connect.

## Build the package

One npm package contains the terminal, the server, the web console and the migrations.

```bash
cd apps/terminal
npm pack                                   # builds, then writes rawaq-ai-0.1.3.tgz
npm install --global ./rawaq-ai-0.1.3.tgz  # gives the `rawaq` command
rawaq start
```

Desktop installers are built separately, on the target operating system:

```bash
cd apps/desktop
npm install
npm run dist:linux   # or dist:win, dist:mac; output in release/
```

Installers are unsigned. The app needs the `rawaq` command already installed.

## Commands

`rawaq help` is the complete, always-current list.

| Group | Commands |
|---|---|
| Start | `install`, `start`, `open`, `account`, `passwd` |
| Control | `stop`, `restart`, `status`, `url`, `api-url`, `logs`, `doctor`, `config` |
| Data | `migrate`, `backup`, `restore`, `update`, `rollback`, `uninstall` |
| Chat | `rawaq`, `rawaq -p "question"` |
| Catalog (after `rawaq login`) | `skills`, `roles`, `plugins`, `agents`, `providers`, `models`, `verify`, `approvals`, `plan` |

`update` and `rollback` need published npm versions, so they do not work at present.

## Data

Kept outside the project, in `~/.local/share/rawaq` (Linux), `~/Library/Application Support/RawaQ` (macOS) or `%LOCALAPPDATA%\RawaQ` (Windows): `config.env`, `state/`, `logs/`, `backups/`. `RAWAQ_HOME` overrides it.

## How it works

1. A user, workflow step or agent sends a request to a project. Nothing talks to a provider directly.
2. The gateway filters models by capability and context window, ranks them, and re-checks the choice: provider healthy, model enabled, proven free, quota.
3. A model that asks for payment is blocked and excluded.
4. The key is stored encrypted and decrypted only for that call. On a retryable failure the next model is tried.

Projects and tenants are separated by PostgreSQL row-level security.

## Development

| Task | Command |
|---|---|
| Type check | `pnpm typecheck && pnpm runtime:typecheck` (build `@rawaq/shared` first on a clean checkout) |
| Check the terminal | `pnpm cli:check` |
| Build API, web, terminal | `pnpm api:build`, `pnpm web:build`, `pnpm cli:build` |
| Validate the database schema | `pnpm prisma:validate` |

The repository holds no automated tests; they are kept outside it.

## Status

Pre-release. Verified by the project on Linux; CI also builds on Windows and macOS. Desktop installers are unsigned and not yet verified on clean machines. Live streaming and several providers have not been tested with real keys. Image input is not supported through the gateway.

## Security and license

See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md). Licensed under Apache-2.0.

© 2027 RawaQ AI Platform. All rights reserved.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/assets/signature-dark.svg">
    <img src="apps/web/assets/signature-light.svg" alt="Signature of Mr. Joe, copyright 2027" width="260">
  </picture>
</p>
