#!/usr/bin/env node
/**
 * Smoke test for the Client half of prism-latex.
 *
 * Runs `src/client.js` the way the DSH web loader does — as a classic script in a
 * browser-like global, calling `window.__ModuleLoader__.load` — then wires a stand-in
 * client context and calls the registered document body directly with controlled React
 * hooks. That proves the plugin records the right document-preview definition and slot
 * body, and that each UI state (compiling, error, ready, non-renderer) builds a sane
 * element tree instead of throwing. No browser, DOM, or network.
 *
 * Usage: node scripts/smoke-client.mjs
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createContext, runInContext } from 'node:vm'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
/** React is not a dependency of the plugin; a dev box finds it in the DSH profile. */
function loadReact() {
  const candidates = [process.env.PRISMLX_REACT_PATH, 'react',
    process.env.DSH_PROFILE_DIR === undefined ? undefined : join(process.env.DSH_PROFILE_DIR, 'node_modules', 'react')]
  for (const candidate of candidates) {
    if (candidate === undefined) continue
    try {
      return require(candidate)
    } catch {
      /* try the next one */
    }
  }
  throw new Error('React was not found; set PRISMLX_REACT_PATH to a React installation')
}
const React = loadReact()
const source = readFileSync(join(root, 'src', 'client.js'), 'utf8')

