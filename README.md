# IXgame

A desktop game launcher (Windows + Ubuntu) for an ISP's local game file server. It indexes the
server's file listing into a local SQLite database, shows a searchable store grid, game pages with
versions and files, and a resumable download manager. Game info (descriptions, genres, screenshots)
comes from Steam or RAWG. Built with Tauri v2, React, TypeScript, Vite, Tailwind v4 and TanStack Query.

> IXgame only downloads files. Installing them is up to you.

## Features

- Store grid with search (Ctrl/Cmd+K), genre filter and sorting (name, newest, size, rating)
- Per-game page: versions/releases, file lists, cover, screenshots, description
- Download manager: queue, concurrency limit, pause/resume, resume after restart
- Metadata from Steam (no key) or RAWG (free API key), with manual matching
- Offline-friendly: keeps the saved catalogue and shows a banner when the server is unreachable
- Cached, resized cover images

## Screenshots

_Coming soon._

## Requirements

- **Access to the game server** (default `http://172.16.50.8`, only reachable on the ISP network)
- **Ubuntu** (build): `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`,
  `librsvg2-dev`, `libssl-dev`, `build-essential`, `curl`, `wget`, `file`
- **Windows**: WebView2 runtime (the installer bundles the bootstrapper)
- Node.js 20+ and a stable Rust toolchain

## Development

```sh
npm install
npm run tauri dev

# Rust unit tests
cd src-tauri && cargo test --lib
# Live tests against the real server / metadata APIs
cd src-tauri && cargo test --lib -- --ignored
```

Type-check the frontend with `npx tsc --noEmit`.

## Build

```sh
npm run tauri build
```

Produces `.deb` and `.AppImage` on Linux, `.msi` and `.exe` (NSIS) on Windows. A GitHub Actions
workflow builds both platforms.

The icon source is `src-tauri/icons/source.svg`; regenerate the icon set with
`npm run tauri icon src-tauri/icons/source.svg`.

## How it works

- **Sync**: the server exposes an h5ai listing; one JSON API request per A–Z bucket returns every
  release folder and its files with exact sizes. A name parser turns folder names into a game
  title, edition, repacker and tags, and releases of the same game are grouped. Releases are
  upserted; ones that disappeared are marked removed (hidden, kept for download history). Sync runs
  at startup when the catalogue is older than the configured interval, and on demand. A failed
  sync keeps the existing data and records the error.
- **SQLite schema**: `sources`, `buckets`, `releases` (one per server folder), `files`, `games`
  (grouped title + metadata), `games_fts` (full-text search), `downloads`, `download_files`
  (per-file state and byte progress), `settings` and `meta`. Migrations run on startup.
- **Downloads**: files are fetched over HTTP with `Range` requests into `.part` files, so
  interrupted downloads continue from the bytes already on disk, including after a restart.
- **Metadata**: titles are matched against Steam's store API, or RAWG when selected in Settings.
  Covers are cached on disk and resized through a custom image protocol.

## Data locations

| OS      | Path                                  |
| ------- | ------------------------------------- |
| Linux   | `~/.local/share/com.ixgame.launcher`  |
| Windows | `%APPDATA%\com.ixgame.launcher`       |

This holds the SQLite database. The cover image cache lives in `~/.cache/com.ixgame.launcher/covers`
(Linux) or `%LOCALAPPDATA%\com.ixgame.launcher\covers` (Windows). Downloads go to the folder set in
Settings (default `Downloads/IXgame`).

## Legal

IXgame is a download client for a file server. You are responsible for complying with the
copyright and licensing terms of any content you download. Game data and images are provided by
Steam and RAWG and belong to their respective owners.
