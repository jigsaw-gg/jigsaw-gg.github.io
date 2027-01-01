/** Funny animal emoji shown next to a player, chosen from their name. */
const FUNNY_ANIMAL_EMOJIS = [
  '🐸',
  '🐼',
  '🦊',
  '🐨',
  '🐯',
  '🦁',
  '🐮',
  '🐷',
  '🐵',
  '🙈',
  '🐔',
  '🐧',
  '🦆',
  '🦉',
  '🦇',
  '🐺',
  '🦄',
  '🐝',
  '🦋',
  '🐌',
  '🐞',
  '🐢',
  '🐙',
  '🦀',
  '🐡',
  '🐬',
  '🐳',
  '🦈',
  '🐊',
  '🦓',
  '🐘',
  '🦒',
  '🦘',
  '🦙',
  '🐐',
  '🦌',
  '🐩',
  '🐈',
  '🦝',
  '🦨',
  '🦥',
  '🦔',
  '🐿️',
  '🦦',
  '🦫',
  '🦩',
  '🦚',
  '🦜',
  '🦭',
] as const

function animalSeed(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** FNV-1a over Unicode code points so the same name always maps to one animal. */
function hashName(name: string): number {
  let hash = 2166136261
  for (const char of name) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Stable funny animal emoji for this player name, or empty when the name is blank. */
export function animalEmojiFor(name: string): string {
  const seed = animalSeed(name)
  if (!seed) return ''
  return FUNNY_ANIMAL_EMOJIS[hashName(seed) % FUNNY_ANIMAL_EMOJIS.length]
}

/** Display label with the name-based animal emoji in front. */
export function playerNameWithAnimal(name: string): string {
  const emoji = animalEmojiFor(name)
  return emoji ? `${emoji} ${name}` : name
}
