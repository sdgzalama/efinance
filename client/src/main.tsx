import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './main.css'
import App from './App.tsx'
import { startPwa } from './pwa'
import { applyTextSize, savedTextSize } from './textSize'

startPwa() // installing as an app, and opening without internet
applyTextSize(savedTextSize()) // the text size this person chose on this device

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
