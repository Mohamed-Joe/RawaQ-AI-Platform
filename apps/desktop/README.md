# RawaQ AI — Desktop

![desktop-chat](../../docs/screenshots/desktop-chat.png)

This is a native Electron desktop shell for the local RawaQ AI installation. It is not a remote hosted client: it starts and opens the user's local platform services.

## Prerequisites

- Node.js 22 or newer with npm.
- The `rawaq` command on this computer: a source checkout (found automatically) or a package built from `apps/terminal` (see the [root README](../../README.md)). The app's own first-run download of `rawaq-ai` does not work while the package is not on npm.

The database is set up by the CLI. The app discovers its URLs through `rawaq url` and `rawaq api-url` and only opens loopback addresses.

## Development

```sh
npm install
npm start
```

## Build installers

Run on the target operating system (macOS universal builds require a macOS runner):

```sh
npm run dist:win
npm run dist:mac
npm run dist:linux
```

Outputs are written to `release/`. Build artifacts are unsigned by default. Before public stable distribution, configure Windows code signing, Apple Developer ID signing and notarization, and Linux artifact signing/checksums. Native desktop packaging does not make the platform Runtime sandbox native on Windows or macOS; see the root release status.

## Security boundary

The renderer has context isolation, sandboxing and Node integration disabled. Privileged operations are exposed through a narrow preload IPC API. The desktop shell does not read provider credentials or project files directly. It delegates platform lifecycle to the CLI and opens the loopback web console.
