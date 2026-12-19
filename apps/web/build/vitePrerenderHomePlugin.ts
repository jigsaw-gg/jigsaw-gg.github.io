import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer, type Plugin, type ViteDevServer } from 'vite'
import {
  escapeInlineCss,
  PRERENDER_ROOT_CLASS,
  readBuiltAppCss,
  readSourceAppCss,
  scopePrerenderCss,
} from './prerenderCss.ts'

const ROOT_EMPTY = '<div id="root"></div>'
const TELEGRAM_SDK_STUB = '\0jigsaw-telegram-sdk-stub'
const HOME_PATHS = new Set(['/', '/index.html'])
const HEAD_CLOSE = '</head>'

function injectRoot(html: string, body: string): string {
  if (!html.includes(ROOT_EMPTY)) {
    throw new Error('prerender-home: index.html is missing an empty #root')
  }
  return html.replace(
    ROOT_EMPTY,
    `<div id="root" class="${PRERENDER_ROOT_CLASS}">${body}</div>`,
  )
}

function injectCss(html: string, css: string): string {
  if (!html.includes(HEAD_CLOSE)) {
    throw new Error('prerender-home: index.html is missing </head>')
  }
  const tag = `<style id="prerender-css">${escapeInlineCss(css)}</style>`
  return html.replace(HEAD_CLOSE, `    ${tag}\n  ${HEAD_CLOSE}`)
}

function injectHome(html: string, body: string, css: string): string {
  return injectCss(injectRoot(html, body), css)
}

async function renderHome(server: ViteDevServer): Promise<string> {
  const mod = (await server.ssrLoadModule('/src/prerenderHome.tsx')) as {
    renderHomeHtml: () => string
  }
  // React 19 may hoist image preloads into the markup; keep #root as page HTML.
  return mod.renderHomeHtml().replace(/<link rel="preload" as="image"[^>]*>/g, '')
}

/**
 * `@twa-dev/sdk` reads `window` at import time. SSR of the home page only
 * needs a stub so the New puzzle tree can render in Node.
 */
export function telegramSdkSsrStub(): Plugin {
  return {
    name: 'telegram-sdk-ssr-stub',
    enforce: 'pre',
    resolveId(id, _importer, options) {
      if (!options?.ssr) return
      if (id === '@twa-dev/sdk' || id.startsWith('@twa-dev/sdk/')) {
        return TELEGRAM_SDK_STUB
      }
    },
    load(id) {
      if (id !== TELEGRAM_SDK_STUB) return
      return 'export default { initData: "", initDataUnsafe: {} }\n'
    },
  }
}

/**
 * Put the New puzzle page into `index.html` so crawlers see the same copy as
 * the live home screen. Inline scoped CSS styles that first paint; React
 * removes the root class and replaces the markup with `createRoot`.
 * SPA copies (`/play`, `/about`, `/cuts`, `404.html`) stay empty shells.
 */
export function vitePrerenderHomePlugin(webRoot: string): Plugin {
  let mode = 'production'
  let isBuild = false

  return {
    name: 'prerender-home',
    configResolved(config) {
      mode = config.mode
      isBuild = config.command === 'build'
    },
    async transformIndexHtml(html, ctx) {
      if (!ctx.server) return html
      const requestPath = (ctx.originalUrl ?? ctx.path).split('?')[0] ?? ''
      if (!HOME_PATHS.has(requestPath)) return html
      const css = scopePrerenderCss(readSourceAppCss(webRoot), false)
      return injectHome(html, await renderHome(ctx.server), css)
    },
    async closeBundle() {
      if (!isBuild) return
      const server = await createServer({
        root: webRoot,
        configFile: resolve(webRoot, 'vite.config.ts'),
        mode,
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'error',
      })
      try {
        const distDir = resolve(webRoot, 'dist')
        const indexPath = resolve(distDir, 'index.html')
        const html = readFileSync(indexPath, 'utf8')
        const css = scopePrerenderCss(readBuiltAppCss(html, distDir), true)
        writeFileSync(
          indexPath,
          injectHome(html, await renderHome(server), css),
        )
      } finally {
        await server.close()
      }
    },
  }
}
