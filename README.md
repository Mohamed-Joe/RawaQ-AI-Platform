<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="apps/web/assets/rawaq-ai-logo-light.svg">
    <img src="apps/web/assets/rawaq-ai-logo-dark.svg" alt="RawaQ AI" width="520">
  </picture>
</p>

<p align="center"><b>One self-hosted gateway for free AI models.</b></p>

<p align="center">
  <img src="docs/os/linux.svg" alt="Linux" width="40">&nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/os/macos.svg" alt="macOS" width="40">&nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/os/windows.svg" alt="Windows" width="40">
</p>

<p align="center">
  <a href="#install"><img src="https://img.shields.io/badge/Install-161b22?style=for-the-badge&logo=npm&logoColor=58a6ff" alt="Install"></a>
  <a href="#desktop"><img src="https://img.shields.io/badge/Desktop-161b22?style=for-the-badge&logo=electron&logoColor=58a6ff" alt="Desktop"></a>
  <a href="#console"><img src="https://img.shields.io/badge/Web%20console-161b22?style=for-the-badge&logo=googlechrome&logoColor=58a6ff" alt="Web console"></a>
  <a href="#providers"><img src="https://img.shields.io/badge/Providers-161b22?style=for-the-badge&logo=openai&logoColor=58a6ff" alt="Providers"></a>
  <a href="#connections"><img src="https://img.shields.io/badge/Connections-161b22?style=for-the-badge&logo=zapier&logoColor=58a6ff" alt="Connections"></a>
  <a href="#commands"><img src="https://img.shields.io/badge/Commands-161b22?style=for-the-badge&logo=gnubash&logoColor=58a6ff" alt="Commands"></a>
  <a href="#developers"><img src="https://img.shields.io/badge/Developers-161b22?style=for-the-badge&logo=github&logoColor=58a6ff" alt="Developers"></a>
</p>

RawaQ AI sits between your projects and AI providers. Every request goes through one gateway that picks an eligible free model, checks that it answers, enforces its quota and records usage. Paid models are a separate section, off by default: they run only with your own API key, your authorization, a monthly limit and the prices you enter, and only when a request names them (`paid:provider/model`, `/image`, `/video`). Agents act only through roles, skills and approvals that you control; a workflow that needs approval pauses and resumes from the same step.

<a name="install"></a>

## <img src="docs/icons/package.svg" width="24" alt=""> Install

RawaQ AI ships as **one npm package**, `rawaq-ai`, installed globally. It contains the terminal, the server, the web console and the database migrations.

> **Not published yet.** The command below works once version 1.0.0 is on npm.

```bash
npm install --global rawaq-ai
rawaq start
```

| | |
|---|---|
| Requirements | Node.js 22+ with npm |
| Systems | Linux, macOS, Windows (verified on Linux) |
| First run | sets up a local PostgreSQL, applies migrations, creates the administrator account and opens the console |
| Update | `rawaq update` |
| Remove | `rawaq uninstall`, then `npm uninstall --global rawaq-ai` |

<a name="desktop"></a>

## <img src="docs/icons/monitor.svg" width="24" alt=""> Desktop app

A chat app for the platform. It needs the `rawaq` command on the same computer.

| System | Installer |
|---|---|
| <img src="docs/os/linux.svg" alt="" width="16"> Linux (x64) | AppImage, deb, rpm |
| <img src="docs/os/macos.svg" alt="" width="16"> macOS (Apple silicon and Intel) | dmg, zip |
| <img src="docs/os/windows.svg" alt="" width="16"> Windows (x64) | setup .exe |

