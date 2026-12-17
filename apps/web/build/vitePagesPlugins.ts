import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const SHARE_IMAGE = 'share.png'
const SHARE_IMAGE_HOST = 'https://jigsaw-gg.github.io'
/** Content-hash prefix length for `share.<hash>.png` cache busting on Pages. */
const SHARE_HASH_LEN = 6

/**
 * Hash `public/share.png`, emit `share.<prefix>.png`, and plant that name in
 * absolute OG/Twitter image URLs. GitHub Pages (and Telegram previews) cache
 * aggressively; a stable `/share.png` URL would keep showing a stale image.
 */
export function shareImageCacheBust(webRoot: string): Plugin {
  let hashedName = SHARE_IMAGE

  return {
    name: 'share-image-cache-bust',
    apply: 'build',
    buildStart() {
      const source = resolve(webRoot, 'public', SHARE_IMAGE)
      const hash = createHash('sha256')
        .update(readFileSync(source))
        .digest('hex')
        .slice(0, SHARE_HASH_LEN)
      hashedName = `share.${hash}.png`
    },
    transformIndexHtml(html) {
      const from = `${SHARE_IMAGE_HOST}/${SHARE_IMAGE}`
      const to = `${SHARE_IMAGE_HOST}/${hashedName}`
      return html.includes(from) ? html.replaceAll(from, to) : html
    },
    writeBundle() {
      if (hashedName === SHARE_IMAGE) return
      renameSync(
        resolve(webRoot, 'dist', SHARE_IMAGE),
        resolve(webRoot, 'dist', hashedName),
      )
    },
  }
}

/**
 * GitHub Pages serves 404.html for unknown paths with status 404, which
 * drops link previews. Real index.html files under /play, /about, and /cuts
 * return 200 (invite OG tags; About in Telegram; piece-cuts page). 404.html
 * still boots other SPA routes.
 */
export function githubPagesSpaFallback(webRoot: string): Plugin {
  return {
    name: 'github-pages-spa-fallback',
    apply: 'build',
    writeBundle() {
      const outDir = resolve(webRoot, 'dist')
      const index = resolve(outDir, 'index.html')
      copyFileSync(index, resolve(outDir, '404.html'))
      for (const dir of ['play', 'about', 'cuts']) {
        const target = resolve(outDir, dir)
        mkdirSync(target, { recursive: true })
        copyFileSync(index, resolve(target, 'index.html'))
      }
    },
  }
}

/**
 * Case-insensitive checkouts (macOS default) cannot hold both `agents.md` and
 * `AGENTS.md` in `public/`. Pages is Linux/case-sensitive, so emit the
 * uppercase twin from the lowercase source at build time.
 */
export function duplicateAgentsMd(webRoot: string): Plugin {
  return {
    name: 'duplicate-agents-md',
    apply: 'build',
    writeBundle() {
      const outDir = resolve(webRoot, 'dist')
      copyFileSync(resolve(outDir, 'agents.md'), resolve(outDir, 'AGENTS.md'))
    },
  }
}
