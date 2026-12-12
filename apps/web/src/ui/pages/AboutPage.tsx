import { useEffect, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import { useGameRelay } from '../../debug/relay/useGameRelay.ts'
import { useServerBuildInfo } from '../../debug/useServerBuildInfo.ts'
import type { RelayStatus } from '../../debug/relay/types.ts'
import { playTelegramInviteUrl } from '../../telegram/config.ts'
import { readTelegramDebugInfo } from '../../telegram/webApp.ts'
import {
  isWebTransportEnabled,
  setWebTransportEnabled,
  subscribeWebTransportEnabled,
} from '../../core/transportPrefs.ts'
import { WEB_COMMIT_SHA, WEB_FILES_SHA } from '../../otel/buildMeta.ts'
import {
  DEV_MODE_UNLOCK_GAP_MS,
  advanceDevModeUnlock,
  disableConditionalDevMode,
  enableConditionalDevMode,
} from '../../core/devMode.ts'
import { useConditionalDevMode, useDevModeEnabled } from '../useDevMode.ts'

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement) return true
  if (target instanceof HTMLSelectElement) return true
  if (!(target instanceof HTMLInputElement)) return false
  const type = target.type
  return (
    type === 'text' ||
    type === 'search' ||
    type === 'url' ||
    type === 'email' ||
    type === 'password' ||
    type === 'tel' ||
    type === 'number' ||
    type === ''
  )
}

function relayStatusLabel(
  status: RelayStatus,
  messages: ReturnType<typeof useI18n>['messages']['about'],
): string {
  switch (status) {
    case 'connecting':
      return messages.relayStatusConnecting
    case 'connected':
      return messages.relayStatusConnected
    case 'disconnected':
      return messages.relayStatusDisconnected
    case 'failed':
      return messages.relayStatusFailed
  }
}

function relayTone(status: RelayStatus): 'ok' | 'wait' | 'bad' {
  if (status === 'connected') return 'ok'
  if (status === 'connecting') return 'wait'
  return 'bad'
}

function formatLogTime(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleTimeString(locale)
}

