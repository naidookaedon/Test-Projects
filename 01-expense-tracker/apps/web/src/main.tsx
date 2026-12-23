import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api';
import { keys } from './lib/queries';
import { App } from './App';
import './styles.css';

// If any request finds the session gone (expired, or a demo account that was
// cleaned up), drop cached data and fall back to the login screen.
const onError = (err: unknown) => {
  if (err instanceof ApiError && err.status === 401 && queryClient.getQueryData(keys.me)) {
    queryClient.clear();
    queryClient.setQueryData(keys.me, null);
  }
};

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      // Retry network blips, but not 4xx responses that won't change.
      retry: (count, err) => count < 2 && (!(err instanceof ApiError) || err.status === 0 || err.status >= 500),
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
