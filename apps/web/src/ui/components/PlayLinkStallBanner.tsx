import { useI18n } from '../i18n/useI18n.ts'

export function PlayLinkStallBanner({
  stallSeconds,
}: {
  stallSeconds: number | null
}) {
  const { messages } = useI18n()
  if (stallSeconds === null) return null
  return (
    <p className="play-link-stall" role="status">
      {messages.play.linkStall(stallSeconds)}
    </p>
  )
}
