import { animalEmojiFor } from '../../playerAnimal.ts'

export function PlayerAnimalMark({ name }: { name: string }) {
  const emoji = animalEmojiFor(name)
  if (!emoji) return null
  return (
    <span className="player-animal" aria-hidden="true">
      {emoji}
    </span>
  )
}
