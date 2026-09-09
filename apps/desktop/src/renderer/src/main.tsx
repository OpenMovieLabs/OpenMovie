import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import { ImageViewerProvider } from './image-viewer.js';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');

createRoot(root).render(
  <StrictMode>
    <ImageViewerProvider>
      <App />
    </ImageViewerProvider>
  </StrictMode>,
);
