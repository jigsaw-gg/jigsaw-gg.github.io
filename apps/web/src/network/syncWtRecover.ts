import { event, SESSION_ID_ATTR } from '../otel/index.ts'
import { isWebTransportEnabled } from '../core/transportPrefs.ts'
import { supportsWebTransport } from './webTransport.ts'
import {
  WT_PROBE_RETRY_MS,
  WT_STABLE_MS,
  closeWebTransportProbe,
  openWebTransportProbe,
  sleepMs,
  waitForWebTransportStable,
  webTransportProbeUrl,
} from './wtRecover.ts'

export type PlayWtRecoverHost = {
  gameId: string
  closed: () => boolean
  websocketForced: () => boolean
  setWebsocketForced: (forced: boolean) => void
  playWebTransportUrl: () => string | undefined
  reconnect: () => Promise<void>
  transportKind: () => 'webtransport' | 'websocket' | null
  preferWebsocket: () => void
}

export class PlayWtRecover {
  private abort: AbortController | null = null
  private probe: WebTransport | null = null
  private readonly host: PlayWtRecoverHost

  constructor(host: PlayWtRecoverHost) {
    this.host = host
  }

  stop(): void {
    this.abort?.abort()
    this.abort = null
    closeWebTransportProbe(this.probe)
    this.probe = null
  }

  start(): void {
    if (this.host.closed() || this.abort) return
    if (!isWebTransportEnabled() || !supportsWebTransport()) return
    const playUrl = this.host.playWebTransportUrl()
    if (!playUrl) return
    const probeUrl = webTransportProbeUrl(playUrl)
    if (!probeUrl) return
    const abort = new AbortController()
    this.abort = abort
    void this.run(probeUrl, abort.signal)
  }

  private async run(probeUrl: string, signal: AbortSignal): Promise<void> {
    while (
      !signal.aborted &&
      !this.host.closed() &&
      this.host.websocketForced()
    ) {
      try {
        const probe = await openWebTransportProbe(probeUrl)
        if (signal.aborted || this.host.closed()) {
          closeWebTransportProbe(probe)
          return
        }
        this.probe = probe
        const stable = await waitForWebTransportStable(
          probe,
          WT_STABLE_MS,
          signal,
        )
        closeWebTransportProbe(probe)
        this.probe = null
        if (!stable || signal.aborted || this.host.closed()) {
          if (!signal.aborted) await sleepMs(WT_PROBE_RETRY_MS, signal)
          continue
        }
        this.host.setWebsocketForced(false)
        this.stop()
        event('networking', 'game_play_webtransport_restored', {
          [SESSION_ID_ATTR]: this.host.gameId,
        })
        try {
          await this.host.reconnect()
        } catch {
          this.host.preferWebsocket()
          return
        }
        if (this.host.transportKind() !== 'webtransport') {
          this.host.preferWebsocket()
        }
        return
      } catch {
        if (signal.aborted || this.host.closed()) return
        await sleepMs(WT_PROBE_RETRY_MS, signal)
      }
    }
  }
}
