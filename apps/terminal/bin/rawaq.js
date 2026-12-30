#!/usr/bin/env node
import * as commands from "../lib/commands.js";
import * as remote from "../lib/remote.js";
import { chat, chatKey, providersCheck } from "../lib/chat.js";
import { runTool } from "../lib/external-tools.js";
import { banner, steps } from "../lib/ui.js";
import { CliError, VERSION } from "../lib/core.js";
import { T } from "../lib/i18n.js";

const argv = process.argv.slice(2);
// No command in a terminal opens the interactive session; chat options and -p work without typing "chat".
const CHAT_FLAGS = new Set(["-p", "--print", "--model", "--resume", "--no-tools"]);
const [command = process.stdin.isTTY && process.stdout.isTTY ? "chat" : "help", ...args] = CHAT_FLAGS.has(argv[0]) ? ["chat", ...argv] : argv;

const table = {
  install: () => commands.install(args),
  start: () => commands.start(args),
  open: () => commands.openConsole(args),
  desktop: () => commands.openConsole(args),
  passwd: () => commands.passwd(),
  account: () => commands.account(),
  stop: () => commands.stop(),
  restart: () => commands.restart(),
  status: () => commands.status(),
  update: () => commands.update(args),
  rollback: () => commands.rollback(args),
  doctor: () => commands.doctor(),
  logs: () => commands.logs(args),
  config: () => commands.config(args),
  backup: () => commands.backup(args),
  restore: () => commands.restore(args),
  migrate: () => commands.migrate(),
  url: () => commands.urls("web"),
  "api-url": () => commands.urls("api"),
  lang: () => commands.lang(args),
  language: () => commands.lang(args),
  version: () => process.stdout.write(`${VERSION}\n`),
  "--version": () => process.stdout.write(`${VERSION}\n`),
  uninstall: () => commands.uninstall(args),
  login: () => remote.login(args),
  logout: () => remote.logout(),
  skills: () => remote.skills(args),
  roles: () => remote.roles(args),
  plugins: () => remote.plugins(args),
  integrations: () => remote.integrations(),
  agents: () => remote.agents(args),
  approvals: () => remote.approvals(args),
  verify: () => remote.verify(args),
  providers: () => remote.providers(args),
  models: () => remote.models(args),
  plan: () => remote.plan(args),
  chat: () => chat(args),
  "chat-key": () => chatKey(args),
  tool: () => runTool(args),
  "providers-check": () => providersCheck(),
  "catalog-json": () => remote.catalogJson(),
  about: () => process.stdout.write(banner({ version: VERSION }) + steps("Get started", [["rawaq install", T("set up this computer")], ["rawaq start", T("open the web console")], ["rawaq", T("chat in the terminal")], ["rawaq help", T("all commands")]])),
  help: () => process.stdout.write((process.stdout.isTTY ? banner({ version: VERSION, lines: [T("Run rawaq in a terminal to chat with the free models"), "Setup: rawaq install   ·   all commands below"] }) : "") + commands.HELP),
  "--help": () => process.stdout.write(commands.HELP),
  __supervise: () => commands.runSupervisor(),
  "__post-update": () => commands.postUpdate(args)
};

try {
  if (!table[command]) throw new CliError(T("Unknown command '{0}'. Run 'rawaq help'.", command), 2);
  await table[command]();
} catch (error) {
  process.stderr.write(`${error instanceof CliError ? error.message : T("Unexpected error: {0}", error.message)}\n`);
  process.exitCode = error.exitCode || 1;
}