Installers will be on the [Releases](https://github.com/Mohamed-Joe/RawaQ-AI-Platform/releases) page. They are unsigned.

<p align="center"><img src="docs/screenshots/desktop-chat.png" alt="Desktop chat" width="880"></p>
<p align="center"><img src="docs/screenshots/desktop-settings.png" alt="Desktop settings" width="880"></p>

<a name="console"></a>

## <img src="docs/icons/layout-dashboard.svg" width="24" alt=""> Web console

`rawaq open` opens it at `http://127.0.0.1:4173`: providers, keys, models, projects, agents, approvals and settings.

<p align="center"><img src="docs/screenshots/web-dashboard.png" alt="Overview" width="880"></p>

<details>
<summary>More screens</summary>

<p align="center"><img src="docs/screenshots/web-providers.png" alt="providers" width="880"></p>

<p align="center"><img src="docs/screenshots/web-models.png" alt="models" width="880"></p>

<p align="center"><img src="docs/screenshots/web-integrations.png" alt="integrations" width="880"></p>

<p align="center"><img src="docs/screenshots/web-settings.png" alt="settings" width="880"></p>

</details>

<sub>Screens show demo data.</sub>

<a name="providers"></a>

<a name="languages"></a>

### <img src="docs/icons/languages.svg" width="20" alt=""> Languages

The web console, the desktop app and the terminal all switch between the same 12 languages: English, 中文, हिन्दी, Español, Français, العربية, বাংলা, Português, Русский, اردو, Deutsch and 日本語. Arabic and Urdu switch the layout to right-to-left. Each language shows its country flag, the language in use is marked, and a short confirmation appears when you switch.

- **Web console:** the language menu in the header. The choice is remembered in the browser.
- **Desktop app:** Settings, General, Language. The choice is saved in the app settings.
- **Terminal:** `rawaq lang` lists the languages and marks the current one, `rawaq lang <code>` (or `/lang <code>` in a chat) saves a new one. The order is: `RAWAQ_LANG`, the saved choice, the system locale, English.

Each language is one JSON file of the form `{ "English text": "translation" }`, where `{0}`, `{1}` stand for values filled in at run time: `apps/web/src/locales/<code>.json`, `apps/desktop/src/locales/<code>.json` and `apps/terminal/lib/locales/<code>.json`. To fix or add a translation, edit the file. Text with no translation shows in English. Product and provider names, command names and flags, database and administration messages, and the text sent to models stay in English.

## <img src="docs/icons/plug.svg" width="24" alt=""> Providers

Providers are third-party services. You create an account and a key with them; their terms, limits and availability are theirs.

1. Open the console: `rawaq open`.
2. Go to **Providers** and choose one (OpenRouter, Groq, Cerebras, Mistral, Cohere, Google AI Studio, NVIDIA NIM, Cloudflare Workers AI, Hugging Face and more).
3. Paste the key and press **Connect**. The key is stored encrypted.
4. **Models** lists what you can use. Only models proven free are called, unless a request names a paid one you turned on under **Paid providers**.

**Paid providers and content platforms:** the **Paid providers** page lists chat, image, video, editing and 3D platforms with their official logos and a filter by kind. Replicate and fal (and OpenAI-compatible image endpoints) can be connected with an API key; the other platforms are marked "Not routed yet" and link to their own sign-up page. **Third-party platforms** is a directory of other AI tools with links to their official sites. **Overview > Live activity** shows the providers that passed their last test and the request path to each.

**Terminal:** a large paste (1500 characters or 15 lines) shows as one short tag and is also saved as a text file in the RawaQ data folder; the full text is still sent. Layouts follow the real terminal width.

**Local models:** Ollama, LM Studio, vLLM and SGLang run on your own computer and need no API key. Start the server, then press Connect. Local gateways such as LiteLLM can be connected the same way. No model is downloaded for you.

<a name="connections"></a>

## <img src="docs/icons/link.svg" width="24" alt=""> Connections

**Your own apps and editors.** The local API speaks OpenAI and Anthropic shapes, with a RawaQ project key sent as `x-api-key` or `Authorization: Bearer`:

- `GET http://127.0.0.1:3000/v1/models`<br>model list
- `POST /v1/chat/completions`<br>OpenAI chat
- `POST /v1/responses`<br>OpenAI responses
- `POST /v1/messages`<br>Anthropic messages

Messages may carry up to 4 inline pictures (PNG, JPEG, WebP, GIF); a model with vision must be enabled. Videos are sent as still frames.

**Accounts.** On the **Integrations** page you sign in to GitHub, GitLab, Slack, Discord, Notion, Linear or Dropbox on the service's own site. Each service first needs a registered app (client ID) with the redirect address the page shows; this is done once. Sign-ins are stored encrypted.

**MCP.** Connecting MCP servers is not available yet.

<a name="build-the-package"></a>

## <img src="docs/icons/hammer.svg" width="24" alt=""> Build the package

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

<a name="commands"></a>

## <img src="docs/icons/terminal.svg" width="24" alt=""> Commands

`rawaq help` is the complete, always-current list.

| Group | Commands |
|---|---|
| Start | `install`, `start`, `open`, `account`, `passwd` |
| Control | `stop`, `restart`, `status`, `url`, `api-url`, `logs`, `doctor`, `config` |
| Data | `migrate`, `backup`, `restore`, `update`, `rollback`, `uninstall` |
| Chat | `rawaq`, `rawaq -p "question"` |
| Catalog (after `rawaq login`) | `skills`, `roles`, `plugins`, `agents`, `providers`, `models`, `verify`, `approvals`, `plan` |

`update` and `rollback` work with versions published on npm.

<a name="data"></a>

## <img src="docs/icons/database.svg" width="24" alt=""> Data

- **Settings and keys (`config.env`), skills, plugins, extensions, downloads**
  - Linux: `~/.config/rawaq`
  - macOS: `~/Library/Application Support/RawaQ`
  - Windows: `%LOCALAPPDATA%\RawaQ`
- **State, logs, backups**
  - Linux: `~/.local/share/rawaq`
  - macOS: `~/Library/Application Support/RawaQ`
  - Windows: `%LOCALAPPDATA%\RawaQ`

`RAWAQ_HOME` moves everything to one folder.

<a name="security"></a>

## <img src="docs/icons/shield.svg" width="24" alt=""> How it works and security

1. A user, workflow step or agent sends a request to a project. Nothing talks to a provider directly.
2. The gateway filters models by capability and context window, ranks them, and re-checks the choice: provider healthy, model enabled, proven free, quota.
3. A model that asks for payment is blocked and excluded.
4. The key is stored encrypted and decrypted only for that call. On a retryable failure the next model is tried.

Projects and tenants are separated by PostgreSQL row-level security.

See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md).