let failures = 0
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok  ${label}`)
    return
  }
  failures += 1
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
}
function section(title) {
  console.log(`\n${title}`)
}

/** React with test-controlled hooks; `state` seeds the body state, `zoom` the zoom state. */
function makeReact(state, zoom = 'fit', paneWidth, download) {
  let stateCalls = 0
  return {
    ...React,
    useState(initial) {
      stateCalls += 1
      const resolve = value => (typeof value === 'function' ? value() : value)
      if (stateCalls === 1 && state !== undefined) return [state, () => {}]
      if (stateCalls === 2) return [zoom, () => {}]
      if (stateCalls === 3 && download !== undefined) return [download, () => {}]
      if (stateCalls === 4 && paneWidth !== undefined) return [paneWidth, () => {}]
      return [resolve(initial), () => {}]
    },
    useEffect() {},
    useMemo(factory) {
      return factory()
    },
    useRef(value) {
      return { current: value }
    },
  }
}

/** React stub matching the tab body's hook order: mode, state, source, attempt, zoom, download, width. */
function makeTabReact(options = {}) {
  const values = {
    mode: options.mode ?? 'preview',
    state: options.state ?? { status: 'compiling' },
    source: options.source ?? { status: 'idle' },
    attempt: 0,
    zoom: options.zoom ?? 'fit',
    download: options.download ?? { status: 'idle' },
    paneWidth: options.paneWidth ?? 400,
    draft: options.draft,
    save: options.save ?? { status: 'idle' },
  }
  const order = ['mode', 'state', 'source', 'attempt', 'zoom', 'download', 'paneWidth', 'draft', 'save']
  const log = { mode: [] }
  let calls = 0
  return {
    ...React,
    __calls: log,
    useState(initial) {
      const key = order[calls]
      calls += 1
      if (key !== undefined) {
        const setter = key === 'mode'
          ? next => log.mode.push(typeof next === 'function' ? next(values.mode) : next)
          : () => {}
        return [values[key], setter]
      }
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect() {},
    useMemo(factory) {
      return factory()
    },
    useRef(value) {
      return { current: value }
    },
  }
}

/** React stub matching the conversation view's hook order.
 *
 * Named fields seed a state; unseeded states fall back to the component's own initial value
 * (so localStorage-backed preferences can be exercised). Every setter records into `__log`
 * so a click can be observed without a real re-render.
 */
function makePanelReact(options = {}) {
  const order = ['attempt', 'selected', 'documentSession', 'renderState', 'zoom', 'download',
    'paneWidth', 'copied', 'outlineWidth', 'outlineOpen', 'preview', 'source', 'draft',
    'pendingJump', 'activeSection', 'codeFont']
  const values = { ...options }
  const log = {}
  let calls = 0
  const resolve = value => (typeof value === 'function' ? value() : value)
  return {
    ...React,
    __log: log,
    useState(initial) {
      const key = order[calls]
      calls += 1
      if (key === undefined) return [resolve(initial), () => {}]
      const value = key in values ? values[key] : resolve(initial)
      const list = log[key] ?? (log[key] = [])
      return [value, next => list.push(typeof next === 'function' ? next(value) : next)]
    },
    useEffect() {},
    useMemo(factory) {
      return factory()
    },
    useRef(value) {
      return { current: value }
    },
  }
}

/** localStorage stand-in that remembers reads and writes for the persistence tests. */
function fakeStorage(entries = {}) {
  const writes = []
  return {
    writes,
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : null
    },
    setItem(key, value) {
      entries[key] = String(value)
      writes.push([key, String(value)])
    },
  }
}

/** Load a fresh copy of the bundle and apply it to a stand-in client context. */
function mount(react, globals = {}) {
  let registration
  const sandbox = {
    console,
    // The browser globals the bundle may read; a test can supply its own before mounting.
    localStorage: globalThis.localStorage,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    btoa: value => Buffer.from(String(value), 'binary').toString('base64'),
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    URL,
    URLSearchParams,
    AbortController,
    Blob,
    ...globals,
  }
  // Browser-like realm: `window` IS the global, so Prism's `new Function` code and its
  // `window.Prism` assignment behave as they do in the page.
  sandbox.__ModuleLoader__ = { load(value) { registration = value } }
  sandbox.window = sandbox
  sandbox.self = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js' })
  if (registration === undefined) throw new Error('bundle registered nothing')

  const dictionaries = { en: new Map(), zh: new Map() }
  const recorded = {
    definition: undefined, slot: undefined, slots: [], namespace: undefined, tabType: undefined,
  }
  const context = {
    effect(fn) {
      return fn()
    },
    inject(_deps, callback) {
      return callback(this)
    },
    locale: {
      register(namespace, provided) {
        recorded.namespace = namespace
        for (const [key, value] of Object.entries(provided.en ?? {})) dictionaries.en.set(key, value)
        for (const [key, value] of Object.entries(provided.zh ?? {})) dictionaries.zh.set(key, value)
        return () => {}
      },
      bind() {
        return (key, values) => {
          const template = dictionaries.en.get(key) ?? key
          if (values === undefined) return template
          return String(template).replace(/\{(\w+)\}/g, (match, name) => (
            values[name] === undefined ? match : String(values[name])))
        }
      },
    },
    sidebarRightTabs: {
      register(definition) {
        recorded.tabType = definition
        return () => {}
      },
    },
    documentPreviews: {
      register(definition) {
        recorded.definition = definition
        return () => {}
      },
    },
    slots: {
      inject(_owner, callback) {
        return callback()
      },
      register(options, body) {
        recorded.slot = { options, body }
        recorded.slots.push({ options, body })
        return () => {}
      },
    },
  }
  const plugin = registration.factory(specifier => {
    if (specifier === 'react') return react
    throw new Error(`unexpected require(${specifier})`)
  })
  plugin.apply(context)
  const findSlot = name => recorded.slots.find(entry => entry.options?.name === name)
  return {
    registration,
    plugin,
    ...recorded,
    ...dictionaries,
    // `slot` stays the document body so the body sections read naturally; the panel
    // registrations stay reachable by name.
    slot: findSlot('sidebar.right.tab.document'),
    documentSlot: findSlot('sidebar.right.tab.document'),
    panelSlot: findSlot('conversation.view'),
    mainSlot: findSlot('main'),
    iconSlot: findSlot('sidebar.panellist'),
  }
}

/** Find the first element whose component function has this name, without invoking it. */
function findElement(node, name) {
  if (node === null || node === undefined) return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, name)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof node !== 'object' || node.props === undefined) return undefined
  if (typeof node.type === 'function' && node.type.name === name) return node
  return findElement(node.props.children, name)
}

/** Flatten an element tree into inspectable nodes, rendering nested components.
 *
 * `scope`, when given, is told the name of every component about to call hooks; the
 * cross-surface test uses it to seed LatexTab and LatexPanel separately in one bundle.
 */
function flatten(node, out = [], depth = 0, scope) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) {
    for (const child of node) flatten(child, out, depth, scope)
    return out
  }
  if (typeof node === 'object' && node.props !== undefined) {
    // Function components (SourceEditor and friends) are invoked so their output is
    // inspectable; the hook stubs make a plain call safe.
    if (typeof node.type === 'function' && depth < 8) {
      if (scope !== undefined) scope.enter(node.type.name)
      flatten(node.type(node.props), out, depth + 1, scope)
      if (scope !== undefined) scope.leave()
      return out
    }
    out.push(node)
    flatten(node.props.children, out, depth, scope)
    return out
  }
  out.push({ text: String(node) })
  return out
}

/** One bundle instance carrying both surfaces.
 *
 * Hooks are seeded per component (by function name), and effects can be switched on so the
 * module-level jump/document channels really publish and subscribe between the two bodies.
 */
function makeSurfaceReact(options = {}) {
  const tab = makeTabReact(options.tab ?? {})
  const panel = makePanelReact(options.panel ?? {})
  const stack = []
  let effects = false
  const active = () => stack[stack.length - 1]
  return {
    ...React,
    __log: panel.__log,
    __tabLog: tab.__calls,
    enter(name) {
      stack.push(name)
    },
    leave() {
      stack.pop()
    },
    __effects(value) {
      effects = value === true
    },
    useState(initial) {
      if (active() === 'LatexTab') return tab.useState(initial)
      if (active() === 'LatexPanel') return panel.useState(initial)
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect(fn) {
      if (effects) fn()
    },
    useMemo(factory) {
      return factory()
    },
    useRef(value) {
      return { current: value }
    },
  }
}

function textOf(tree) {
  return flatten(tree).map(node => (typeof node.text === 'string' ? node.text : '')).join(' ')
}

const ADDRESS = 'dsh-resource://file/session/sess-1/demo/example.tex'

function baseProps(overrides = {}) {
  return {
    content: { kind: 'renderer', revision: 1, loaded() {}, failed() {}, reload() {} },
    resourceAddress: ADDRESS,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { id: 'tab-1', signal: new AbortController().signal } }),
    useResource: () => ({ value: { version: '7-42' } }),
    t: key => key,
    sessionId: 'sess-1',
    ...overrides,
  }
}

/* ---------------------------------------------------------------------- */

section('bundle shape')
{
  const bundle = mount(makeReact(undefined))
  check('one registration', bundle.registration !== undefined)
  check('bundle id', bundle.registration.id === 'prism-latex', String(bundle.registration.id))
  check('factory is a function', typeof bundle.registration.factory === 'function')
  check('classic script, no ESM import', !/^\s*import\s/m.test(source))
  const required = [...source.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map(match => match[1])
  check('only react is required', required.length === 1 && required[0] === 'react', required.join(','))
  check('plugin name', bundle.plugin.name === 'prism-latex', String(bundle.plugin.name))
  check('declares slots, locale and the tab registry',
    JSON.stringify(bundle.plugin.inject) === JSON.stringify(['slots', 'locale', 'sidebarRightTabs']),
    JSON.stringify(bundle.plugin.inject))
}

section('document preview definition')
{
  const { definition, slot, namespace, en, zh } = mount(makeReact(undefined))
  check('registered', definition !== undefined)
  check('id matches the slot key', definition?.id === slot?.options?.key, `${definition?.id} / ${slot?.options?.key}`)
  check('suffixes', JSON.stringify(definition?.extensions) === JSON.stringify(['tex', 'latex', 'ltx']),
    JSON.stringify(definition?.extensions))
  check('external band', definition?.priority === 'extension', String(definition?.priority))
  check('renderer owns loading', definition?.loading === 'renderer', String(definition?.loading))
  check('localized title hook', definition?.title() === 'LaTeX document', String(definition?.title?.()))
  check('slot name', slot?.options?.name === 'sidebar.right.tab.document', String(slot?.options?.name))
  check('slot locale namespace', slot?.options?.locale === namespace, String(slot?.options?.locale))
  check('body component', typeof slot?.body === 'function')
  check('English title', en.get('title') === 'LaTeX document', en.get('title'))
  check('English-only copy', zh.size === 0, `${zh.size} Chinese strings leaked`)
  check('mode labels are English', en.get('modePreview') === 'Preview'
    && en.get('modeSource') === 'Source' && en.get('modeSplit') === 'Side by side', '')
  check('no Chinese characters in the copy', [...en.values()].every(value => !/[\u4e00-\u9fff]/u.test(value)),
    [...en.values()].filter(value => /[\u4e00-\u9fff]/u.test(value)).join(' | '))
  check('placeholders kept', en.get('pageMeta').includes('{count}')
    && en.get('statusReady').includes('{pages}'))
}

section('state: compiling')
{
  const { slot, en } = mount(makeReact(undefined))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const nodes = flatten(tree)
  check('root element', nodes[0]?.type === 'div' && nodes[0].props.className === 'prismlx-root',
    String(nodes[0]?.props?.className))
  check('style element', nodes.some(node => node.type === 'style'
    && String(node.props.children).includes('.prismlx-root')))
  check('status role', nodes.some(node => node.props?.role === 'status'))
  check('spinner', nodes.some(node => node.props?.className === 'prismlx-spinner'))
  check('localized label', textOf(tree).includes('Compiling LaTeX'), textOf(tree).slice(0, 120))
  check('scrollport attached', typeof nodes[0]?.ref === 'function')
}

section('state: not this renderer')
{
  const { slot } = mount(makeReact(undefined))
  const tree = slot.body(baseProps({ content: { kind: 'text', text: 'x', pages: [], eof: true } }))
  check('renders nothing', tree === null, JSON.stringify(tree))
}

section('state: error')
{
  const { slot, en } = mount(makeReact({
    status: 'error',
    error: {
      code: 'latex-error',
      message: 'Undefined control sequence',
      line: 12,
      logTail: '! Undefined control sequence.\nl.12 \\undefinedcommand',
    },
  }))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const nodes = flatten(tree)
  const text = textOf(tree)
  check('alert role', nodes.some(node => node.props?.role === 'alert'))
  check('error headline', text.includes('This document could not be compiled'))
  check('source line', text.includes('Line 12'), text.slice(0, 200))
  check('compiler message', text.includes('Undefined control sequence'))
  check('log block', nodes.some(node => node.type === 'pre' && node.props.className === 'prismlx-log'))
  check('retry button', nodes.some(node => node.type === 'button'
    && node.props['aria-label'] === 'Retry'))
}

section('state: ready (fit width)')
{
  const { slot, en } = mount(makeReact({
    status: 'ready',
    pages: [
      { url: 'blob:page-1', width: 1191, height: 1684 },
      { url: 'blob:page-2', width: 1191, height: 1684 },
    ],
    pageCount: 2,
    durationMs: 812,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const nodes = flatten(tree)
  const images = nodes.filter(node => node.type === 'img')
  const buttons = nodes.filter(node => node.type === 'button')
  const text = textOf(tree)
  check('two page images', images.length === 2, String(images.length))
  check('page src', images[0]?.props.src === 'blob:page-1', String(images[0]?.props.src))
  check('intrinsic size kept', images[0]?.props.width === 1191 && images[0]?.props.height === 1684)
  check('lazy images', images.every(image => image.props.loading === 'lazy'))
  check('accessible alt text', images[0]?.props.alt === 'Page 1', String(images[0]?.props.alt))
  const pageWrapper = nodes.find(node => node.props?.className === 'prismlx-page')
  check('page wrapper carries fit width', pageWrapper?.props?.style?.width === '100%'
    && /px$/.test(String(pageWrapper?.props?.style?.maxWidth)), JSON.stringify(pageWrapper?.props?.style))
  check('control group', nodes.some(node => node.props?.role === 'group'
    && node.props['aria-label'] === 'Preview controls'))
  check('fit width pressed', nodes.some(node => node.props?.['aria-pressed'] === 'true'))
  check('meta line', text.includes('2 pages') && text.includes('0.8'), text.slice(0, 200))
  check('download control', buttons.some(button => button.props['aria-label'] === 'Download PDF'
    && flatten(button).some(node => node.type === 'svg')))
  check('zoom labels', buttons.some(button => button.props['aria-label'] === 'Zoom in')
    && buttons.some(button => button.props['aria-label'] === 'Zoom out'))
}

section('state: ready (document preview inverse search)')
{
  const ready = {
    status: 'ready',
    pages: [{ url: 'blob:page-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 500,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const requests = []
  const fetch = url => {
    requests.push(String(url))
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, path: 'demo/example.tex', line: 7, column: 4 }),
    })
  }
  const { slot, en } = mount(makeReact(ready), { fetch })
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const image = flatten(tree).find(node => node.type === 'img')
  check('document preview accepts a double-click', typeof image?.props?.onDoubleClick === 'function')
  check('document preview hints at inverse search',
    image?.props?.title === 'Double-click to find the source line', String(image?.props?.title))
  image.props.onDoubleClick({
    currentTarget: {
      naturalWidth: 400,
      naturalHeight: 560,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 280 }),
    },
    clientX: 100,
    clientY: 50,
  })
  const url = String(requests[0])
  check('the document preview asks SyncTeX for the clicked point',
    url.includes('/synctex?') && url.includes('page=1') && url.includes('x=100.00')
    && url.includes('y=50.00'), url)
  check('the document preview request names the file', url.includes('path=demo%2Fexample.tex'), url)
}

section('state: ready (fixed zoom)')
{
  const { slot, en } = mount(makeReact({
    status: 'ready',
    pages: [{ url: 'blob:page-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 300,
    dpi: 144,
    pdfUrl: '',
    truncated: false,
  }, 1.5))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const nodes = flatten(tree)
  const images = nodes.filter(node => node.type === 'img')
  check('one page image', images.length === 1, String(images.length))
  const pageWrapper = nodes.find(node => node.props?.className === 'prismlx-page')
  check('page wrapper carries scaled px width', /^\d+px$/.test(String(pageWrapper?.props?.style?.width)),
    JSON.stringify(pageWrapper?.props?.style))
  check('zoom percentage shown', textOf(tree).includes('150%'), textOf(tree).slice(0, 160))
}

section('state: truncated preview')
{
  const { slot, en } = mount(makeReact({
    status: 'ready',
    pages: [{ url: 'blob:page-1', width: 1191, height: 1684 }],
    pageCount: 50,
    durationMs: 4200,
    dpi: 144,
    pdfUrl: '',
    truncated: true,
  }))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  check('truncation is stated', textOf(tree).includes('First 50 pages'), textOf(tree).slice(0, 220))
}

section('state: absolute address')
{
  const { slot } = mount(makeReact(undefined))
  const tree = slot.body(baseProps({ resourceAddress: 'dsh-resource://file/absolute/tmp/x.tex' }))
  check('no throw', tree !== null)
  check('pane never goes blank', textOf(tree).length > 0)
}

section('state: refreshing keeps the pages on screen')
{
  const { slot, en } = mount(makeReact({
    status: 'ready',
    refreshing: true,
    pages: [{ url: 'blob:page-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 500,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const images = flatten(tree).filter(node => node.type === 'img')
  const text = textOf(tree)
  check('pages stay visible', images.length === 1, String(images.length))
  check('refresh is announced', text.includes('Recompiling'), text.slice(0, 200))
  check('no full-pane spinner', !flatten(tree).some(node => node.props?.className === 'prismlx-spinner'))
}

section('state: download failure is visible')
{
  const ready = {
    status: 'ready',
    pages: [{ url: 'blob:page-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 500,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const { slot, en } = mount(makeReact(ready, 'fit', undefined, { status: 'failed' }))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const notes = flatten(tree).filter(node => node.props?.['data-tone'] === 'error')
  check('failure is announced', notes.some(node => textOf(node).includes('Download failed')),
    JSON.stringify(notes.map(node => textOf(node))))
  check('status role', notes.some(node => node.props?.role === 'status'))

  const second = mount(makeReact(ready, 'fit', undefined, { status: 'idle' }))
  const clean = second.slot.body(baseProps({ t: key => second.en.get(key) ?? key }))
  const downloadButton = flatten(clean).find(node => node.type === 'button'
    && node.props['aria-label'] === 'Download PDF')
  check('download enabled with a pdf url', downloadButton?.props?.disabled === false,
    String(downloadButton?.props?.disabled))
}

section('state: non-retryable error offers no dead-end retry')
{
  const { slot, en } = mount(makeReact({
    status: 'error',
    error: { code: 'engine-missing', message: 'pdflatex was not found' },
  }))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const text = textOf(tree)
  check('guidance shown', text.includes('No LaTeX engine was found'), text.slice(0, 160))
  check('no retry for a dead end', !flatten(tree).some(node => node.type === 'button'
    && node.props['aria-label'] === 'Retry'))
  check('the error can still be copied', flatten(tree).some(node => node.type === 'button'
    && node.props['aria-label'] === 'Copy the error'))
}

section('zoom steps follow the fit scale in a narrow pane')
{
  const ready = {
    status: 'ready',
    pages: [{ url: 'blob:page-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 500,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const { slot, en } = mount(makeReact(ready, 'fit', 400))
  const tree = slot.body(baseProps({ t: key => en.get(key) ?? key }))
  const buttons = flatten(tree).filter(node => node.type === 'button')
  const zoomOut = buttons.find(node => node.props['aria-label'] === 'Zoom out')
  const zoomIn = buttons.find(node => node.props['aria-label'] === 'Zoom in')
  // 1191 px at 144 dpi is 794 CSS px; in a 400 px pane fit is ~0.47, so no fixed
  // step is smaller than it and stepping out would grow the page.
  check('zoom out disabled at fit', zoomOut?.props?.disabled === true, String(zoomOut?.props?.disabled))
  check('zoom in available', zoomIn?.props?.disabled === false, String(zoomIn?.props?.disabled))
}

section('outline column layout')
{
  const { slots, en } = mount(makePanelReact({
    selected: 'demo/example.tex',
    documentSession: 'sess-1',
  }))
  const view = slots.find(entry => entry.options?.name === 'conversation.view')
  const tree = view.body({ t: key => en.get(key) ?? key })
  const nodes = flatten(tree)
  const workspace = nodes.find(node => node.props?.className === 'prismlx-workspace')
  check('the view is one workspace', workspace !== undefined)
  const outline = nodes.find(node => node.props?.className === 'prismlx-outline')
  const divider = nodes.find(node => node.props?.className === 'prismlx-divider')
  const editor = nodes.find(node => node.props?.className === 'prismlx-editor-pane')
  check('the outline column is on the left', outline !== undefined && editor !== undefined)
  check('no .tex file list or rows are rendered',
    !nodes.some(node => node.props?.className === 'prismlx-panel-list'
      || node.props?.className === 'prismlx-panel-row'
      || node.props?.className === 'prismlx-files'))
  check('a separator sits between the outline and the editor',
    divider !== undefined && nodes.indexOf(outline) < nodes.indexOf(divider)
    && nodes.indexOf(divider) < nodes.indexOf(editor))
  check('the separator is an accessible splitter', divider?.props?.role === 'separator'
    && divider?.props?.['aria-orientation'] === 'vertical'
    && divider?.props?.['aria-valuenow'] === 196
    && divider?.props?.['aria-valuemin'] === 140
    && divider?.props?.['aria-valuemax'] === 360
    && divider?.props?.tabIndex === 0, JSON.stringify(divider?.props))
  check('the outline column has a title', nodes.some(node =>
    node.props?.className === 'prismlx-outline-title'))
  check('no file-count subtitle remains', !/\d+ documents/.test(textOf(tree)), textOf(tree).slice(0, 120))
  check('no preview/source mode switch in this view',
    !nodes.some(node => node.props?.className === 'prismlx-mode'))
}

section('outline column: resize and hide')
{
  // Hidden: neither the column nor its divider renders, and the toggle still offers itself.
  const hidden = makePanelReact({ outlineOpen: false, selected: 'demo/example.tex' })
  const hiddenMount = mount(hidden)
  const hiddenView = hiddenMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const hiddenNodes = flatten(hiddenView.body({ t: key => hiddenMount.en.get(key) ?? key }))
  check('hiding the outline removes the column',
    !hiddenNodes.some(node => node.props?.className === 'prismlx-outline'))
  check('hiding the outline removes the divider',
    !hiddenNodes.some(node => node.props?.className === 'prismlx-divider'))
  check('the editor survives the hidden outline',
    hiddenNodes.some(node => node.props?.className === 'prismlx-editor-pane'))
  check('the hidden state offers a way back',
    hiddenNodes.some(node => node.type === 'button' && node.props['aria-label'] === 'Show the outline'))

  // Persisted width and visibility are read back from localStorage.
  globalThis.localStorage = fakeStorage({
    'prism-latex.outline-width': '300',
    'prism-latex.outline-open': 'open',
    'dsh.sessions.current': JSON.stringify({ sessionId: 'sess-1' }),
  })
  try {
    const stored = makePanelReact({ selected: 'demo/example.tex' })
    const storedMount = mount(stored)
    const storedView = storedMount.slots.find(entry => entry.options?.name === 'conversation.view')
    const storedNodes = flatten(storedView.body({ t: key => storedMount.en.get(key) ?? key }))
    const workspace = storedNodes.find(node => node.props?.className === 'prismlx-workspace')
    const divider = storedNodes.find(node => node.props?.className === 'prismlx-divider')
    check('the stored outline width is read back',
      workspace?.props?.style?.['--prism-outline-width'] === '300px',
      JSON.stringify(workspace?.props?.style))
    check('the stored width reaches the separator', divider?.props?.['aria-valuenow'] === 300,
      String(divider?.props?.['aria-valuenow']))
    // Keyboard nudging and double-click reset both persist through the same setter.
    divider.props.onKeyDown({ key: 'ArrowLeft', shiftKey: false, preventDefault() {} })
    check('arrow keys resize the outline', stored.__log.outlineWidth?.at(-1) === 290,
      JSON.stringify(stored.__log.outlineWidth))
    divider.props.onDoubleClick()
    check('double-click resets the outline width', stored.__log.outlineWidth?.at(-1) === 196,
      JSON.stringify(stored.__log.outlineWidth))
  } finally {
    delete globalThis.localStorage
  }

  // The header toggle flips the state and remembers it.
  const storage = fakeStorage({
    'dsh.sessions.current': JSON.stringify({ sessionId: 'sess-1' }),
  })
  globalThis.localStorage = storage
  try {
    const toggle = makePanelReact({ selected: 'demo/example.tex' })
    const toggleMount = mount(toggle)
    const toggleView = toggleMount.slots.find(entry => entry.options?.name === 'conversation.view')
    const nodes = flatten(toggleView.body({ t: key => toggleMount.en.get(key) ?? key }))
    const button = nodes.find(node => node.type === 'button'
      && node.props['aria-label'] === 'Hide the outline')
    check('the outline toggle is rendered', button !== undefined)
    button.props.onClick()
    check('the toggle hides the outline', toggle.__log.outlineOpen?.at(-1) === false,
      JSON.stringify(toggle.__log.outlineOpen))
    check('the outline choice is persisted', storage.writes.some(entry =>
      entry[0] === 'prism-latex.outline-open' && entry[1] === 'hidden'),
    JSON.stringify(storage.writes))
  } finally {
    delete globalThis.localStorage
  }
}

section('outline marks the section the editor is in')
{
  const source = {
    status: 'ready',
    path: 'demo/example.tex',
    text: '\\section{Alpha}\nalpha body\n\\section{Beta}\nbeta body',
    version: '1-1',
    truncated: false,
  }
  const props = { selected: 'demo/example.tex', documentSession: 'sess-1', source }

  // The editor reports its index through the prop; the panel stores it with its document.
  const reporting = makePanelReact(props)
  const reportingMount = mount(reporting)
  const reportingView = reportingMount.slots.find(entry => entry.options?.name === 'conversation.view')
  // The registered body returns the root element; its type is the panel component.
  const panelTree = reportingView.body({ t: key => reportingMount.en.get(key) ?? key })
    .type({ t: key => reportingMount.en.get(key) ?? key })
  const editorElement = findElement(panelTree, 'SourceEditor')
  check('the editor reports its active section',
    typeof editorElement?.props?.onActiveSection === 'function')
  editorElement.props.onActiveSection(1)
  check('the panel stores the reported index and document',
    reporting.__log.activeSection?.at(-1)?.index === 1
    && reporting.__log.activeSection?.at(-1)?.path === 'demo/example.tex',
    JSON.stringify(reporting.__log.activeSection))

  // With the reported index stored, only that row is current.
  const marked = makePanelReact({
    ...props,
    activeSection: { path: 'demo/example.tex', index: 1 },
  })
  const markedMount = mount(marked)
  const markedView = markedMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const rows = flatten(markedView.body({ t: key => markedMount.en.get(key) ?? key }))
    .filter(node => node.props?.className === 'prismlx-outline-row')
  check('the outline has one row per section', rows.length === 2, String(rows.length))
  check('the matching row is current', rows[1]?.props?.['aria-current'] === 'true'
    && rows[1]?.props?.['data-active'] === 'true',
  JSON.stringify(rows.map(row => row.props?.['aria-current'])))
  check('the other row is not current', rows[0]?.props?.['aria-current'] === undefined
    && rows[0]?.props?.['data-active'] === 'false')

  // A stale index, or an index from another file, never marks a row.
  for (const [label, activeSection] of [
    ['a too-large index', { path: 'demo/example.tex', index: 9 }],
    ['an index from another file', { path: 'demo/other.tex', index: 0 }],
    ['no index at all', undefined],
  ]) {
    const stale = makePanelReact({ ...props, activeSection })
    const staleMount = mount(stale)
    const staleView = staleMount.slots.find(entry => entry.options?.name === 'conversation.view')
    const staleRows = flatten(staleView.body({ t: key => staleMount.en.get(key) ?? key }))
      .filter(node => node.props?.className === 'prismlx-outline-row')
    check(`no row is current for ${label}`,
      staleRows.every(row => row.props?.['aria-current'] === undefined
        && row.props?.['data-active'] === 'false'),
    JSON.stringify(staleRows.map(row => row.props?.['data-active'])))
  }

  // Clicking a row marks it immediately, before the editor's scroll callback.
  const clicking = makePanelReact(props)
  const clickingMount = mount(clicking)
  const clickingView = clickingMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const clickRows = flatten(clickingView.body({ t: key => clickingMount.en.get(key) ?? key }))
    .filter(node => node.props?.className === 'prismlx-outline-row')
  clickRows[1].props.onClick()
  check('a clicked row becomes current immediately',
    clicking.__log.activeSection?.at(-1)?.index === 1
    && clicking.__log.activeSection?.at(-1)?.path === 'demo/example.tex',
    JSON.stringify(clicking.__log.activeSection))
  check('the clicked row still jumps the editor',
    clicking.__log.pendingJump?.at(-1)?.line === 3,
    JSON.stringify(clicking.__log.pendingJump))
}

section('entry points')
{
  const { slots, en } = mount(makeReact(undefined))
  const iconEntry = slots.find(entry => entry.options?.name === 'sidebar.panellist')
  const mainEntry = slots.find(entry => entry.options?.name === 'main')
  check('the left rail icon is registered', iconEntry !== undefined)
  check('the icon addresses the main panel', iconEntry?.options?.id === 'prism-latex'
    && mainEntry?.options?.key === iconEntry?.options?.id,
  `${iconEntry?.options?.id} / ${mainEntry?.options?.key}`)
  check('the icon has an order and a label', iconEntry?.options?.order === 30
    && iconEntry?.options?.label?.() === 'LaTeX', String(iconEntry?.options?.label?.()))
  check('the main panel is registered', mainEntry !== undefined)
  check('the main panel shares the view locale', mainEntry?.options?.locale === 'prismLatex',
    String(mainEntry?.options?.locale))
  const iconTree = iconEntry.body({ size: 18, active: true })
  check('the icon draws an svg', iconTree?.type === 'svg', String(iconTree?.type))
  check('the icon has prism paths', flatten(iconTree).length >= 3, String(flatten(iconTree).length))
  check('the conversation view is still registered',
    slots.some(entry => entry.options?.name === 'conversation.view'))
  // The panel behind the icon is the same surface as the view, so it renders the workspace.
  const mainTree = mainEntry.body({ t: key => en.get(key) ?? key })
  check('the main panel renders the workspace panel', flatten(mainTree).some(node =>
    node.props?.className === 'prismlx-panel'))
}

section('conversation view')
{
  const { slots, en } = mount(makeReact(undefined))
  const entry = slots.find(candidate => candidate.options?.name === 'conversation.view')
  check('LaTeX registered as a conversation view', entry !== undefined)
  check('view id is namespaced', entry?.options?.id === 'prism-latex', String(entry?.options?.id))
  check('view has a label thunk', typeof entry?.options?.label === 'function')
  const tree = entry.body({ t: key => en.get(key) ?? key })
  check('view renders the workspace panel', flatten(tree).some(node =>
    node.props?.className === 'prismlx-panel'))
}

section('panel: the shown preview sits beside the editor')
{
  const source = {
    status: 'ready',
    path: 'demo/example.tex',
    text: '\\section{Alpha}\nbody',
    version: '1-1',
    truncated: false,
  }
  const renderState = {
    status: 'ready',
    pages: [{ url: 'blob:view-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 500,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const requests = []
  const fetch = url => {
    requests.push(String(url))
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, path: 'demo/example.tex', line: 3, column: 2 }),
    })
  }
  globalThis.localStorage = { getItem: () => JSON.stringify({ sessionId: 'sess-1' }) }
  try {
    const react = makePanelReact({
      selected: 'demo/example.tex',
      renderState,
      paneWidth: 800,
      preview: true,
      source,
    })
    const { slots, en } = mount(react, { fetch })
    const entry = slots.find(candidate => candidate.options?.name === 'conversation.view')
    const tree = entry.body({ t: key => en.get(key) ?? key })
    const nodes = flatten(tree)
    const textarea = nodes.find(node => node.type === 'textarea')
    const image = nodes.find(node => node.type === 'img')
    check('editor pane is on screen', textarea !== undefined)
    check('preview pane is on screen at the same time', image !== undefined)
    check('both panes live in the single workspace',
      nodes.some(node => node.props?.className === 'prismlx-workspace'))
    check('no preview/source mode switch in this view',
      !nodes.some(node => node.props?.className === 'prismlx-mode'))
    check('preview accepts a double-click', typeof image?.props?.onDoubleClick === 'function')
    check('preview hints at inverse search',
      image?.props?.title === 'Double-click to find the source line', String(image?.props?.title))
    image.props.onDoubleClick({
      currentTarget: {
        naturalWidth: 400,
        naturalHeight: 560,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 280 }),
      },
      clientX: 100,
      clientY: 50,
    })
    const request = String(requests[0])
    check('the double-click asks SyncTeX for the clicked point',
      request.includes('/synctex?') && request.includes('page=1')
      && request.includes('x=100.00') && request.includes('y=50.00'), request)
    check('the request names the selected file and session',
      request.includes('session=sess-1') && request.includes('path=demo%2Fexample.tex'), request)
    check('the request carries the engine', request.includes('engine=latexmk'), request)

    // The editor is permanent, so a source loaded for the previous file must not appear
    // under the newly selected file's name.
    const staleReact = makePanelReact({
      listing: { status: 'ready', files: ['demo/example.tex', 'demo/other.tex'] },
      selected: 'demo/other.tex',
      source: { status: 'ready', path: 'demo/example.tex', text: 'old file', version: '1-1', truncated: false },
    })
    const staleMount = mount(staleReact, { fetch })
    const staleEntry = staleMount.slots.find(candidate => candidate.options?.name === 'conversation.view')
    const staleTree = staleEntry.body({ t: key => staleMount.en.get(key) ?? key })
    const staleNodes = flatten(staleTree)
    const staleText = staleNodes.map(node => (typeof node.text === 'string' ? node.text : '')).join(' ')
    check('a newly selected file never shows the previous file source',
      staleNodes.every(node => node.type !== 'textarea')
      && staleText.includes('Loading source'), staleText.slice(-160))
  } finally {
    delete globalThis.localStorage
  }
}

section('preview column: hidden by default, toggled independently')
{
  // Default: no preview column in the tree, and the header offers to open it.
  const hidden = makePanelReact({ selected: 'demo/example.tex' })
  const hiddenMount = mount(hidden)
  const hiddenView = hiddenMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const hiddenNodes = flatten(hiddenView.body({ t: key => hiddenMount.en.get(key) ?? key }))
  check('the preview column is hidden by default',
    !hiddenNodes.some(node => node.props?.className === 'prismlx-panel-doc'))
  const eye = hiddenNodes.find(node => node.type === 'button'
    && node.props['aria-label'] === 'Show the preview')
  check('a header control opens the preview', eye !== undefined)
  const toggleStorage = fakeStorage({
    'dsh.sessions.current': JSON.stringify({ sessionId: 'sess-1' }),
  })
  globalThis.localStorage = toggleStorage
  try {
    const toggled = makePanelReact({ selected: 'demo/example.tex' })
    const toggledMount = mount(toggled)
    const toggledView = toggledMount.slots.find(entry => entry.options?.name === 'conversation.view')
    const nodes = flatten(toggledView.body({ t: key => toggledMount.en.get(key) ?? key }))
    const button = nodes.find(node => node.type === 'button'
      && node.props['aria-label'] === 'Show the preview')
    button.props.onClick()
    check('the eye toggle shows the preview', toggled.__log.preview?.at(-1) === true,
      JSON.stringify(toggled.__log.preview))
    check('the preview choice is persisted', toggleStorage.writes.some(entry =>
      entry[0] === 'prism-latex.view-preview' && entry[1] === 'open'),
    JSON.stringify(toggleStorage.writes))
  } finally {
    delete globalThis.localStorage
  }

  // A remembered open preview is read back and rendered.
  globalThis.localStorage = fakeStorage({
    'prism-latex.view-preview': 'open',
    'dsh.sessions.current': JSON.stringify({ sessionId: 'sess-1' }),
  })
  try {
    const stored = makePanelReact({ selected: 'demo/example.tex' })
    const storedMount = mount(stored)
    const storedView = storedMount.slots.find(entry => entry.options?.name === 'conversation.view')
    const nodes = flatten(storedView.body({ t: key => storedMount.en.get(key) ?? key }))
    check('the stored preview choice is read back',
      nodes.some(node => node.props?.className === 'prismlx-panel-doc'))
    check('the open preview offers a way back', nodes.some(node => node.type === 'button'
      && node.props['aria-label'] === 'Hide the preview'))
  } finally {
    delete globalThis.localStorage
  }

  // Both toggles are independent.
  const bothOff = makePanelReact({ outlineOpen: false, preview: false, selected: 'demo/example.tex' })
  const bothOffMount = mount(bothOff)
  const bothOffView = bothOffMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const bothOffNodes = flatten(bothOffView.body({ t: key => bothOffMount.en.get(key) ?? key }))
  check('hiding both lists leaves the editor full width',
    bothOffNodes.some(node => node.props?.className === 'prismlx-editor-pane')
    && !bothOffNodes.some(node => node.props?.className === 'prismlx-outline')
    && !bothOffNodes.some(node => node.props?.className === 'prismlx-panel-doc'))
  const outlineOnly = makePanelReact({ outlineOpen: true, preview: false, selected: 'demo/example.tex' })
  const outlineOnlyMount = mount(outlineOnly)
  const outlineOnlyView = outlineOnlyMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const outlineOnlyNodes = flatten(outlineOnlyView.body({ t: key => outlineOnlyMount.en.get(key) ?? key }))
  check('the two toggles are independent (outline only)',
    outlineOnlyNodes.some(node => node.props?.className === 'prismlx-outline')
    && !outlineOnlyNodes.some(node => node.props?.className === 'prismlx-panel-doc'))
  const previewOnly = makePanelReact({ outlineOpen: false, preview: true, selected: 'demo/example.tex' })
  const previewOnlyMount = mount(previewOnly)
  const previewOnlyView = previewOnlyMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const previewOnlyNodes = flatten(previewOnlyView.body({ t: key => previewOnlyMount.en.get(key) ?? key }))
  check('the two toggles are independent (preview only)',
    previewOnlyNodes.some(node => node.props?.className === 'prismlx-panel-doc')
    && !previewOnlyNodes.some(node => node.props?.className === 'prismlx-outline'))
}

section('header status pill')
{
  const states = [
    { renderState: { status: 'compiling', path: 'demo/example.tex' }, tone: 'compiling', label: 'Compiling' },
    { renderState: { status: 'error', error: { code: 'network' }, path: 'demo/example.tex' }, tone: 'error', label: 'Error' },
    {
      renderState: {
        status: 'ready',
        path: 'demo/example.tex',
        pages: [{ url: 'blob:pill-1', width: 1191, height: 1684 }],
        pageCount: 3,
        durationMs: 400,
        dpi: 144,
        pdfUrl: '',
        truncated: false,
      },
      tone: 'ready',
      label: 'Ready',
      detail: '3 pages',
    },
  ]
  for (const state of states) {
    const react = makePanelReact({
      selected: 'demo/example.tex',
      documentSession: 'sess-1',
      renderState: state.renderState,
    })
    const { slots, en } = mount(react)
    const view = slots.find(entry => entry.options?.name === 'conversation.view')
    const nodes = flatten(view.body({ t: key => en.get(key) ?? key }))
    const pill = nodes.find(node => node.props?.className === 'prismlx-panel-status')
    check(`the pill shows the ${state.tone} state`,
      pill?.props?.['data-tone'] === state.tone
      && pill?.props?.role === 'status'
      && String(pill?.props?.['aria-label']).includes(state.label),
    JSON.stringify({ tone: pill?.props?.['data-tone'], label: pill?.props?.['aria-label'] }))
    check(`the ${state.tone} pill is a button`, pill?.type === 'button' && typeof pill?.props?.onClick === 'function')
    if (state.detail !== undefined) {
      check('the ready pill carries the page count',
        String(pill?.props?.['aria-label']).includes(state.detail),
        String(pill?.props?.['aria-label']))
    }
  }

  // Before anything has compiled there is no state to report, so the header's second slot
  // stays with the document name instead of an `Idle` pill.
  const idle = makePanelReact({ selected: 'demo/example.tex', renderState: { status: 'idle' } })
  const idleMount = mount(idle)
  const idleView = idleMount.slots.find(entry => entry.options?.name === 'conversation.view')
  const idleNodes = flatten(idleView.body({ t: key => idleMount.en.get(key) ?? key }))
  check('no pill before the first compile',
    !idleNodes.some(node => node.props?.className === 'prismlx-panel-status'))
  check('the idle header still names the document',
    idleNodes.some(node => node.props?.className === 'prismlx-panel-doc-name'))

  // The pill is the collapsed preview's state; with the preview open it steps aside.
  const open = makePanelReact({ selected: 'demo/example.tex', preview: true })
  const openMount = mount(open)
  const openView = openMount.slots.find(entry => entry.options?.name === 'conversation.view')
  check('no pill while the preview is open',
    !flatten(openView.body({ t: key => openMount.en.get(key) ?? key }))
      .some(node => node.props?.className === 'prismlx-panel-status'))

  // Clicking it opens the preview and remembers the choice.
  const storage = fakeStorage({ 'dsh.sessions.current': JSON.stringify({ sessionId: 'sess-1' }) })
  globalThis.localStorage = storage
  try {
    const react = makePanelReact({ selected: 'demo/example.tex', renderState: { status: 'compiling' } })
    const mountBundle = mount(react)
    const view = mountBundle.slots.find(entry => entry.options?.name === 'conversation.view')
    const pill = flatten(view.body({ t: key => mountBundle.en.get(key) ?? key }))
      .find(node => node.props?.className === 'prismlx-panel-status')
    pill.props.onClick()
    check('clicking the pill shows the preview', react.__log.preview?.at(-1) === true,
      JSON.stringify(react.__log.preview))
    check('clicking the pill persists the preview choice', storage.writes.some(entry =>
      entry[0] === 'prism-latex.view-preview' && entry[1] === 'open'),
    JSON.stringify(storage.writes))
  } finally {
    delete globalThis.localStorage
  }
}

section('panel: the render request carries the remembered engine')
{
  // The view has no engine picker of its own, so it compiles with the engine choice the
  // tab's picker remembers — the same value its SyncTeX lookup uses.
  globalThis.localStorage = {
    getItem: key => {
      if (key === 'prism-latex.engine') return 'xelatex'
      if (key === 'prism-latex.view-preview') return 'open'
      if (key === 'dsh.sessions.current') return JSON.stringify({ sessionId: 'sess-1' })
      return null
    },
  }
  try {
    const requests = []
    const fetch = url => {
      requests.push(String(url))
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: false }) })
    }
    const react = {
      ...makePanelReact({
        listing: { status: 'ready', files: ['demo/example.tex'] },
        selected: 'demo/example.tex',
      }),
      // Run effects so the compile request is issued; these render states issue none of
      // the editor's DOM effects because no source is loaded yet.
      useEffect(fn) {
        fn()
      },
    }
    const { slots, en } = mount(react, { fetch })
    const entry = slots.find(candidate => candidate.options?.name === 'conversation.view')
    // Flattening invokes the panel component, which is what runs its effects.
    flatten(entry.body({ t: key => en.get(key) ?? key }))
    const renderRequest = requests.find(url => String(url).includes('/render?'))
    check('the view compiles with the remembered engine',
      String(renderRequest).includes('engine=xelatex'), String(renderRequest))

    // With the preview hidden there is no compile at all.
    globalThis.localStorage = {
      getItem: key => (key === 'dsh.sessions.current'
        ? JSON.stringify({ sessionId: 'sess-1' })
        : null),
    }
    const hiddenRequests = []
    const hiddenFetch = url => {
      hiddenRequests.push(String(url))
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: false }) })
    }
    const hiddenReact = {
      ...makePanelReact({ selected: 'demo/example.tex' }),
      useEffect(fn) {
        fn()
      },
    }
    const hiddenMount = mount(hiddenReact, { fetch: hiddenFetch })
    const hiddenEntry = hiddenMount.slots.find(candidate => candidate.options?.name === 'conversation.view')
    flatten(hiddenEntry.body({ t: key => hiddenMount.en.get(key) ?? key }))
    check('a hidden preview issues no compile request',
      !hiddenRequests.some(url => String(url).includes('/render?')), JSON.stringify(hiddenRequests))
  } finally {
    delete globalThis.localStorage
  }
}

section('view follows the document the right sidebar publishes')
{
  const tabReady = {
    status: 'ready',
    pages: [{ url: 'blob:sidebar-1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 300,
    dpi: 144,
    pdfUrl: '',
    truncated: false,
  }
  const fetch = url => {
    const value = String(url)
    if (value.includes('/synctex?')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, path: 'demo/other.tex', line: 5, column: 2 }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: false }) })
  }
  const react = makeSurfaceReact({
    tab: { state: tabReady },
    panel: { selected: 'demo/other.tex', documentSession: 'sess-1' },
  })
  const bundle = mount(react, { fetch })
  react.__effects(true)

  // The right sidebar tab body mounts; its effect publishes that address.
  const tabEntry = bundle.slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  react.enter('LatexTab')
  const tabTree = tabEntry.body({
    t: key => bundle.en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: 'dsh-resource://file/session/sess-1/demo/other.tex', signal: new AbortController().signal } }),
  })
  react.leave()
  const tabNodes = flatten(tabTree, [], 0, react)
  const tabImage = tabNodes.find(node => node.type === 'img')
  check('the sidebar tab renders its page', tabImage !== undefined)
  // A double-click in the sidebar publishes a jump; it must not touch the pane's mode.
  if (tabImage !== undefined) {
    tabImage.props.onDoubleClick({
      currentTarget: {
        naturalWidth: 400,
        naturalHeight: 560,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 280 }),
      },
      clientX: 100,
      clientY: 50,
    })
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  check('the sidebar double-click never changes the pane mode',
    (react.__tabLog?.mode ?? []).length === 0, JSON.stringify(react.__tabLog?.mode))

  // The conversation view subscribes; both channels replay what the sidebar published.
  const viewEntry = bundle.slots.find(candidate => candidate.options?.name === 'conversation.view')
  const viewTree = flatten(viewEntry.body({ t: key => bundle.en.get(key) ?? key }), [], 0, react)
  react.__effects(false)
  check('the view follows the published document',
    (react.__log.selected ?? []).includes('demo/other.tex'),
    JSON.stringify(react.__log.selected))
  check('the view takes the published session',
    (react.__log.documentSession ?? []).includes('sess-1'),
    JSON.stringify(react.__log.documentSession))
  check('a sidebar double-click still sets the pending caret',
    (react.__log.pendingJump ?? []).some(jump => jump !== null && jump !== undefined && jump.line === 5),
    JSON.stringify(react.__log.pendingJump))
  const viewNodes = flatten(viewTree)
  check('the view grew an outline column and no file list',
    viewNodes.some(node => node.props?.className === 'prismlx-outline')
    && !viewNodes.some(node => node.props?.className === 'prismlx-panel-list'))
  check('the view preview stays hidden while the jump lands',
    !viewNodes.some(node => node.props?.className === 'prismlx-panel-doc')
    && viewNodes.some(node => node.props?.className === 'prismlx-editor-pane'))
}

section('empty state with no document')
{
  globalThis.localStorage = { getItem: () => JSON.stringify({ sessionId: 'sess-1' }) }
  try {
    const { slots, en } = mount(makePanelReact({}))
    const view = slots.find(entry => entry.options?.name === 'conversation.view')
    const nodes = flatten(view.body({ t: key => en.get(key) ?? key }))
    const text = nodes.map(node => (typeof node.text === 'string' ? node.text : '')).join(' ')
    const blank = nodes.find(node => node.props?.className === 'prismlx-panel-blank')
    check('the header survives the empty state',
      nodes.some(node => node.props?.className === 'prismlx-panel-head'))
    check('both toggles survive the empty state',
      nodes.some(node => node.type === 'button' && node.props['aria-label'] === 'Hide the outline')
      && nodes.some(node => node.type === 'button' && node.props['aria-label'] === 'Show the preview'))
    check('the columns step aside for one calm note',
      blank !== undefined
      && !nodes.some(node => node.props?.className === 'prismlx-workspace'
        || node.props?.className === 'prismlx-outline'
        || node.props?.className === 'prismlx-editor-pane'
        || node.props?.className === 'prismlx-panel-doc'))
    check('the empty state names the situation',
      text.includes('Open a document from the right sidebar.'), text.slice(0, 180))
    check('the empty state says where documents come from',
      text.includes('Open a .tex file in the right sidebar and it appears here.'), text.slice(0, 220))
    check('the empty state offers no fake buttons', flatten(blank).every(node => node.type !== 'button'))
    check('no file list is rendered', !nodes.some(node =>
      node.props?.className === 'prismlx-panel-list'))

    // A document that is known but still loading keeps the small note, not the empty state.
    const loading = makePanelReact({ selected: 'demo/example.tex', documentSession: 'sess-1' })
    const loadingMount = mount(loading)
    const loadingView = loadingMount.slots.find(entry => entry.options?.name === 'conversation.view')
    const loadingNodes = flatten(loadingView.body({ t: key => loadingMount.en.get(key) ?? key }))
    const loadingText = loadingNodes.map(node => (typeof node.text === 'string' ? node.text : '')).join(' ')
    check('a known document keeps the workspace while its source loads',
      loadingNodes.some(node => node.props?.className === 'prismlx-workspace')
      && loadingNodes.some(node => node.props?.className === 'prismlx-outline')
      && !loadingNodes.some(node => node.props?.className === 'prismlx-panel-blank'))
    check('the loading source keeps the small note',
      loadingText.includes('Loading source'), loadingText.slice(-140))
  } finally {
    delete globalThis.localStorage
  }
}

section('right sidebar tab type')
{
  const { tabType } = mount(makeReact(undefined))
  check('tab type registered', tabType !== undefined)
  check('id is the package name', tabType?.id === 'prism-latex', String(tabType?.id))
  check('own kind', tabType?.kind === 'latex', String(tabType?.kind))
  check('recognizes LaTeX suffixes',
    Array.isArray(tabType?.patterns)
      && tabType.patterns.length === 3
      && tabType.patterns.every(pattern => typeof pattern === 'string' && pattern.startsWith('dsh-resource://file/')),
    JSON.stringify(tabType?.patterns))
  check('extension band wins over the builtin viewer', tabType?.priority === 'extension',
    String(tabType?.priority))
  check('title is the decoded basename',
    tabType?.title('dsh-resource://file/session/s1/demo/example.tex') === 'example.tex',
    String(tabType?.title?.('dsh-resource://file/session/s1/demo/example.tex')))
  check('claims session file addresses', tabType?.canOpen(ADDRESS) === true)
  // `claim(address, kind)` throws when canOpen refuses, so it must accept every address
  // the patterns matched, including the absolute form.
  check('accepts absolute file addresses',
    tabType?.canOpen('dsh-resource://file/absolute/tmp/x.tex') === true)
  check('still rejects other suffixes', tabType?.canOpen('dsh-resource://file/session/s/x.md') === false)
  check('canOpen never throws on junk', tabType?.canOpen(undefined) === false
    && tabType?.canOpen(42) === false)
}

section('right sidebar tab chip')
{
  const { slots } = mount(makeReact(undefined))
  // No title seat: the chip keeps the registry's captured text on one line. The prism
  // glyph that used to sit before it read as a warning triangle and wrapped narrow tabs.
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab.title')
  check('no custom chip rendering', entry === undefined, String(entry?.options?.key))
}

section('right sidebar tab body')
{
  const { slots, en } = mount(makeTabReact())
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  check('body registered under the type id', entry?.options?.key === 'prism-latex',
    String(entry?.options?.key))
  check('body is a component', typeof entry?.body === 'function')

  const props = (t, reactState) => ({
    t: key => t.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })

  const compiling = entry.body(props(en))
  const nodes = flatten(compiling)
  check('tab root', nodes[0]?.props?.className === 'prismlx-tabroot', String(nodes[0]?.props?.className))
  check('view switch', nodes.some(node => node.props?.role === 'group'
    && node.props['aria-label'] === 'View mode'))
  check('toolbar status', nodes.some(node => node.props?.className === 'prismlx-tabstatus'
    && node.props?.role === 'status'))
  check('status tone dot', nodes.some(node => node.props?.className === 'prismlx-dot'
    && node.props?.['data-state'] === 'compiling'))
  const modeButtons = nodes.filter(node => node.props?.className === 'prismlx-mode')
  check('three modes', modeButtons.length === 3, String(modeButtons.length))
  check('preview is the default', modeButtons[0]?.props?.['aria-pressed'] === true)
  check('every mode has an accessible name', modeButtons.every(button =>
    typeof button.props['aria-label'] === 'string' && button.props['aria-label'] !== ''),
  JSON.stringify(modeButtons.map(button => button.props['aria-label'])))
  check('every mode draws a symbol', modeButtons.every(button =>
    flatten(button).some(node => node.type === 'svg' && node.props.width === 15)))
  check('symbols carry a tooltip', modeButtons.every(button =>
    typeof button.props.title === 'string' && button.props.title !== ''),
  JSON.stringify(modeButtons.map(button => button.props.title)))
  const splitIcon = flatten(modeButtons[2]).find(node => node.type === 'svg')
  check('split symbol has two panes', flatten(splitIcon).filter(node => node.type === 'path'
    || node.type === 'rect').length === 3,
  String(flatten(splitIcon).length))
  check('compiling status', nodes.some(node => node.props?.role === 'status'))
}

section('right sidebar tab body: error state')
{
  const errorState = {
    status: 'error',
    error: { code: 'latex-error', message: 'Undefined control sequence', line: 7, logTail: '! x' },
  }
  const { slots, en } = mount(makeTabReact({ state: errorState }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const text = textOf(tree)
  check('error message shown', text.includes('LaTeX reported an error'), text.slice(0, 200))
  check('log tail shown', text.includes('Undefined control sequence'))
  check('retry offered', flatten(tree).some(node => node.type === 'button'
    && node.props['aria-label'] === 'Retry'))
}

section('right sidebar tab body: inverse search')
{
  const readyState = {
    status: 'ready',
    pages: [{ url: 'blob:t1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 800,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const requests = []
  const fetch = url => {
    requests.push(String(url))
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, path: 'demo/example.tex', line: 12 }),
    })
  }
  const react = makeTabReact({ state: readyState })
  const { slots, en } = mount(react, { fetch })
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const image = flatten(tree).find(node => node.type === 'img')
  check('page accepts a double-click', typeof image?.props?.onDoubleClick === 'function')
  check('page hints at inverse search',
    image?.props?.title === 'Double-click to find the source line', String(image?.props?.title))
  image.props.onDoubleClick({
    currentTarget: {
      naturalWidth: 400,
      naturalHeight: 560,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 280 }),
    },
    clientX: 100,
    clientY: 50,
  })
  const url = String(requests[0])
  // 200 px rendered from 400 px at 144 dpi: 100 pt across, 50 pt down.
  check('coordinates are PDF points', url.includes('page=1') && url.includes('x=100.00')
    && url.includes('y=50.00'), url)
  check('inverse search carries the engine', url.includes('engine='), url)
  // The pane must keep the mode the user picked; the jump is delivered elsewhere.
  await new Promise(resolve => setTimeout(resolve, 0))
  check('double-click never changes the pane mode', react.__calls.mode.length === 0,
    JSON.stringify(react.__calls.mode))
}

section('right sidebar tab body: error report actions')
{
  const errorState = {
    status: 'error',
    error: { code: 'latex-error', message: 'Paragraph ende', line: 42, logTail: '! Emergency stop.' },
  }
  const sent = []
  const inputActions = {
    captureInsertion: () => ({ rev: 3 }),
    insertText: (text) => { sent.push(text); return true },
  }
  const { slots, en } = mount(makeTabReact({ state: errorState }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
    inputActions,
  })
  const nodes = flatten(tree)
  const copy = nodes.find(node => node.type === 'button' && node.props['aria-label'] === 'Copy the error')
  const send = nodes.find(node => node.type === 'button'
    && node.props['aria-label'] === 'Send the error to the chat')
  check('copy action offered', copy !== undefined)
  check('send action offered', send !== undefined)
  let copyError = ''
  try {
    copy.props.onClick()
  } catch (error) {
    copyError = `${error?.message} @ ${String(error?.stack ?? '').split('\n')[1] ?? ''}`
  }
  check('copy click does not throw', copyError === '', copyError)
  send.props.onClick()
  check('send inserts one report', sent.length === 1, String(sent.length))
  const jump = nodes.find(node => node.type === 'button'
    && String(node.props['aria-label']).startsWith('Jump to line'))
  check('error line is a jump control', jump !== undefined)
  check('jump names the line', jump?.props?.['aria-label'] === 'Jump to line 42',
    String(jump?.props?.['aria-label']))
  check('report is actionable', sent[0].includes('demo/example.tex')
    && sent[0].includes('line 42') && sent[0].includes('Paragraph ende')
    && sent[0].includes('```log'), JSON.stringify(sent[0]?.slice(0, 200)))
}

