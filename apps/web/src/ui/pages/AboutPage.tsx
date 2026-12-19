import { useEffect, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import { useGameRelay } from '../../debug/relay/useGameRelay.ts'
import { useServerBuildInfo } from '../../debug/useServerBuildInfo.ts'
import { AboutDiagnostics } from './AboutDiagnostics.tsx'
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

const MIT_LICENSE_URL =
  'https://github.com/jigsaw-gg/jigsaw-gg.github.io/blob/master/LICENSE'
const SONNISS_LICENSE_URL = 'https://sonniss.com/gdc-bundle-license/'
const UNLICENSE_URL = 'https://unlicense.org/'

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
  const { messages } = useI18n()
  const [webLogOpen, setWebLogOpen] = useState(false)
  const [serverLogOpen, setServerLogOpen] = useState(false)
  const commit = import.meta.env.VITE_BUILD_COMMIT
  const commitLog = import.meta.env.VITE_BUILD_COMMIT_LOG
  const serverBuild = useServerBuildInfo()
  const serverCommit =
    serverBuild.status === 'ready' ? serverBuild.info.commit : ''
  const serverLog = serverBuild.status === 'ready' ? serverBuild.info.log : ''
  const relay = useGameRelay()
  const about = messages.about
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

      <AboutDiagnostics relay={relay} />

      <section
        className="status-card about-license"
        aria-labelledby="about-license-title"
      >
        <div className="status-card__header">
          <h2 id="about-license-title">{about.licenseTitle}</h2>
        </div>
        <p className="about-license__text">
          {about.licenseProject}{' '}
          <a href={MIT_LICENSE_URL} target="_blank" rel="noopener noreferrer">
            {about.licenseMit}
          </a>
          .
        </p>
        <p className="about-license__text">
          {about.licenseSound}{' '}
          <a
            href={SONNISS_LICENSE_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {about.licenseSonniss}
          </a>
          .
        </p>
        <p className="about-license__text">
          {about.licenseFinish}{' '}
          <a href={UNLICENSE_URL} target="_blank" rel="noopener noreferrer">
            {about.licenseUnlicense}
          </a>
          .
        </p>
      </section>
    </main>
  )
}
