import { useI18n } from '../i18n/useI18n.ts'

export function PlayLinkStallBanner({
  stallSeconds,
  serverOffline = false,
}: {
  stallSeconds: number | null
  serverOffline?: boolean
}) {
  const { messages } = useI18n()
  if (stallSeconds === null) return null
  return (
    <p className="play-link-stall" role="status">
      {serverOffline
        ? messages.play.serverOffline(stallSeconds)
        : messages.play.linkStall(stallSeconds)}
    </p>
  )
}
