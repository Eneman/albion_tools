import { lazy, Suspense, useEffect, useState } from 'react'
import RefiningTool from './tools/RefiningTool.jsx'
import BrandMark from './components/BrandMark.jsx'
import { I18nProvider, useI18n } from './i18n.jsx'

// The flip tool ships its own 650 KB item catalog — load it only when
// someone actually opens that page.
const FlipTool = lazy(() => import('./tools/FlipTool.jsx'))

const ROUTES = {
  '#refining': 'refining',
  '#flip': 'flip',
}

function routeFromHash() {
  return ROUTES[window.location.hash] ?? 'refining'
}

export default function App() {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  )
}

function AppShell() {
  const { t, lang, setLang } = useI18n()
  const [route, setRoute] = useState(routeFromHash)

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Per-route document title and meta description; the i18n layer owns the
  // language switch and writes <html lang>.
  useEffect(() => {
    const flip = route === 'flip'
    document.title = t(flip ? 'docTitleFlip' : 'docTitle')
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', t(flip ? 'docDescriptionFlip' : 'docDescription'))
  }, [route, t])

  const isActive = (name) => (route === name ? 'is-active' : '')

  return (
    <div className="app">
      <header className="site-header">
        <div className="container header-inner">
          <a className="brand" href="./">
            <BrandMark width={26} height={26} />
            <span className="brand-name">
              Albion <span className="brand-accent">Tools</span>
            </span>
          </a>
          <nav className="site-nav" aria-label={t('navLabel')}>
            <a
              className={`nav-link ${isActive('refining')}`}
              href="#refining"
              aria-current={route === 'refining' ? 'page' : undefined}
            >
              {t('navLink')}
            </a>
            <a
              className={`nav-link ${isActive('flip')}`}
              href="#flip"
              aria-current={route === 'flip' ? 'page' : undefined}
            >
              {t('navLinkFlip')}
            </a>
            <div className="lang-switch" role="group" aria-label={t('langGroup')}>
              <span className="lang-segments">
                <button
                  type="button"
                  className={`lang-seg ${lang === 'en' ? 'is-active' : ''}`}
                  aria-pressed={lang === 'en'}
                  aria-label="English"
                  onClick={() => setLang('en')}
                >
                  EN
                </button>
                <button
                  type="button"
                  className={`lang-seg ${lang === 'fr' ? 'is-active' : ''}`}
                  aria-pressed={lang === 'fr'}
                  aria-label="Français"
                  onClick={() => setLang('fr')}
                >
                  FR
                </button>
              </span>
            </div>
          </nav>
        </div>
      </header>

      <main className="container main" id={route}>
        <div className="page-intro">
          <h1>{t(route === 'flip' ? 'titleFlip' : 'title')}</h1>
          <p className="lede">{t(route === 'flip' ? 'ledeFlip' : 'lede')}</p>
        </div>
        {route === 'flip' ? (
          <Suspense
            fallback={
              <div className="empty-state">
                <p className="empty-text">{t('loading')}</p>
              </div>
            }
          >
            <FlipTool />
          </Suspense>
        ) : (
          <RefiningTool />
        )}
      </main>

      <footer className="site-footer">
        <div className="container">
          <p>{t('footer')}</p>
        </div>
      </footer>
    </div>
  )
}
