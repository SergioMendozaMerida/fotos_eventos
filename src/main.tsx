import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import EventPhotoUploader from './EventPhotoUploader';
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    
    <EventPhotoUploader eventTitle="Boda / Evento - Álbum de Invitados" />
  </StrictMode>,
)
