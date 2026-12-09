# prism-latex

**LaTeX for [DeepSeek Harness](https://github.com/deepseek-ai): the model writes `.tex`, you read the compiled page beside the source.**

This bundle compiles `.tex` with your own TeX Live and shows the pages inside DSH — in the right
sidebar, and in a `LaTeX` view with an outline, an editor and a preview. Double-click a spot on a
page and the caret lands on that character. A **LaTeX** icon in the left rail opens the same
workspace as a main panel.

**English** · [中文](README_CN.md)

![The LaTeX view: outline rail, source editor, rendered page](docs/view.png)

## Quick start

1. **Install it** (below), then quit and reopen DSH.
2. Open any `.tex` file — a link from the model, the file tree, anything. It opens in the right
   sidebar and compiles there.
3. To edit, switch the conversation's view row to **LaTeX** (or click the **LaTeX** icon in the left
   rail). It edits whichever file the sidebar is showing.
4. Double-click a spot on a rendered page: the caret goes to that character.

Nothing to compile? Open `demo/showcase.tex` — title, abstract, sections, maths, a table, two pages.

## Install

You need the DSH desktop app, a local TeX Live (`latexmk` or `pdflatex`; `xelatex` for CJK), and
Ghostscript for the page images.

Install it from the app: **Plugins** → **Add plugin**, enter `prism-latex` (or a pinned
`prism-latex@0.3.0`), choose Install, and restart when it asks. That dialog also picks the registry,
so a lagging mirror can be swapped for `https://registry.npmjs.org`.

A profile you launch with the `dsh` CLI takes the same package — swap `web` for the name you boot:

```bash
dsh plugin --profile web add prism-latex
```

`desktop` takes that command too, but only after the app has created the profile (open it once) and
only while the app is fully quit. With the app open, use **Add plugin**.

Both routes write the profile's `package.json` — a `dependencies` entry and the name in
`dsh.profile.bundles`. Adding it by hand means merging into those two places; replacing the file
drops every other bundle in the profile.

Working on the plugin itself? Install the checkout instead of the published package: **Add plugin**
with this directory (it records `"prism-latex": "link:/path/to/checkout"`), or
`dsh plugin --profile web add /path/to/checkout`. Client code is served once per launch: **quit and
reopen DSH**, `⌘R` keeps the old bytes.

## Configuration

Settings live on the plugin's row — `config:` in the profile's `cordis.patch.yml`. The ones that
matter for real documents:

| Key | Default | What it does |
|---|---|---|
| `shellEscape` | `disabled` | `disabled` (`-no-shell-escape`), `restricted` (TeX Live's own allow-list), `enabled` (`-shell-escape`). A document that builds its own figures — `standalone` in `build`/`buildnew` mode, `minted`, `tikz` externalization — needs `-shell-escape` or prebuilt figures. Use the shield toggle in the right sidebar toolbar (or **Trust workspace & retry** on a shell-escape compile error) to trust a project directory once; trusted workspaces are saved in `~/.config/prism-latex/trusted-workspaces.json`, while other folders stay locked to `disabled`. |
| `trustStorePath` | `~/.config/prism-latex/trusted-workspaces.json` | Optional path override for the trusted workspace directory list. |
| `timeoutMs` | `300000` | Budget per compile and per rasterize. A long paper with a bibliography and a dozen figures takes minutes. |
| `maxPages` | `50` | Pages rasterized per document; the rest is reported as truncated. |
| `engine` | `latexmk` | `latexmk`, `pdflatex`, `xelatex` or `lualatex`. |
| `dpi` | `144` | Raster resolution, 96–300. |

Editing the row's config restarts the plugin; after editing the file by hand, restart DSH.
For day-to-day work, you do not need to edit `cordis.patch.yml`: use the shield button in the right
sidebar toolbar (or **Trust workspace & retry** on a shell-escape error) to trust or revoke the
current workspace directory, persisted on the Host across launches and chat sessions.

## What you get

| Surface | |
|---|---|
| **Right sidebar tab** | The reader. Compiles the file you opened; page stack with fit-width and zoom to 300 %, engine picker, Preview / Source / Side by side, PDF download, errors with a clickable line. |
| **`LaTeX` view / left-rail panel** | The writer. Outline rail (drag to resize, hideable, foldable, filterable), editor with LaTeX highlighting, optional preview behind the eye toggle, the shell's composer underneath. |

## Shortcuts

| Keys | Does |
|---|---|
| `⌘S` | Save the file and recompile |
| `⌘↩` | Compile |
| `⌘F` / `⌘G` | Find and replace / go to line |
| `⌘=` `⌘−` `⌘0` | Editor type size (10–20 px), remembered |
| `⌘`/Ctrl + wheel | Zoom the rendered pages |

## Known limits

- Inverse search works (page → caret). Forward search (caret → page) is not built yet.
- No word-wrap: long lines scroll sideways.
- Two entry points share one body: the `LaTeX` view and the left-rail icon's `main` panel render the
  same workspace, both following whichever document the right sidebar shows. There is no file list
  inside the workspace — documents are opened from the right sidebar.
- Shell escape is off by default, so a document that compiles its own figures needs its workspace
  trusted once via the shield toggle (or `shellEscape: enabled`, or figures built once beforehand);
  a document longer than `maxPages` pages shows the first 50.

## Security

The Host routes — `/render`, `/pdf`, `/files`, `/source`, `/synctex`, `POST /write` and
`POST /trust` — listen on loopback only. A request carrying a foreign `Origin`, or a
`sec-fetch-site` of `cross-site` or `same-site`, is refused; DSH's desktop forwards some requests
with those headers stripped, and headerless ones are answered by design. The routes carry no DSH
session check, so treat the loopback port itself as trusted-local.

Shell escape is the sharp edge: `\write18` in a `.tex` runs commands as your user. It stays off
(`-no-shell-escape`) unless you trust the workspace from the preview, or set `shellEscape: enabled`
in the plugin configuration for everything. Trust is per directory, stored in
`~/.config/prism-latex/trusted-workspaces.json` (`trustStorePath` overrides it), and revoked by the
same shield toggle. Only trust documents you wrote or read.

## Development

```bash
node --check src/host.js && node --check src/client.js
node scripts/smoke-host.mjs
PRISMLX_REACT_PATH="$DSH_PROFILE_DIR/node_modules/react" node scripts/smoke-client.mjs
node scripts/check-pairing.mjs
```

The suites run against stand-in DSH contexts: they cover the plugin, not the dock. Anything that
touches tabs, the conversation view or scrolling needs one real relaunch check. `CLAUDE.md` holds
the rules, `POSTMORTEM.md` the eight regressions behind them, `SPEC.md` the design notes, and
[`docs/architecture.svg`](docs/architecture.svg) the two-halves picture.

## Credits and license

The idea — an AI LaTeX editor with a live preview — comes from
[assistant-ui/open-prism](https://github.com/assistant-ui/open-prism). This is an independent
implementation for the DSH plugin API, not a fork; borrowed behaviour is named in the code and in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

MIT — [`LICENSE`](LICENSE). [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)
