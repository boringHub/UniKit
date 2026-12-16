import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { ThemeProvider } from '../core/theme/theme';
import { MainWindow } from './main-window';
import { Launcher } from './launcher';
import './styles.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const launcher = new URLSearchParams(location.search).get('window') === 'launcher';

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><ThemeProvider>
    {launcher ? <Launcher /> : <HashRouter><MainWindow /></HashRouter>}
  </ThemeProvider></QueryClientProvider></StrictMode>,
);
