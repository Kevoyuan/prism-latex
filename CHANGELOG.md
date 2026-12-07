# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] — 2026-12-08

### Added

- **The left-rail entry is back**: a **LaTeX** icon in the left sidebar (`sidebar.panellist`, id
  `prism-latex`) opens the same workspace as a main panel (`main`, key `prism-latex`) that the
  conversation view shows. Both placements render the same panel behind one error guard, so a
  render failure in either reports the same diagnostic instead of taking the shell down.
- **`shellEscape` is configurable with per-workspace trust** (`disabled` by default, `restricted`, `enabled`).
  A document that builds its own parts — `standalone` in `build`/`buildnew` mode, `minted`, `tikz`
  externalization — cannot compile under the plugin's `-no-shell-escape`, and the error it
  produced was unreadable. `restricted` is TeX Live's own allow-list; `enabled` runs `\write18`
  from the file, so it stays opt-in and belongs only to trusted projects. Users can trust or
  revoke the active workspace directory directly from the shield toggle in the right sidebar toolbar
  or click **Trust workspace & retry** on a shell-escape compile failure (`POST /api/prism-latex/trust`);
  trusted workspace paths are enforced by the Host and persisted in
  `~/.config/prism-latex/trusted-workspaces.json` across DSH launches and sessions while other
  directories stay locked to `-no-shell-escape`.

### Changed

- **The Outline rail reads as a document tree**: the per-row marker rail is gone, so the column no
  longer shows ninety identical bars. Hierarchy now comes from the tree itself: indentation follows
  the real nesting depth (a document that starts at `\subsection` is no longer indented as a chapter
  child), parts and chapters are heavier, subsections and paragraphs step down in weight, colour and
  size. A long title wraps to a second line instead of dying on an ellipsis, top-level groups get a
  little air between them, and the current section is the only accent in the column (a 2px inset bar
  on its row). The sticky header now carries the section count, and the header and rows scroll
  against each other without the marked row hiding underneath the header.
- **The Outline folds and filters**: every section that has children gets a twist, so a ninety-section
  document can be collapsed to its top level; a filter field appears once a document has more than
  eight sections and keeps each match together with the ancestors that give it context. Folding and
  filtering are dropped when another file is adopted, and the caret opening a folded section unfolds
  its ancestors so the marked row is always on screen.
- **Unified surface polish across the `LaTeX` view and right sidebar**: both panes now share one
  host-aware token ramp (`--prism-*`) for toolbars, headers and the Outline rail, paired with a
  unified obsidian editor surface (`#111317`, removing the mismatched `#000` gutter void). The
  `LaTeX` view header aligns to the sidebar toolbar height with a bottom hairline, a `·` subtitle
  separator, and direct Save (when dirty) and Compile buttons. The engine `<select>` now shows a
  chevron, the floating zoom pill drops the duplicate compile time in favor of frosted glass styling
  and SVG zoom glyphs, multi-page previews show subtle page indices, and the recompiling bar carries
  a subtle refractive prism sweep.
- **Refreshed `docs/view.png`** to show the updated `LaTeX` view and right sidebar preview.
- **The compile budget is five minutes** (`timeoutMs`, was 60 s). A paper with a bibliography and a
  dozen figures needs minutes — a first `latexmk` run of a 54-page document took 187 s and a warm
  one 78 s — so the old default killed real documents before they finished and reported a timeout
  instead of a page.

### Fixed

- **Vertical caret alignment in the source editor**: locked the textarea, syntax-highlight layer,
  and gutter to an exact integer-pixel `--prism-line-height`, added bottom/right scroll padding
  buffers on the highlight and gutter layers so a horizontal scrollbar never clamps `scrollTop`
  early near the bottom of a file, synced scroll offsets immediately on scroll/resize/zoom, removed
  italic slant on comments (preventing CJK comment shift), and preserved find/flash decorations when
  bracket matching is active.
- **The Install section now leads with the two supported installers** — **Plugins** → **Add plugin**
  in the app, and `dsh plugin --profile <name> add prism-latex` for a profile launched from the CLI.
  The block it replaces pasted a whole `package.json` that listed only this bundle, so copying it
  over a real profile dropped every other bundle; the text now says to merge into `dependencies` and
  `dsh.profile.bundles`, and names each place it writes.
- **A compile failure now names the line you can fix.** The parser took the log's first
  `file:line: message`, which is usually a package inside the TeX tree, and TeX's 79-column wrap
  left it a fragment — a format mismatch surfaced as `Package ior` with a jump to line 77 of the
  document. It now stitches the wrapped lines back together, prefers an error in the document
  itself, and reports a `line` only for one: a package's line number is not a jump target, so those
  errors name their file in the message instead.

## [0.2.2] — 2026-11-26

### Changed

- **The icon is a rendered glass prism** on the indigo card, replacing the line-art triangle.
  `assets/icon.png` (256 px) is what the bundle exports as `./icon`; `assets/icon-180.png` is the
  same artwork at the size plugin markets ask for. The vector `icon.svg` is gone: the new mark is a
  render, and hand-tracing it as SVG would be a worse copy of it.
- **The product screenshot is the new one**, and the README embeds only it: `docs/preview.png` and
  `docs/editor.png` are gone, and `screenshots.json` names `docs/view.png` so storefronts show that
  shot instead of guessing from the README.
