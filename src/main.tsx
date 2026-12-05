import React from 'react'
import ReactDOM from 'react-dom/client'
import { initAnalytics } from './lib/posthog'
import { App } from './App'
import { initDesktopShell } from './lib/desktop'
import { TooltipProvider } from './components/ui/tooltip'
import { ErrorBoundary } from './components/ui/error-boundary'
import { UpdateCard } from './components/UpdateCard'
import { initTheme } from './lib/theme'
import { initLocale } from './lib/i18n'
import { isPersonalLocal } from './lib/personalLocal'
import { installTranslateGuard } from './lib/translateGuard'
import './styles.css'
import './personal-workspace.css'

installTranslateGuard()
initTheme()

/* the language is settled first, so the first paint already speaks it */
void initLocale().then(() => {
  const personal = isPersonalLocal()
  if (!personal) {
    initAnalytics()
    const fonts = document.createElement('link')
    fonts.rel = 'stylesheet'
    fonts.href =
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Hanken+Grotesk:wght@300&family=Geist+Mono:wght@400;500&display=swap'
    document.head.append(fonts)
  }
  initDesktopShell()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <TooltipProvider>
        {/* the last resort: a failure no inner boundary caught */}
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
        {!personal && <UpdateCard />}
      </TooltipProvider>
    </React.StrictMode>,
  )
})
