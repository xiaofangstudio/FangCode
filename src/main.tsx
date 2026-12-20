import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/skeuo.css';
import './styles/anim.css';
import './styles/flat.css';
import './styles/air.css';

import { installScopedSelection } from './core/selectionScope';

installScopedSelection();
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);