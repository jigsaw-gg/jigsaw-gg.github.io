import type { Locale } from './locale.ts'
import { enNicknames } from './nicknamesEn.ts'
import { esNicknames } from './nicknamesEs.ts'
import { ruNicknames } from './nicknamesRu.ts'

type Gender = 'm' | 'f' | 'n'

type FlatNicknames = {
  gendered: false
  adjectives: readonly string[]
  nouns: readonly string[]
}

type GenderedAdjective = { m: string; f: string; n?: string }

type GenderedNicknames = {
  gendered: true
  adjectives: readonly GenderedAdjective[]
  nouns: readonly { word: string; gender: Gender }[]
}

const NICKNAMES: Record<Locale, FlatNicknames | GenderedNicknames> = {
  en: enNicknames,
  es: esNicknames,
  ru: ruNicknames,
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

function adjectiveFor(adjective: GenderedAdjective, gender: Gender): string {
  if (gender === 'n') return adjective.n ?? adjective.m
  return adjective[gender]
}

/** One adjective and one noun from the lists for this locale, joined by a hyphen. */
export function nicknameFor(locale: Locale): string {
  const catalog = NICKNAMES[locale]
  if (!catalog.gendered) {
    return `${pick(catalog.adjectives)}-${pick(catalog.nouns)}`
  }
  const noun = pick(catalog.nouns)
  return `${adjectiveFor(pick(catalog.adjectives), noun.gender)}-${noun.word}`
}