function BuildCommitTarget({
  label,
  commit,
  log,
  logId,
  logOpen,
  onToggleLog,
  commitShow,
  commitHide,
}: {
  label: string
  commit: string
  log: string
  logId: string
  logOpen: boolean
  onToggleLog: () => void
  commitShow: string
  commitHide: string
}) {
  if (!commit && !log) return null
  return (
    <div className="about-build-target">
      <h3 className="about-build-target__title">{label}</h3>
      {commit ? (
        <p className="about-version">
          <code className="about-version__commit">{commit}</code>
        </p>
      ) : null}
      {log ? (
        <div
          className={
            logOpen ? 'about-commit about-commit--open' : 'about-commit'
          }
        >
          <pre id={logId} className="about-commit__log">
            {log}
          </pre>
          <button
            type="button"
            className="button about-commit__toggle"
            aria-expanded={logOpen}
            aria-controls={logId}
            onClick={onToggleLog}
          >
            {logOpen ? commitHide : commitShow}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function AboutPage() {
  const { locale, messages } = useI18n()
  const [webLogOpen, setWebLogOpen] = useState(false)
  const [serverLogOpen, setServerLogOpen] = useState(false)
  const commit = import.meta.env.VITE_BUILD_COMMIT
  const commitLog = import.meta.env.VITE_BUILD_COMMIT_LOG
  const serverBuild = useServerBuildInfo()
  const serverCommit =
    serverBuild.status === 'ready' ? serverBuild.info.commit : ''
  const serverLog = serverBuild.status === 'ready' ? serverBuild.info.log : ''
  const telegram = readTelegramDebugInfo()
  const sampleInvite = playTelegramInviteUrl('sampleSessionId012345')
  const relay = useGameRelay()
  const about = messages.about
  const tone = relayTone(relay.status)
  const webTransportEnabled = useSyncExternalStore(
    subscribeWebTransportEnabled,
    isWebTransportEnabled,
    () => true,
  )
  const devMode = useDevModeEnabled()
  const conditionalDevMode = useConditionalDevMode()

  useEffect(() => {
    // Local vite is already in dev mode. The sequence is the Pages unlock.
    if (import.meta.env.DEV) return
    let progress = 0
    let timer = 0
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }
      if (isTextEntryTarget(event.target)) return
      if (event.key.length !== 1) return
      const step = advanceDevModeUnlock(progress, event.key)
      if (step.unlocked) {
        progress = 0
        window.clearTimeout(timer)
        enableConditionalDevMode()
        return
      }
      progress = step.progress
      window.clearTimeout(timer)
      if (progress === 0) return
      timer = window.setTimeout(() => {
        progress = 0
      }, DEV_MODE_UNLOCK_GAP_MS)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <main className="page">
      <h1>{about.title}</h1>
      <p className="lede">{about.lede}</p>
      {commit ||
      commitLog ||
      serverCommit ||
      serverLog ||
      serverBuild.status === 'loading' ? (
        <section
          className="status-card about-commit-section"
          aria-labelledby="about-commit-title"
        >
          <div className="status-card__header">
            <h2 id="about-commit-title">{about.version}</h2>
          </div>
          <BuildCommitTarget
            label={about.versionWeb}
            commit={commit}
            log={commitLog}
            logId="about-commit-log-web"
            logOpen={webLogOpen}
            onToggleLog={() => setWebLogOpen((open) => !open)}
            commitShow={about.commitShow}
            commitHide={about.commitHide}
          />
          {devMode ? (
            <dl className="facts about-build-stamps">
              <div>
                <dt>web.commit_sha</dt>
                <dd>
                  <code>{WEB_COMMIT_SHA || '—'}</code>
                </dd>
              </div>
              <div>
                <dt>web.files_sha</dt>
                <dd>
                  <code>{WEB_FILES_SHA || '—'}</code>
                </dd>
              </div>
            </dl>
          ) : null}
          {serverBuild.status === 'loading' ? (
            <div className="about-build-target">
              <h3 className="about-build-target__title">
                {about.versionServer}
              </h3>
              <p className="about-version about-version--muted">
                {about.versionServerLoading}
              </p>
            </div>
          ) : (
            <BuildCommitTarget
              label={about.versionServer}
              commit={serverCommit}
              log={serverLog}
              logId="about-commit-log-server"
              logOpen={serverLogOpen}
              onToggleLog={() => setServerLogOpen((open) => !open)}
              commitShow={about.commitShow}
              commitHide={about.commitHide}
            />
          )}
        </section>
      ) : null}

      <section
        className="status-card about-options"
        aria-labelledby="about-options-title"
      >
        <div className="status-card__header">
          <h2 id="about-options-title">{about.optionsTitle}</h2>
        </div>
        <div className="about-options__list">
          <label className="about-options__option">
            <input
              type="checkbox"
              checked={webTransportEnabled}
              onChange={(event) => {
                setWebTransportEnabled(event.target.checked)
                relay.reconnect()
              }}
            />
            {about.optionsWebTransport}
          </label>
          <label className="about-options__option">
            <input type="checkbox" checked disabled />
            {about.optionsWebSocket}
          </label>
          {!import.meta.env.DEV && conditionalDevMode ? (
            <button
              type="button"
              className="button about-options__devmode"
              onClick={() => disableConditionalDevMode()}
            >
              Disable devmode
            </button>
          ) : null}
        </div>
      </section>

      <section
        className="status-card about-relay"
        aria-labelledby="about-relay-title"
        aria-live="polite"
      >
        <div className="status-card__header">
          <h2 id="about-relay-title">{about.relayTitle}</h2>
          <span className={`badge badge--${tone}`}>
            {relayStatusLabel(relay.status, about)}
          </span>
        </div>
        <dl className="facts">
          <div>
            <dt>{about.relayTransport}</dt>
            <dd>
              {relay.transportType
                ? relay.transportType === 'webtransport'
                  ? 'WebTransport'
                  : 'WebSocket'
                : about.relayTransportNone}
            </dd>
          </div>
          <div>
            <dt>{about.relayStatus}</dt>
            <dd>{relayStatusLabel(relay.status, about)}</dd>
          </div>
          <div>
            <dt>{about.relayLatency}</dt>
            <dd>
              {relay.latencyMs === null
                ? about.relayLatencyNone
                : `${relay.latencyMs} ms`}
            </dd>
          </div>
          <div>
            <dt>{about.relayWebTransportUrl}</dt>
            <dd>
              <code>{relay.webtransportUrl}</code>
            </dd>
          </div>
          <div>
            <dt>{about.relayWebSocketUrl}</dt>
            <dd>
              <code>{relay.websocketUrl}</code>
            </dd>
          </div>
        </dl>

        {relay.error ? (
          <div className="banner banner--error" role="alert">
            <p>{relay.error}</p>
          </div>
        ) : null}

        <div className="about-relay__actions">
          <button
            type="button"
            className="button"
            onClick={relay.sendPing}
            disabled={relay.status !== 'connected'}
          >
            {about.relaySendPing}
          </button>
          <button type="button" className="button" onClick={relay.reconnect}>
            {about.relayReconnect}
          </button>
          <label className="about-relay__auto">
            <input
              type="checkbox"
              checked={relay.autoPing}
              onChange={(event) => relay.setAutoPing(event.target.checked)}
              disabled={relay.status !== 'connected'}
            />
            {about.relayAutoPing}
          </label>
        </div>

        <h3 className="status-card__subtitle">{about.relayLog}</h3>
        {relay.messages.length === 0 ? (
          <p className="muted">{about.relayLogEmpty}</p>
        ) : (
          <ul className="event-list about-relay__log">
            {relay.messages.map((entry) => (
              <li key={entry.id}>
                <p className="event-list__time">
                  {formatLogTime(entry.at, locale)} · {entry.direction}
                </p>
                <pre className="payload">{entry.text}</pre>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        className="status-card about-telegram"
        aria-labelledby="about-telegram-title"
      >
        <div className="status-card__header">
          <h2 id="about-telegram-title">{about.telegramDebug}</h2>
        </div>
        <dl className="facts">
          <div>
            <dt>miniApp</dt>
            <dd>{telegram.miniApp ? 'yes' : 'no'}</dd>
          </div>
          <div>
            <dt>platform</dt>
            <dd>{telegram.platform}</dd>
          </div>
          <div>
            <dt>version</dt>
            <dd>{telegram.version}</dd>
          </div>
          <div>
            <dt>colorScheme</dt>
            <dd>{telegram.colorScheme}</dd>
          </div>
          <div>
            <dt>start_param</dt>
            <dd>
              <code>{telegram.startParam ?? '—'}</code>
            </dd>
          </div>
          <div>
            <dt>tgWebAppStartParam</dt>
            <dd>
              <code>{telegram.tgWebAppStartParam ?? '—'}</code>
            </dd>
          </div>
          <div>
            <dt>initData length</dt>
            <dd>{telegram.initDataLength}</dd>
          </div>
          <div>
            <dt>user</dt>
            <dd>
              <code>
                {telegram.userId === null
                  ? '—'
                  : [
                      telegram.userId,
                      telegram.username && `@${telegram.username}`,
                      [telegram.firstName, telegram.lastName]
                        .filter(Boolean)
                        .join(' '),
                      telegram.languageCode,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </code>
            </dd>
          </div>
          <div>
            <dt>bot</dt>
            <dd>
              <code>
                @{telegram.botUsername}/{telegram.miniAppShortName}
              </code>
            </dd>
          </div>
          <div>
            <dt>title</dt>
            <dd>{telegram.miniAppTitle}</dd>
          </div>
          <div>
            <dt>viewport</dt>
            <dd>
              {Math.round(telegram.viewportHeight)}px
              {telegram.isExpanded ? ' · expanded' : ''}
            </dd>
          </div>
          <div>
            <dt>sample deep link</dt>
            <dd>
              <code>{sampleInvite}</code>
            </dd>
          </div>
          <div>
            <dt>href</dt>
            <dd>
              <code>{telegram.href || '—'}</code>
            </dd>
          </div>
          <div>
            <dt>search</dt>
            <dd>
              <code>{telegram.search || '—'}</code>
            </dd>
          </div>
          <div>
            <dt>hash</dt>
            <dd>
              <code>{telegram.hash || '—'}</code>
            </dd>
          </div>
        </dl>
        <h3 className="status-card__subtitle">{about.telegramUrlParams}</h3>
        {telegram.urlLaunchParams.length === 0 ? (
          <p className="muted">{about.telegramUrlParamsEmpty}</p>
        ) : (
          <dl className="facts about-telegram__url-params">
            {telegram.urlLaunchParams.map(({ key, value }) => (
              <div key={key} className="about-telegram__url-param">
                <dt>{key}</dt>
                <dd>
                  <code>{value || '—'}</code>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    </main>
  )
}
