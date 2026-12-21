import React from 'react';
import ReactDOM from 'react-dom/client';
import { installAndroidBridge } from './androidBridge';
import { App } from './App';
import { I18nProvider } from './i18n';
import './styles.css';

installAndroidBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>
);
