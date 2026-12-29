# rawaq-ai (CLI: `rawaq`)

Install, run, update and manage [RawaQ AI](https://softwaredeveloperai.cloud) from npm. One package contains the API, the web console, database migrations and the `rawaq` command.

This package is not on npm. Build it from a source checkout, then install the file:

```bash
pnpm install --frozen-lockfile && pnpm prisma:generate
cd apps/terminal && npm pack
npm install --global ./rawaq-ai-1.0.0.tgz
rawaq start
```

Requirements: Node.js 22+ with npm (Linux, macOS or Windows). `rawaq` sets up its own local PostgreSQL; `rawaq install --admin-database-url URL` uses a server you control instead. It never downloads AI models and never drops an external database.

![Terminal](../../docs/screenshots/terminal.png)

## Commands

`rawaq help` is the full, always-current list. Main groups:

- Start: `install`, `start`, `open`, `account`, `passwd`
- Control: `stop`, `restart`, `status`, `url`, `api-url`, `logs`, `doctor`, `config`
- Data: `migrate`, `backup`, `restore`, `update`, `rollback`, `uninstall`
- Catalog (after `rawaq login`): `skills`, `roles`, `plugins`, `agents`, `approvals`, `plan`

The administrator account is created for you on the first `rawaq start`; there is no sign-up form. `rawaq open` signs you in to the web console with a one-time link.

## Behavior and limits

- `start` launches a background supervisor that runs the API and web console and restarts either with exponential backoff if it crashes. It does not start at boot; use your OS service manager if you need that.
- `update` and `rollback` need published npm versions, so they do not work at present. `update` checks npm, takes a verified PostgreSQL backup (needs `BACKUP_DATABASE_URL`, a role with `BYPASSRLS`), stops services, installs the new version, migrates and restarts. On failure it reinstalls the previous version and tells you how to restore the backup. Database migrations are forward-only.
- Configuration, provider keys and project data live in the per-user data directory (`RAWAQ_HOME` overrides it) and survive updates and `uninstall` unless you pass `--purge`.
- The application refuses to run with a PostgreSQL superuser or `BYPASSRLS` role, because tenant isolation depends on row-level security.
- The Linux execution Runtime (`services/ai-runtime`) is not managed by this CLI.
- Status: pre-release. Verified on Linux only; not yet verified on clean Windows/macOS machines.

License: Apache-2.0. © 2027 RawaQ AI Platform. All rights reserved.

## Interactive session

Run `rawaq` in a terminal to open the chat: the pinned logo, a message box with a status line (model, folder, tools, tokens), and `/` commands (`/help`, `/model`, `/attach`, `/folders`, `/skill`, `/sessions`, `/resume`, `/rename`, `/hide`, `/restore`, `/history`, `/save`, `/update`, `/exit`). Esc interrupts a reply.

- First run: signs you in and creates a key for this terminal, stored privately and never printed.
- A folder is read only after you trust it; secret files such as `.env` are never read; writing files and running commands ask every time.
- `rawaq -p "question"` prints one answer for scripts.
- Settings are in `~/.config/rawaq` on Linux, next to your skills, plugins, extensions and downloads.
