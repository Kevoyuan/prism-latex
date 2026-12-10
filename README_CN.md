# prism-latex

**面向 [DeepSeek Harness](https://github.com/deepseek-ai) 的 LaTeX 预览：模型写 `.tex`，你在源码旁边直接看到编译好的页面。**

这个 bundle 用你本机的 TeX Live 编译 `.tex`，把页面显示在 DSH 里——右侧栏，以及一个带大纲、编辑器和预览的 `LaTeX` 视图。双击页面上的任意位置，光标就落到那个字符上。左侧边栏的 **LaTeX** 图标会以主面板打开同一个工作区。

[English](README.md) · **中文**

![LaTeX 视图：大纲栏、源码编辑器、渲染页面](docs/view.png)

## 快速开始

1. **安装**（见下），然后**完全退出并重开** DSH。
2. 打开任意 `.tex`——模型给的文件链接、文件树里的都行。它会在右侧栏打开并编译。
3. 想改稿，把对话的视图行切到 **LaTeX**（或点左侧边栏的 **LaTeX** 图标）。它编辑的就是右侧栏正在显示的那个文件。
4. 双击渲染页面上的某处，光标跳到对应字符。

手边没有 `.tex`？打开 `demo/showcase.tex`：标题、摘要、章节、公式、表格，两页。

## 安装

需要 DSH 桌面版、本机 TeX Live（`latexmk` 或 `pdflatex`；要中文就装 `xelatex`）、以及渲染页面用的 Ghostscript。

在应用里装：**插件** → **Add plugin**，填 `prism-latex`（或固定版本 `prism-latex@0.3.0`），点 Install，应用提示时完全退出再打开。这个对话框也能选 registry，国内镜像还没同步到新版本时换成 `https://registry.npmjs.org`。

用 `dsh` CLI 启动的 profile 装同一个包——把 `web` 换成你实际启动的名字：

```bash
dsh plugin --profile web add prism-latex
```

`desktop` 也能这么装，但得先让应用把这个 profile 建出来（打开一次），并且只在应用**完全退出**时跑；应用开着就用 **Add plugin**。

两条路都会写进 profile 的 `package.json`——`dependencies` 里一条，`dsh.profile.bundles` 里一个名字。要手改这个文件，是往这两处**合并**，不是整体替换：替换掉，profile 里其他 bundle 就都没了。

在改这个插件本身？把本地检出当插件装：**Add plugin** 填这个目录（会记成 `"prism-latex": "link:/path/to/checkout"`），或 `dsh plugin --profile web add /path/to/checkout`。客户端代码每次启动只加载一次：**必须完全退出再打开**，`⌘R` 拿不到新字节。

## 配置

配置写在插件那一行上——profile 的 `cordis.patch.yml` 里的 `config:`。对真实文档有影响的是这几项：

| 键 | 默认 | 作用 |
|---|---|---|
| `shellEscape` | `disabled` | `disabled`（`-no-shell-escape`）、`restricted`（TeX Live 自带的白名单）、`enabled`（`-shell-escape`）。自己编译插图的文档——`standalone` 的 `build`/`buildnew` 模式、`minted`、`tikz` 外部化——需要 `-shell-escape` 或预先编译插图。通过右侧栏工具栏的盾牌按钮（或报错卡片上的 **Trust workspace & retry**）即可一次性信任当前项目目录，信任列表持久化在 `~/.config/prism-latex/trusted-workspaces.json`，其他未信任目录仍默认禁用。 |
| `trustStorePath` | `~/.config/prism-latex/trusted-workspaces.json` | 可选，覆盖受信任工作区目录列表的保存路径。 |
| `timeoutMs` | `300000` | 每次编译、每次栅格化的预算。带参考文献和十几张插图的长论文要按分钟算。 |
| `maxPages` | `50` | 每个文档栅格化的页数，超出的部分会标记为截断。 |
| `engine` | `latexmk` | `latexmk`、`pdflatex`、`xelatex` 或 `lualatex`。 |
| `dpi` | `144` | 栅格分辨率，96–300。 |

改这一行的 config 会重启插件；手改文件的话，改完重启 DSH。
日常使用不需要改 `cordis.patch.yml`：直接在右侧栏工具栏点击盾牌开关（或在因未启用 shell escape 报错时点击 **Trust workspace & retry**），即可按项目目录授予或撤销信任，并由 Host 持久化保存，跨重启和新对话自动生效。

## 你会得到

| | |
|---|---|
| **右侧栏 tab** | 阅读面。编译你打开的文件；页面栈、适应宽度与最高 300% 缩放、引擎选择、Preview / Source / Side by side、下载 PDF，报错带可点的行号。 |
| **`LaTeX` 视图 / 左侧边栏面板** | 写作面。大纲栏（可拖宽、可隐藏、可折叠、可筛选）、带 LaTeX 高亮的编辑器、眼睛开关后的可选预览，下面是 shell 原生 composer。 |

## 快捷键

| 按键 | 作用 |
|---|---|
| `⌘S` | 保存并重新编译 |
| `⌘↩` | 编译 |
| `⌘F` / `⌘G` | 查找替换 / 跳到行 |
| `⌘=` `⌘−` `⌘0` | 编辑器字号（10–20 px），会记住 |
| `⌘`/Ctrl + 滚轮 | 缩放渲染页面 |

## 已知限制

- 反向搜索可用（页面 → 光标），正向搜索（光标 → 页面）还没做。
- 没有自动换行：长行横向滚动。
- 两个入口共用同一个主体：`LaTeX` 视图和左侧栏图标打开的 `main` 面板渲染同一个工作区，都跟随右侧栏当前显示的文档。工作区里没有文件列表——文档都从右侧栏打开。
- shell escape 默认关闭，所以自己编译插图的文档需要在首次打开时点一下盾牌按钮信任该项目工作区（或设 `shellEscape: enabled`，或先把插图编好）；超过 `maxPages` 页的文档只显示前 50 页。

## 安全

Host 的路由——`/render`、`/pdf`、`/files`、`/source`、`/synctex`、`POST /write` 和 `POST /trust`——只监听 loopback。带外部 `Origin`、或 `sec-fetch-site` 为 `cross-site`/`same-site` 的请求会被拒；DSH 桌面端转发时有些请求不带这两个头，这类请求按设计放行。它们没有 DSH 的会话级鉴权，所以请把 loopback 端口本身当作「本机可信」。

shell escape 是危险的那一头：`.tex` 里的 `\write18` 会以你的用户身份执行命令。除非你在预览里信任该工作区，或者在插件配置里给全部文档设 `shellEscape: enabled`，否则它一直是 `-no-shell-escape`。信任按目录记录，存在 `~/.config/prism-latex/trusted-workspaces.json`（可用 `trustStorePath` 覆盖），同一个盾牌开关即可撤销。只信任自己写或自己读过的文档。

## 开发

```bash
node --check src/host.js && node --check src/client.js
node scripts/smoke-host.mjs
PRISMLX_REACT_PATH="$DSH_PROFILE_DIR/node_modules/react" node scripts/smoke-client.mjs
node scripts/check-pairing.mjs
```

三套测试跑在 DSH 的替身上下文里：它们覆盖插件本身，覆盖不了 dock。任何动到 tab、对话视图或滚动的改动，都要真机重启验一次。`CLAUDE.md` 是规则，`POSTMORTEM.md` 是这八次回退的来龙去脉，`SPEC.md` 是设计说明，[`docs/architecture.svg`](docs/architecture.svg) 是两半的图。

## 出处与许可

产品思路——带实时预览的 AI LaTeX 编辑器——来自
[assistant-ui/open-prism](https://github.com/assistant-ui/open-prism)。这里是面向 DSH 插件 API 的独立实现，不是 fork；借用的行为都写在代码和
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 里。

MIT — [`LICENSE`](LICENSE)。[贡献指南](CONTRIBUTING.md) · [更新日志](CHANGELOG.md)
