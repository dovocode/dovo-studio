import { installWindowErrorRecorder } from '@dovo/studio-shell'
import { StartClient } from '@tanstack/react-start/client'
import { StrictMode } from 'react'
import { hydrateRoot } from 'react-dom/client'

installWindowErrorRecorder()

hydrateRoot(
  document,
  <StrictMode>
    <StartClient />
  </StrictMode>,
)
