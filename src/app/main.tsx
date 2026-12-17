import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { LauncherTheme, ThemeProvider } from '../core/theme/theme';
import { LauncherProvider } from '../core/launcher';
import { MainWindow } from './main-window';
import { Launcher } from './launcher';
import { DesktopCard } from './desktop-card';
import { ToolWindow } from './tool-window';
import './styles.css';
import './launcher.css';
import './tool-window.css';
import './appearance.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const surface = new URLSearchParams(location.search).get('window');

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}>
    {surface === 'tool' ? <ToolWindow /> : <LauncherProvider>
      {surface === 'launcher' || surface === 'card'
        ? <LauncherTheme card={surface === 'card'}>{surface === 'card' ? <DesktopCard /> : <Launcher />}</LauncherTheme>
        : <ThemeProvider><HashRouter><MainWindow /></HashRouter></ThemeProvider>}
    </LauncherProvider>}
  </QueryClientProvider></StrictMode>,
);
