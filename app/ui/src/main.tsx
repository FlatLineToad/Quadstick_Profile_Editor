// Start-up of the interface (see Root.tsx).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Root } from '@/Root'
import { installContextMenu } from '@/logic/context-menu'
import './index.css'

// In the release build, without the browser menu outside text fields; in development it is left (inspect).
if (import.meta.env.PROD) installContextMenu(document)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
