import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { queryClient } from './queryClient'
import { isDevMode, isDevModeFlagSet } from './config'
import { DEV_USER_ID } from './utils/pageSession'
import { preparePageOwner } from './utils/preparePageOwner'
// Registers the back/forward-cache listeners at load, so they never depend on which components load first.
import './utils/pageLifecycle'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/jetbrains-mono/600.css'
import '@fontsource/jetbrains-mono/700.css'
import './index.css'
import App from './App.tsx'

// Dev mode has no Clerk user for AuthProvider to record. Unowned entries go to
// dev-user only when VITE_DEV_MODE is set: a build in dev mode because its
// Clerk key is missing must not claim a real account's drafts and keys.
if (isDevMode) preparePageOwner(DEV_USER_ID, isDevModeFlagSet)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  </StrictMode>,
)
