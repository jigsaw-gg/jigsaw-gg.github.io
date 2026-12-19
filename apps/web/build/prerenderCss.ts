import { readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { transform, type Selector, type SelectorComponent } from 'lightningcss'

/** Present on `#root` in the static home HTML; React removes it on mount. */
export const PRERENDER_ROOT_CLASS = 'prerender'

const SOURCE_CSS = ['src/index.css', 'src/App.css'] as const

const ROOT_SCOPE: SelectorComponent[] = [
  { type: 'id', name: 'root' },
  { type: 'class', name: PRERENDER_ROOT_CLASS },
]

const DESCENDANT: SelectorComponent = {
  type: 'combinator',
  value: 'descendant',
}

function rewriteCssUrls(css: string, cssFile: string, webRoot: string): string {
  return css.replace(
    /url\(\s*(['"]?)(\.[^'")]+)\1\s*\)/g,
    (_match, quote: string, spec: string) => {
      const abs = resolve(dirname(cssFile), spec)
      const urlPath = `/${relative(webRoot, abs).split(sep).join('/')}`
      return `url(${quote}${urlPath}${quote})`
    },
  )
}

export function readSourceAppCss(webRoot: string): string {
  return SOURCE_CSS.map((rel) => {
    const abs = resolve(webRoot, rel)
    return rewriteCssUrls(readFileSync(abs, 'utf8'), abs, webRoot)
  }).join('\n')
}

export function readBuiltAppCss(indexHtml: string, distDir: string): string {
  const hrefs = [
    ...indexHtml.matchAll(
      /<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi,
    ),
    ...indexHtml.matchAll(
      /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']stylesheet["'][^>]*>/gi,
    ),
  ].map((match) => match[1])
  const unique = [...new Set(hrefs)]
  if (unique.length === 0) {
    throw new Error('prerender-css: built index.html has no stylesheet link')
  }
  return unique
    .map((href) => {
      const path = href.split('?')[0] ?? href
      const file = resolve(distDir, path.replace(/^\//, ''))
      return readFileSync(file, 'utf8')
    })
    .join('\n')
}

function isCombinator(
  component: SelectorComponent,
): component is Extract<SelectorComponent, { type: 'combinator' }> {
  return component.type === 'combinator'
}

function isDocumentCompound(compound: SelectorComponent[]): boolean {
  return compound.some((component) => {
    if (component.type === 'universal') return true
    if (component.type === 'id' && component.name === 'root') return true
    if (
      component.type === 'type' &&
      (component.name === 'html' || component.name === 'body')
    ) {
      return true
    }
    return component.type === 'pseudo-class' && component.kind === 'root'
  })
}

function splitCompounds(selector: Selector): {
  compound: SelectorComponent[]
  combinator: SelectorComponent | null
}[] {
  const parts: {
    compound: SelectorComponent[]
    combinator: SelectorComponent | null
  }[] = []
  let current: SelectorComponent[] = []
  for (const component of selector) {
    if (isCombinator(component)) {
      parts.push({ compound: current, combinator: component })
      current = []
    } else {
      current.push(component)
    }
  }
  parts.push({ compound: current, combinator: null })
  return parts
}

export function scopePrerenderSelector(selector: Selector): Selector {
  const parts = splitCompounds(selector)
  const firstComponent = parts.findIndex(
    (part) => !isDocumentCompound(part.compound),
  )
  if (firstComponent === -1) return selector
  if (firstComponent === 0) {
    return [...ROOT_SCOPE, DESCENDANT, ...selector]
  }
  const scoped: Selector = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    if (i === firstComponent) {
      scoped.push(...ROOT_SCOPE, DESCENDANT)
    }
    scoped.push(...part.compound)
    if (part.combinator) scoped.push(part.combinator)
  }
  return scoped
}

export function scopePrerenderCss(css: string, minify: boolean): string {
  const result = transform({
    filename: 'prerender.css',
    code: Buffer.from(css),
    minify,
    visitor: {
      Selector(selector) {
        return scopePrerenderSelector(selector)
      },
    },
  })
  return result.code.toString()
}

export function escapeInlineCss(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style')
}
