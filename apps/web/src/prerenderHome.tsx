import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { SiteHeader } from './ui/components/SiteHeader.tsx'
import { I18nProvider } from './ui/i18n/I18nProvider.tsx'
import { PuzzlesPage } from './ui/pages/PuzzlesPage.tsx'

/** English first paint of `/` for crawlers. React mounts over this markup. */
export function renderHomeHtml(): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={['/']}>
        <div className="app">
          <SiteHeader />
          <div className="app__main">
            <PuzzlesPage />
          </div>
        </div>
      </MemoryRouter>
    </I18nProvider>,
  )
}
