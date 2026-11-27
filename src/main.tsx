import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import EventPhotoUploader from './EventPhotoUploader';
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    
    <EventPhotoUploader eventTitle="Mis XV años" />
  </StrictMode>,
)