section('right sidebar tab body: preview state')
{
  const readyState = {
    status: 'ready',
    pages: [{ url: 'blob:t1', width: 1191, height: 1684 }, { url: 'blob:t2', width: 1191, height: 1684 }],
    pageCount: 2,
    durationMs: 800,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const { slots, en } = mount(makeTabReact({ state: readyState }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const images = flatten(tree).filter(node => node.type === 'img')
  const text = textOf(tree)
  check('both pages rendered in the pane', images.length === 2, String(images.length))
  check('page source', images[0]?.props?.src === 'blob:t1', String(images[0]?.props?.src))
  check('ready status text', textOf(tree).includes('2 pages'), textOf(tree).slice(0, 160))
  check('download symbol rendered', flatten(tree).some(node => node.props?.className === 'prismlx-glyph'))
  check('meta line', text.includes('2 pages') && text.includes('0.8'), text.slice(0, 200))
  check('download available', flatten(tree).some(node => node.type === 'button'
    && node.props['aria-label'] === 'Download PDF'))
}

section('right sidebar tab body: source mode')
{
  const text = '\\documentclass[11pt]{article}\nhello'
  const source = { status: 'ready', path: 'demo/example.tex', text, version: '12-345', truncated: false }
  const { slots, en } = mount(makeTabReact({ mode: 'source', source }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const nodes = flatten(tree)
  const area = nodes.find(node => node.type === 'textarea')
  check('editor textarea', area !== undefined)
  check('editor holds the source', area?.props?.defaultValue === text,
    JSON.stringify(area?.props?.defaultValue))
  // Uncontrolled textarea: a `value` prop would make React rewrite the DOM on every
  // keystroke and drop the browser's native undo stack (⌘Z).
  check('editor stays uncontrolled', area?.props?.value === undefined, String(area?.props?.value))
  check('editor is labelled', typeof area?.props?.['aria-label'] === 'string'
    && area.props['aria-label'].length > 0)
  const codeLines = nodes.filter(node => node.props?.className === 'prismlx-codeline')
  check('highlight layer per line', codeLines.length === 2, String(codeLines.length))
  check('tokens in the layer', nodes.some(node => node.props?.className === 'prismlx-tok'))
  const tokenTypes = new Set(nodes.filter(node => node.props?.className === 'prismlx-tok')
    .map(node => node.props?.['data-type']))
  check('control sequences tokenized', tokenTypes.has('command'), [...tokenTypes].join(','))
  check('optional arguments tokenized', tokenTypes.has('option'), [...tokenTypes].join(','))
  check('braces tokenized', tokenTypes.has('bracket'), [...tokenTypes].join(','))
  const gutter = nodes.filter(node => node.props?.className === 'prismlx-gutter')
  check('gutter column', gutter.length === 1, String(gutter.length))
  check('gutter numbers', flatten(gutter[0]).filter(node => typeof node.text === 'string' && node.text === '1').length >= 1)
  check('no page images in source mode', nodes.every(node => node.type !== 'img'))
  check('save hidden without edits', !nodes.some(node => node.props?.className === 'prismlx-save-button'))
  check('compile control present', nodes.some(node => node.type === 'button'
    && String(node.props['aria-label']).startsWith('Compile')))
}

section('right sidebar tab body: latex token classes')
{
  const text = [
    '\\usepackage[utf8]{inputenc}',
    '\\begin{itemize}',
    '  % a comment',
    '  \\item $x^2 + \\frac{1}{2}$',
    '\\end{itemize}',
    '\\section{Heading}',
  ].join('\n')
  const source = { status: 'ready', path: 'demo/example.tex', text, version: '9-9', truncated: false }
  const { slots, en } = mount(makeTabReact({ mode: 'source', source }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const types = new Set(flatten(tree)
    .filter(node => node.props?.className === 'prismlx-tok')
    .map(node => node.props['data-type']))
  for (const type of ['command', 'option', 'bracket', 'environment', 'comment', 'math', 'section']) {
    check(`token class ${type}`, types.has(type), [...types].join(','))
  }
}

section('right sidebar tab body: error without a line')
{
  const errorState = { status: 'error', error: { code: 'network' } }
  const { slots, en } = mount(makeTabReact({ state: errorState }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  check('no jump control without a line', !flatten(tree).some(node => node.type === 'button'
    && String(node.props['aria-label'] ?? '').startsWith('Jump to line')))
}

section('right sidebar tab body: code font zoom')
{
  const text = '\\documentclass{article}'
  const source = { status: 'ready', path: 'demo/example.tex', text, version: '3-3', truncated: false }
  const { slots, en } = mount(makeTabReact({ mode: 'source', source }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const nodes = flatten(tree)
  const shell = nodes.find(node => node.props?.className === 'prismlx-editor-shell')
  check('type size variable', shell?.props?.style?.['--prism-code-size'] === '12px',
    JSON.stringify(shell?.props?.style))
  check('editor sits inside the shell', nodes.some(node => node.props?.className === 'prismlx-editor'))
  const area = nodes.find(node => node.type === 'textarea')
  const press = key => {
    let prevented = false
    area.props.onKeyDown({
      metaKey: true,
      key,
      preventDefault: () => { prevented = true },
      currentTarget: { selectionStart: 0, selectionEnd: 0, value: text },
    })
    return prevented
  }
  check('cmd+= intercepted (no page zoom)', press('=') === true)
  check('cmd+- intercepted', press('-') === true)
  check('cmd+0 intercepted', press('0') === true)
  check('cmd+f intercepted (no page find)', press('f') === true)
  check('cmd+g intercepted', press('g') === true)
  check('plain key not intercepted', press('a') === false)
  const engine = nodes.find(node => node.type === 'select')
  check('engine picker rendered', engine !== undefined)
  check('engine picker is labelled', engine?.props?.['aria-label'] === 'Engine',
    String(engine?.props?.['aria-label']))
  const choices = (engine?.props?.children ?? []).map(option => option.props.value)
  check('four engines offered', JSON.stringify(choices) === JSON.stringify(
    ['latexmk', 'pdflatex', 'xelatex', 'lualatex']), JSON.stringify(choices))
  check('latexmk is the default', engine?.props?.value === 'latexmk', String(engine?.props?.value))
}

section('right sidebar tab body: engine picker preference')
{
  const stored = {}
  globalThis.localStorage = {
    getItem: key => (key === 'prism-latex.engine' ? 'xelatex' : null),
    setItem: (key, value) => { stored[key] = String(value) },
  }
  try {
    const source = { status: 'ready', path: 'demo/example.tex', text: '', version: '5-5', truncated: false }
    const { slots, en } = mount(makeTabReact({ mode: 'source', source }))
    const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
    const tree = entry.body({
      t: key => en.get(key) ?? key,
      useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
    })
    const engine = flatten(tree).find(node => node.type === 'select')
    check('stored engine is selected', engine?.props?.value === 'xelatex',
      String(engine?.props?.value))
    engine.props.onChange({ target: { value: 'lualatex' } })
    check('engine choice persists under its key', stored['prism-latex.engine'] === 'lualatex',
      JSON.stringify(stored))
  } finally {
    delete globalThis.localStorage
  }
}

section('right sidebar tab body: engine reaches the render request')
{
  const requests = []
  const fetch = url => {
    requests.push(String(url))
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: false, error: { code: 'network' } }),
    })
  }
  const render = react => {
    const { slots, en } = mount(react, { fetch })
    const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
    return entry.body({
      t: key => en.get(key) ?? key,
      useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
    })
  }
  render({ ...makeTabReact(), useEffect(fn) { fn() } })
  check('default engine is requested', String(requests[0]).includes('engine=latexmk'),
    String(requests[0]))
  globalThis.localStorage = {
    getItem: key => (key === 'prism-latex.engine' ? 'xelatex' : null),
    setItem: () => {},
  }
  try {
    render({ ...makeTabReact(), useEffect(fn) { fn() } })
  } finally {
    delete globalThis.localStorage
  }
  check('stored engine is requested', String(requests[1]).includes('engine=xelatex'),
    String(requests[1]))
}

section('right sidebar tab body: bracket editing')
{
  const source = { status: 'ready', path: 'demo/example.tex', text: '', version: '5-5', truncated: false }
  const { slots, en } = mount(makeTabReact({ mode: 'source', source }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const area = flatten(tree).find(node => node.type === 'textarea')
  const makeArea = (value, start, end = start) => ({
    value,
    selectionStart: start,
    selectionEnd: end,
    setSelectionRange(nextStart, nextEnd) {
      this.selectionStart = nextStart
      this.selectionEnd = nextEnd
    },
  })
  const press = (target, key) => {
    let prevented = false
    area.props.onKeyDown({
      key,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: () => { prevented = true },
      currentTarget: target,
    })
    return prevented
  }

  const braces = makeArea('', 0)
  check('typing { auto-closes', press(braces, '{') === true)
  check('closer inserted', braces.value === '{}', JSON.stringify(braces.value))
  check('caret sits inside the pair', braces.selectionStart === 1, String(braces.selectionStart))

  const wrapped = makeArea('x', 0, 1)
  press(wrapped, '(')
  check('selection is wrapped', wrapped.value === '(x)', JSON.stringify(wrapped.value))

  const skip = makeArea('{}', 1)
  check('closer steps over', press(skip, '}') === true && skip.selectionStart === 2
    && skip.value === '{}', `${skip.selectionStart} ${JSON.stringify(skip.value)}`)

  const backspace = makeArea('{}', 1)
  check('backspace removes an empty pair', press(backspace, 'Backspace') === true
    && backspace.value === '', JSON.stringify(backspace.value))

  const indent = makeArea('  item', 6)
  press(indent, 'Enter')
  check('enter keeps indentation', indent.value === '  item\n  ', JSON.stringify(indent.value))
}

section('right sidebar tab body: dirty draft')
{
  const source = { status: 'ready', path: 'demo/example.tex', text: 'one', version: '12-345', truncated: false }
  const { slots, en } = mount(makeTabReact({ mode: 'source', source, draft: 'one two' }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const nodes = flatten(tree)
  check('draft is shown', nodes.find(node => node.type === 'textarea')?.props?.defaultValue === 'one two')
  check('save appears for unsaved changes', nodes.some(node => node.props?.className === 'prismlx-save-button'
    && node.props['aria-label'].startsWith('Save')))
}

section('right sidebar tab body: save conflict')
{
  const source = { status: 'ready', path: 'demo/example.tex', text: 'one', version: '12-345', truncated: false }
  const { slots, en } = mount(makeTabReact({
    mode: 'split', source, draft: 'one two', save: { status: 'conflict' },
  }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const text = textOf(tree)
  check('conflict banner', text.includes('Changed on disk'), text.slice(0, 200))
  check('reload action', flatten(tree).some(node => node.type === 'button'
    && node.props['aria-label'] === 'Reload from disk'))
}

section('right sidebar tab body: refresh keeps pages with a progress line')
{
  const readyState = {
    status: 'ready',
    refreshing: true,
    pages: [{ url: 'blob:t1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 400,
    dpi: 144,
    pdfUrl: 'api/prism-latex/pdf?session=sess-1&path=demo/example.tex',
    truncated: false,
  }
  const { slots, en } = mount(makeTabReact({ state: readyState }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, title: 'example.tex', signal: new AbortController().signal } }),
  })
  const nodes = flatten(tree)
  check('pages stay visible', nodes.some(node => node.type === 'img'))
  check('progress line', nodes.some(node => node.props?.className === 'prismlx-progress'
    && node.props?.role === 'progressbar'))
  check('refreshing tone', nodes.some(node => node.props?.className === 'prismlx-dot'
    && node.props?.['data-state'] === 'compiling'))
}

section('right sidebar tab body: side-by-side mode')
{
  const readyState = {
    status: 'ready',
    pages: [{ url: 'blob:t1', width: 1191, height: 1684 }],
    pageCount: 1,
    durationMs: 400,
    dpi: 144,
    pdfUrl: '',
    truncated: false,
  }
  const source = { status: 'ready', path: 'demo/example.tex', text: 'line one', truncated: false }
  const { slots, en } = mount(makeTabReact({ mode: 'split', state: readyState, source }))
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const panes = flatten(tree).filter(node => node.props?.className === 'prismlx-pane')
  check('two panes', panes.length === 2, String(panes.length))
  check('pane split container', flatten(tree).some(node => node.props?.className === 'prismlx-split'))
  check('source pane present', panes.some(node => node.props?.['data-pane'] === 'source'))
  check('preview pane present', panes.some(node => node.props?.['data-pane'] === 'preview'))
  check('page image in the split', flatten(tree).some(node => node.type === 'img'))
}

section('right sidebar tab body: workspace trust toggle')
{
  const requests = []
  const fetch = (url, init) => {
    requests.push({ url: String(url), init })
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, trustedWorkspace: true, shellEscapeFromConfig: false, workspaceName: 'PaperA' }),
    })
  }
  const { slots, en } = mount(makeTabReact(), { fetch })
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const toggle = flatten(tree).find(node => node.type === 'button'
    && String(node.props?.className ?? '').includes('prismlx-shell-toggle'))
  check('workspace trust toggle rendered in toolbar', toggle !== undefined)
  check('workspace trust toggle starts unpressed', toggle?.props?.['aria-pressed'] === 'false',
    String(toggle?.props?.['aria-pressed']))
  toggle.props.onClick()
  const firstPost = requests.find(req => req.url.includes('/trust'))
  check('clicking unpressed toggle posts trusted: true',
    firstPost?.init?.method === 'POST'
    && firstPost?.init?.body === JSON.stringify({ session: 'sess-1', trusted: true }),
    JSON.stringify(firstPost))

  const namedUntrusted = mount(makeTabReact({
    state: {
      status: 'error',
      error: {
        code: 'latex-error',
        message: 'failed',
        trustedWorkspace: false,
        shellEscapeFromConfig: false,
        workspaceName: 'PaperA',
      },
    },
  }), { fetch })
  const untrustedTree = namedUntrusted.slots.find(c => c.options?.name === 'sidebar.right.pane.tab').body({
    t: key => namedUntrusted.en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const untrustedToggle = flatten(untrustedTree).find(node => node.type === 'button'
    && String(node.props?.className ?? '').includes('prismlx-shell-toggle'))
  check('untrusted toggle names the workspace',
    untrustedToggle?.props?.['aria-label'] === 'Trust "PaperA" to allow -shell-escape',
    String(untrustedToggle?.props?.['aria-label']))

  const trustedMount = mount(makeTabReact({
    state: {
      status: 'error',
      error: {
        code: 'latex-error',
        message: 'failed',
        trustedWorkspace: true,
        shellEscapeFromConfig: false,
        workspaceName: 'PaperA',
      },
    },
  }), { fetch })
  const trustedTree = trustedMount.slots.find(c => c.options?.name === 'sidebar.right.pane.tab').body({
    t: key => trustedMount.en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const trustedToggle = flatten(trustedTree).find(node => node.type === 'button'
    && String(node.props?.className ?? '').includes('prismlx-shell-toggle'))
  check('trusted workspace lights the toggle', trustedToggle?.props?.['aria-pressed'] === 'true',
    String(trustedToggle?.props?.['aria-pressed']))
  check('trusted toggle names revoke action',
    trustedToggle?.props?.['aria-label'] === 'Trusted workspace "PaperA" (-shell-escape enabled) — click to revoke',
    String(trustedToggle?.props?.['aria-label']))
  trustedToggle.props.onClick()
  const revokePost = requests.filter(req => req.url.includes('/trust')).at(-1)
  check('clicking trusted toggle posts trusted: false',
    revokePost?.init?.body === JSON.stringify({ session: 'sess-1', trusted: false }),
    JSON.stringify(revokePost))

  const configMount = mount(makeTabReact({
    state: {
      status: 'error',
      error: {
        code: 'latex-error',
        message: 'failed',
        trustedWorkspace: false,
        shellEscapeFromConfig: true,
        workspaceName: 'PaperA',
      },
    },
  }), { fetch })
  const configTree = configMount.slots.find(c => c.options?.name === 'sidebar.right.pane.tab').body({
    t: key => configMount.en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const configToggle = flatten(configTree).find(node => node.type === 'button'
    && String(node.props?.className ?? '').includes('prismlx-shell-toggle'))
  check('config-enabled shell escape marks toggle pressed and disabled',
    configToggle?.props?.['aria-pressed'] === 'true' && configToggle?.props?.disabled === true,
    JSON.stringify(configToggle?.props))
}

section('right sidebar tab body: workspace trust error recovery')
{
  const requests = []
  const fetch = (url, init) => {
    requests.push({ url: String(url), init })
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, trustedWorkspace: true, shellEscapeFromConfig: false, workspaceName: 'PaperA' }),
    })
  }
  const flagged = {
    status: 'error',
    error: {
      code: 'latex-error',
      message: 'Package standalone Error: failed',
      line: 236,
      shellEscapeNeeded: true,
      trustedWorkspace: false,
      shellEscapeFromConfig: false,
      workspaceName: 'PaperA',
    },
  }
  const { slots, en } = mount(makeTabReact({ state: flagged }), { fetch })
  const entry = slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const tree = entry.body({
    t: key => en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  const cta = flatten(tree).find(node => node.type === 'button'
    && node.props?.className === 'prismlx-error-cta')
  check('shell-escape failure offers workspace trust button', cta !== undefined)
  check('recovery button labels the action', textOf(cta).includes('Trust workspace & retry'),
    textOf(cta))
  check('recovery button tooltip names the workspace',
    String(cta?.props?.title).includes('PaperA'), String(cta?.props?.title))
  cta.props.onClick()
  const trustPost = requests.find(req => req.url.includes('/trust'))
  check('clicking recovery button posts trusted: true',
    trustPost?.init?.method === 'POST'
    && trustPost?.init?.body === JSON.stringify({ session: 'sess-1', trusted: true }),
    JSON.stringify(trustPost))

  const textOnly = {
    status: 'error',
    error: {
      code: 'latex-error',
      message: "Use the '-shell-escape' option.",
      line: 12,
    },
  }
  const textMount = mount(makeTabReact({ state: textOnly }), { fetch })
  const textEntry = textMount.slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const textTree = textEntry.body({
    t: key => textMount.en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  check('shell-escape message triggers recovery button too',
    flatten(textTree).some(node => node.type === 'button' && node.props?.className === 'prismlx-error-cta'))

  const unrelated = {
    status: 'error',
    error: {
      code: 'latex-error',
      message: 'Undefined control sequence',
      line: 12,
    },
  }
  const otherMount = mount(makeTabReact({ state: unrelated }), { fetch })
  const otherEntry = otherMount.slots.find(candidate => candidate.options?.name === 'sidebar.right.pane.tab')
  const otherTree = otherEntry.body({
    t: key => otherMount.en.get(key) ?? key,
    useTabInfo: () => ({ tab: { contentId: ADDRESS, signal: new AbortController().signal } }),
  })
  check('unrelated LaTeX error hides workspace trust button',
    !flatten(otherTree).some(node => node.type === 'button' && node.props?.className === 'prismlx-error-cta'))
}

section('panel: workspace trust error recovery')
{
  const requests = []
  const fetch = (url, init) => {
    requests.push({ url: String(url), init })
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, trustedWorkspace: true, shellEscapeFromConfig: false, workspaceName: 'PaperA' }),
    })
  }
  const react = makePanelReact({
    documentSession: 'sess-1',
    selected: 'demo/example.tex',
    preview: true,
    renderState: {
      status: 'error',
      path: 'demo/example.tex',
      error: {
        code: 'latex-error',
        message: 'Shell escape needed',
        shellEscapeNeeded: true,
        trustedWorkspace: false,
        shellEscapeFromConfig: false,
        workspaceName: 'PaperA',
      },
    },
  })
  const { slots, en } = mount(react, { fetch })
  const entry = slots.find(candidate => candidate.options?.name === 'conversation.view')
  const tree = entry.body({ t: key => en.get(key) ?? key })
  const cta = flatten(tree).find(node => node.type === 'button'
    && node.props?.className === 'prismlx-error-cta')
  check('panel error card offers workspace trust button', cta !== undefined)
  cta.props.onClick()
  const trustPost = requests.find(req => req.url.includes('/trust'))
  check('panel recovery button posts trusted: true',
    trustPost?.init?.method === 'POST'
    && trustPost?.init?.body === JSON.stringify({ session: 'sess-1', trusted: true }),
    JSON.stringify(trustPost))
}

section(failures === 0 ? 'PASS — all checks green' : `FAIL — ${failures} check(s) failed`)
process.exitCode = failures === 0 ? 0 : 1
