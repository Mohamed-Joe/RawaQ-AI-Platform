<p align="center">
  <img src="apps/web/assets/rawaq-ai-brand-logo.svg" alt="RawaQ AI" width="560">
</p>

<p align="center"><b>One self-hosted gateway for free AI models.</b><br>Connect your own provider keys, chat in the terminal or the desktop app, manage everything in the web console.</p>

<p align="center">
  <img src="docs/os/linux.svg" alt="Linux" width="44">&nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/os/macos.svg" alt="macOS" width="44">&nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/os/windows.svg" alt="Windows" width="44">
</p>

<p align="center"><b>Version 1.0.0</b> · first release · Apache-2.0</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> ·
  <a href="#install">Install</a> ·
  <a href="#download-and-release">Download</a> ·
  <a href="#providers">Providers</a> ·
  <a href="#connecting-outside-tools">Connections</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#versions-and-support">Support</a>
</p>

## Screenshots

The real interfaces, filled with demo data.

### Terminal

<p align="center"><img src="docs/screenshots/terminal.png" alt="RawaQ AI terminal chat" width="720"></p>

Pinned logo, a chat box, `/` commands, folder trust before any file is read, and `/attach` for text, Word, pictures and video frames.

### Desktop app

<p align="center"><img src="docs/screenshots/desktop-chat.png" alt="Desktop chat" width="880"></p>

<p align="center"><img src="docs/screenshots/desktop-settings.png" alt="Desktop settings" width="880"></p>

### Web admin console

<p align="center"><img src="docs/screenshots/web-dashboard.png" alt="Overview" width="880"></p>

<p align="center"><img src="docs/screenshots/web-providers.png" alt="Providers" width="880"></p>

<p align="center"><img src="docs/screenshots/web-models.png" alt="Models" width="880"></p>

<p align="center"><img src="docs/screenshots/web-integrations.png" alt="Integrations" width="880"></p>

<p align="center"><img src="docs/screenshots/web-settings.png" alt="Settings" width="880"></p>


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
| `docs/` | Screenshots and logos used by this page |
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

Then, in the console, paste a provider key and press Connect (see [Providers](#providers)).

### Run it every day

```bash
npm install --global ./apps/terminal   # after `pnpm cli:build`; gives the `rawaq` command
rawaq start        # services
rawaq open         # web console, http://127.0.0.1:4173
rawaq              # chat in the terminal
```

Desktop app:

```bash
cd apps/desktop
npm install
npm start
```

## Download and release

| Way | How |
|---|---|
| Clone | `git clone https://github.com/Mohamed-Joe/RawaQ-AI-Platform.git` |
| Clone this version | `git clone --branch v1.0.0 https://github.com/Mohamed-Joe/RawaQ-AI-Platform.git` |
| ZIP of the source | **Code → Download ZIP** on the repository page |
| Desktop installers | the [Releases](https://github.com/Mohamed-Joe/RawaQ-AI-Platform/releases) page, once 1.0.0 is published |

| System | Desktop installer |
|---|---|
| <img src="docs/os/linux.svg" alt="" width="16"> Linux (x64) | AppImage, deb, rpm |
| <img src="docs/os/macos.svg" alt="" width="16"> macOS (Apple silicon and Intel) | dmg, zip |
| <img src="docs/os/windows.svg" alt="" width="16"> Windows (x64) | setup .exe |

Installers are built by GitHub Actions when a `v*` tag is pushed, and are unsigned, so macOS and Windows show a warning. The desktop app needs the `rawaq` command installed on the same computer.

### Updates

The terminal checks a git checkout for new commits. It shows where they come from and what changed, and installs them only after you choose to trust them (`/update`).

## Providers

Providers are third-party services. You create an account and a key with them; their terms, limits and availability are theirs.

1. Open the console: `rawaq open`.
2. Go to **Providers** and choose one (OpenRouter, Groq, Cerebras, Mistral, Cohere, Google AI Studio, NVIDIA NIM, Cloudflare Workers AI, Hugging Face and more).
3. Paste the key and press **Connect**. The key is stored encrypted.
4. **Models** lists what you can use. Only models proven free are called.

**Local models:** Ollama, LM Studio, vLLM and SGLang run on your own computer and need no API key. Start the server, then press Connect. Local gateways such as LiteLLM can be connected the same way. No model is downloaded for you.

## Connecting outside tools

**Your own apps and editors.** The local API speaks OpenAI and Anthropic shapes, with a RawaQ project key sent as `x-api-key` or `Authorization: Bearer`:

| Endpoint | Shape |
|---|---|
| `GET http://127.0.0.1:3000/v1/models` | model list |
| `POST /v1/chat/completions` | OpenAI chat |
| `POST /v1/responses` | OpenAI responses |
| `POST /v1/messages` | Anthropic messages |

Messages may carry up to 4 inline pictures (PNG, JPEG, WebP, GIF); a model with vision must be enabled. Videos are sent as still frames.

**Accounts.** On the **Integrations** page, GitHub, GitLab, Slack, Discord, Notion, Linear and Dropbox link with an access token from your own account. The token is checked with the service and stored encrypted. Other services on that page open their own setup page.

**MCP.** Connecting MCP servers is not available yet.

## Build the package

One npm package contains the terminal, the server, the web console and the migrations.

```bash
cd apps/terminal
npm pack                                   # builds, then writes rawaq-ai-1.0.0.tgz
npm install --global ./rawaq-ai-1.0.0.tgz  # gives the `rawaq` command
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

`rawaq update` and `rawaq rollback` need published npm versions, so they do not work at present; use `/update` in the terminal chat from a git checkout.

## Data

| What | Linux | macOS | Windows |
|---|---|---|---|
| Settings and keys (`config.env`), skills, plugins, extensions, downloads | `~/.config/rawaq` | `~/Library/Application Support/RawaQ` | `%LOCALAPPDATA%\RawaQ` |
| State, logs, backups | `~/.local/share/rawaq` | `~/Library/Application Support/RawaQ` | `%LOCALAPPDATA%\RawaQ` |

`RAWAQ_HOME` moves everything to one folder.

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

## Versions and support

| Version | Date | Notes |
|---|---|---|
| 1.0.0 | December 2026 | First release |

Requirements: Node.js 22+, Git, pnpm 9.12. Questions and bugs: [GitHub issues](https://github.com/Mohamed-Joe/RawaQ-AI-Platform/issues). Security reports: see [SECURITY.md](SECURITY.md).

Verified by the project on Linux; CI also builds on Windows and macOS. Desktop installers are unsigned and not yet verified on clean machines. Live streaming and several providers have not been tested with real keys. Picture input has not been tested with a real provider. Terminal updates have not been applied end to end.

## Security and license

See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md). Licensed under Apache-2.0.

© 2027 RawaQ AI Platform. All rights reserved.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/assets/signature-dark.svg">
    <img src="apps/web/assets/signature-light.svg" alt="Signature of Mr. Joe, copyright 2027" width="260">
  </picture>
</p>