- The panel header's build marker reads `0.2.2+latex-tab`. It had stayed at `0.1.1` through the
  rename, so a window could not tell which bundle it had loaded.

## [0.2.1] — 2026-11-25

### Changed

- **The README is a quick start now**: four numbered steps, the install block with the exact
  profile JSON and `pnpm install`, a shortcuts table and the known limits — 97 lines instead of
  182. The route tables and design notes it used to carry stay in `SPEC.md` and `CLAUDE.md`.

## [0.2.0] — 2026-11-25

### Renamed

- The project is now **prism-latex**. The package name, the GitHub repository, the plugin and bundle
  id, the host routes (`/api/prism-latex/*`), the storage keys, the locale namespace and the CSS
  prefix all follow it; the docs, the install snippets and the demo documents use the new name.
- A profile that installed this bundle renames its dependency and its `dsh.profile.bundles` entry
  from `dsh-openprism-latex` to `prism-latex`. Saved view preferences live under the old
  `dsh-openprism-latex.*` keys and are not migrated, so outline width, preview toggle, code size and
  engine choice start from their defaults once.
- Credit to [assistant-ui/open-prism](https://github.com/assistant-ui/open-prism) is unchanged: that
  is the project this one takes its name and interaction ideas from.

## [0.1.1] — 2026-11-25

### Changed

- **Contrast and clearance in the `LaTeX` view** (design audit F1/F2/F3/F5): the Outline rail
  now clears the 3:1 UI floor (`currentColor` at .45, full accent on the current row), comment
  tokens moved from `#6b7481` to `#7f8896` (5.9:1 on the black editor, 5.4:1 on the panel), the
  `Idle` pill no longer appears before the first compile, and the view measures and reserves the
  height the shell's composer covers, so the editor's last lines and a jumped-to caret stay
  visible.
- **The header toggles show their state** (design audit F4): the Outline and preview icon buttons
  paint a filled surface while pressed, so which column is open is visible without hovering.
- **The view title wears the editor's face** (design audit F8): `LaTeX` is set in the editor's
  monospace at 13/600 with .02em tracking, matching the rail labels; the document subtitle keeps
  the UI face.
- **The Outline follows the document** (design audit F6): its label sticks to the top of the
  column, and the marked row scrolls back into view inside the column when the editor moves past
  it, so a long document never leaves the rail without a "you are here".
- **One surface for both source panes**: the sidebar's source pane and the view's editor column
  are the same editor, but each declared its own colour — One Dark's `#282c34` on one side of the
  same file, the near-black `#0f1113` on the other. They now share one rule, so the code surface is
  the same black in both places.

### Fixed

- **The sidebar's split editor follows a page double-click again**: since 8f91a73 the hit was only
  published for the conversation view, so the pane the click was made in never moved its caret. It
  moves its own caret as well when the page already sits beside the editor, and still never changes
  the mode a double-click landed in.

## [0.1.0] — 2026-11-25

First public release.

### Added

- **Right sidebar tab**: claims `.tex` / `.latex` / `.ltx`, compiles with the local TeX Live, and
  renders the page stack with fit-width, zoom to 300 %, page count, compile time and PDF download.
  Preview / Source / Side-by-side modes and an engine picker (`latexmk` by default with a
  `pdflatex` fallback, plus `xelatex` and `lualatex`).
- **Conversation view `LaTeX`**: an Outline rail (drag to resize, hideable, highlights the section
  the editor is in), a pure-black source editor, and an optional preview column that is hidden by
  default and does not compile while hidden. The view follows whichever document the right sidebar
  shows, and the shell's native composer sits underneath.
- **Editor**: LaTeX syntax highlighting, line numbers, find and replace, command completion,
  bracket and `\begin…\end` pairing, IME-safe input, `⌘S` save with a stale-version guard,
  `⌘=`/`⌘−`/`⌘0` type size, `⌘↩` compile, sticky section header, unsaved-changes dot, status pill.
- **SyncTeX inverse search**: double-click a rendered page to move the editor caret to that
  character, with context above it. The click is mapped over typeset characters only, so LaTeX
  markup does not shift it. A double-click never changes the browsing pane's mode or the layout.
- **Host routes**: `/render`, `/pdf`, `/files`, `/source`, `/synctex`, `POST /write` — loopback
  only, origin-guarded, confined to the workspace.
- Three test suites: `scripts/smoke-host.mjs`, `scripts/smoke-client.mjs`,
  `scripts/check-pairing.mjs`.

### Fixed during development

The regressions that shaped the architecture are documented in `POSTMORTEM.md`; the rules that
prevent them from returning are in `CLAUDE.md`.

[Unreleased]: https://github.com/Kevoyuan/prism-latex/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/Kevoyuan/prism-latex/releases/tag/v0.3.0
[0.2.2]: https://github.com/Kevoyuan/prism-latex/releases/tag/v0.2.2
[0.2.1]: https://github.com/Kevoyuan/prism-latex/releases/tag/v0.2.1
[0.2.0]: https://github.com/Kevoyuan/prism-latex/releases/tag/v0.2.0
[0.1.1]: https://github.com/Kevoyuan/prism-latex/releases/tag/v0.1.1
[0.1.0]: https://github.com/Kevoyuan/prism-latex/releases/tag/v0.1.0
