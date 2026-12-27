# rawaq-ai (CLI: `rawaq`)

Install, run, update and manage [RawaQ AI](https://softwaredeveloperai.cloud) from npm. One package contains the API, the web console, database migrations and the `rawaq` command.

```bash
npm install --global rawaq-ai
rawaq install --admin-database-url "postgresql://admin:PASSWORD@127.0.0.1:5432/rawaq_ai_platform"
rawaq start
rawaq url
```

Requirements: Node.js 22+, npm and a PostgreSQL server you control (Linux, macOS or Windows). The CLI never installs PostgreSQL, never downloads AI models and never drops your database.

## Commands

`rawaq help` is the full, always-current list. Main groups:

- Start: `install`, `start`, `open`, `account`, `passwd`
- Control: `stop`, `restart`, `status`, `url`, `api-url`, `logs`, `doctor`, `config`
- Data: `migrate`, `backup`, `restore`, `update`, `rollback`, `uninstall`
- Catalog (after `rawaq login`): `skills`, `roles`, `plugins`, `agents`, `approvals`, `plan`

The administrator account is created for you on the first `rawaq start`; there is no sign-up form. `rawaq open` signs you in to the web console with a one-time link.

## Behavior and limits

- `start` launches a background supervisor that runs the API and web console and restarts either with exponential backoff if it crashes. It does not start at boot; use your OS service manager if you need that.
- `update` checks npm, takes a verified PostgreSQL backup (needs `BACKUP_DATABASE_URL`, a role with `BYPASSRLS`), stops services, installs the new version, migrates and restarts. On failure it reinstalls the previous version and tells you how to restore the backup. Database migrations are forward-only.
- Configuration, provider keys and project data live in the per-user data directory (`RAWAQ_HOME` overrides it) and survive updates and `uninstall` unless you pass `--purge`.
- The application refuses to run with a PostgreSQL superuser or `BYPASSRLS` role, because tenant isolation depends on row-level security.
- The Linux execution Runtime (`services/ai-runtime`) is not managed by this CLI.
- Status: pre-release. Verified on Linux only; not yet verified on clean Windows/macOS machines.

License: Apache-2.0. © 2027 RawaQ AI Platform. All rights reserved.

## Interactive session

Run `rawaq` in a terminal (no arguments) to open the session: the platform mark, a status line, streaming chat with the free models through the local gateway (FREE tier only), and slash commands (`/help`, `/model`, `/tools`, `/sessions`, `/resume`, `/status`, `/start`, `/stop`, `/exit`).

- First run: signs you in once, lets you pick a project and creates a project key for this terminal. The key is stored privately (mode 0600) and is never printed.
- Tools: `list_dir` and `read_file` run on their own inside the current folder (secret files such as `.env` and keys are never read); `write_file` and `run_command` ask for your approval every time. Commands are refused when rawaq runs as root, and a short forbidden list cannot be approved.
- `rawaq -p "question"` prints one answer for scripts (read-only tools, nothing can be approved).
- Conversations are saved per project (`/sessions`, `rawaq --resume`). Not yet tested against Claude Code-style long agent runs or a real provider.
