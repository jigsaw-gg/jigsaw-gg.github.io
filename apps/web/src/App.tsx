import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { EmbeddedSafariWarning } from './ui/components/EmbeddedSafariWarning.tsx'
import { OtelDebugDock } from './ui/components/OtelDebugDock.tsx'
import { SiteHeader } from './ui/components/SiteHeader.tsx'
import { useDevModeEnabled } from './ui/useDevMode.ts'
import { AboutPage } from './ui/pages/AboutPage.tsx'
import { CutsPage } from './ui/pages/CutsPage.tsx'
import { NetworkStatusPage } from './ui/pages/NetworkStatusPage.tsx'
import { PlayPage } from './ui/pages/PlayPage.tsx'
import { PuzzlesPage } from './ui/pages/PuzzlesPage.tsx'
import { normalizeSessionId, playInvitePath } from './play/session.ts'
import { TelegramUi } from './telegram/TelegramUi.tsx'
import './ui/ensureDebugRelay.ts'
import './App.css'

function CutsRoute() {
  const devMode = useDevModeEnabled()
  if (!devMode) return <Navigate to="/" replace />
  return <CutsPage />
}

function PlayInviteRoute() {
  const [search] = useSearchParams()
  if (!search.get('id')) return <Navigate to="/" replace />
  return <PlayPage />
}

function LegacyPlayRedirect() {
  const { sessionId } = useParams()
  const id = sessionId ? normalizeSessionId(sessionId) : null
  if (!id) return <PlayPage />
  return <Navigate to={playInvitePath(id)} replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <TelegramUi>
        <div className="app">
          <SiteHeader />
          <div className="app__main">
            <Routes>
              <Route path="/" element={<PuzzlesPage />} />
              <Route path="/network" element={<NetworkStatusPage />} />
              <Route path="/cuts" element={<CutsRoute />} />
              <Route path="/puzzles" element={<Navigate to="/" replace />} />
              <Route path="/play" element={<PlayInviteRoute />} />
              <Route path="/play/:sessionId" element={<LegacyPlayRedirect />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>
          <EmbeddedSafariWarning />
          <OtelDebugDock />
        </div>
      </TelegramUi>
    </BrowserRouter>
  )
}