<a name="developers"></a>

## <img src="docs/icons/code.svg" width="24" alt=""> Developers

Cloning the repository is for working on the source code. It is not how the product is installed.

```bash
git clone https://github.com/Mohamed-Joe/RawaQ-AI-Platform.git
cd RawaQ-AI-Platform
corepack enable
pnpm install --frozen-lockfile
pnpm prisma:generate
pnpm cli:build
```

Needs Git and pnpm 9.12. Run from source with `node apps/terminal/bin/rawaq.js start`; build the package file with `npm pack` in `apps/terminal`.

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

<a name="the-three-applications"></a>

## <img src="docs/icons/boxes.svg" width="24" alt=""> The three applications

- **Web admin**
  - Folder: `apps/web`
  - For: Providers, keys, models, projects, agents, approvals, settings
  - Start: `rawaq open`
  - Address: `http://127.0.0.1:4173`
- **Terminal**
  - Folder: `apps/terminal`
  - For: Install and run the platform, chat, scripts
  - Start: `rawaq`
  - Address: none
- **Desktop**
  - Folder: `apps/desktop`
  - For: Chat
  - Start: `npm start` in `apps/desktop`
  - Address: native window

The API listens on `http://127.0.0.1:3000`. Details: [web](apps/web/README.md), [terminal](apps/terminal/README.md), [desktop](apps/desktop/README.md).

| Task | Command |
|---|---|
| Type check | `pnpm typecheck && pnpm runtime:typecheck` (build `@rawaq/shared` first on a clean checkout) |
| Check the terminal | `pnpm cli:check` |
| Build API, web, terminal | `pnpm api:build`, `pnpm web:build`, `pnpm cli:build` |
| Validate the database schema | `pnpm prisma:validate` |

The repository holds no automated tests; they are kept outside it.

<a name="support"></a>

## <img src="docs/icons/life-buoy.svg" width="24" alt=""> Versions and support

| Version | Status |
|---|---|
| 1.0.0 | First version, not yet published |

Questions and bugs: [GitHub issues](https://github.com/Mohamed-Joe/RawaQ-AI-Platform/issues). Desktop installers are not yet verified on clean machines. Live streaming, several providers and picture input have not been tested with real keys.

Licensed under [Apache-2.0](LICENSE).

© 2026 RawaQ AI Platform. All rights reserved.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/assets/signature-dark.svg">
    <img src="apps/web/assets/signature-light.svg" alt="Signature of Mr. Joe, copyright 2026" width="260">
  </picture>
</p>
