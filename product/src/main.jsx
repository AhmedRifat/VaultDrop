import React from 'react';
import { createRoot } from 'react-dom/client';
import { App, ShareViewer } from './app.jsx';
import { STATES } from './states';
export { App, ShareViewer, STATES };

if (typeof document !== 'undefined') {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(<App/>);
}
