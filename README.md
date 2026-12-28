# pCRM

Manage a private psychotherapy practice in Obsidian: clients, consultations,
calendar, journal, WebDAV sync, and a book library with reading plans.

## What it does

- **Clients** — structured notes for each client with linked consultations.
- **Consultations** — session notes tied to clients and dates.
- **Calendar** — a monthly view of consultations and reminders.
- **Journal** — daily notes and reflections.
- **Encyclopedia** — a searchable knowledge base inside your vault.
- **WebDAV sync** — two-way synchronization of your data with your own server,
  including optional encryption of sensitive notes.
- **Library** — search books across Open Library, Google Books and LitRes,
  plus your own Calibre-Web server via OPDS; reading plans with progress and
  read statistics; quotes with calendar reminders; shelf view with covers and
  filters; CSV import from Goodreads; series and tags pulled from Calibre-Web.

All data stays in your vault as plain Markdown files.

## Installation

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release.
2. Copy them to `<your-vault>/.obsidian/plugins/pcrm/`.
3. Enable the plugin in Obsidian settings under **Community plugins**.

## Usage

Open the command palette and run **Open home page** to start. The home page
gives quick access to clients, consultations, the calendar, the reading plan
and reading statistics. Book search and the shelf are also available from the
plugin settings and the command palette.

### Library sources

| Source | Notes |
| --- | --- |
| Open Library | Public catalog, no key required. |
| Google Books | Public API, no key required. |
| LitRes | Public search endpoint; may stop responding without notice. |
| Calibre-Web | Your own server via OPDS, with optional Basic authentication. |

Set your preferred source (or **All sources**) in **Settings → pCRM → Library**.
Calibre-Web sync pulls series and tags into book notes and marks books as read
on the server through its service endpoint.

## Privacy

The plugin runs entirely inside your Obsidian vault. Network requests are made
only to the book sources listed above and to your own Calibre-Web or WebDAV
servers. No telemetry, no analytics, no third-party tracking.

## Limitations

- The Calibre-Web mark-as-read feature relies on an undocumented service
  endpoint and may fail on some server versions; failures are reported in the
  sync window and never silently ignored.
- The LitRes endpoint is not officially documented and may return no results.
- Book notes are created from a template; customize it in
  **Settings → pCRM → Templates**.

## Development

Run the core unit tests with `npm run test` (no network needed after `npm install`).

```bash
npm install
bash build.sh
```

The build script runs a type check, bundles with esbuild and packs
`main.js`, `manifest.json` and `styles.css`.

Types come from the official `obsidian` npm package, pinned to
`minAppVersion`. If the package is not installed, `build.sh` falls back
to local type stubs in `src/` and removes them automatically once it is.

## License

[MIT](./LICENSE)
