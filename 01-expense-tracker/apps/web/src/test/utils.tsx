import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import type { Category, User } from '@expense/shared';
import { AuthProvider } from '../lib/auth';
import { MonthProvider } from '../lib/month';

export const server = setupServer();

export const demoUser: User = { id: 'u1', email: 'demo@example.com', name: 'Demo User', isDemo: true };

export const categories: Category[] = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Groceries', colour: '#2a78d6', kind: 'expense' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Salary', colour: '#008300', kind: 'income' },
];

/** Handlers most screens need: a logged-in user and their categories. */
export const baseHandlers = (user: User | null = demoUser) => [
  http.get('*/api/auth/me', () => HttpResponse.json({ user })),
  http.get('*/api/categories', () => HttpResponse.json({ items: categories })),
  http.get('*/api/rules', () => HttpResponse.json({ items: [] })),
  http.get('*/api/budgets/alerts', () => HttpResponse.json({ items: [] })),
  http.get('*/api/imports', () => HttpResponse.json({ items: [] })),
];

export const apiError = (status: number, message: string, code = 'error') =>
  HttpResponse.json({ error: { code, message } }, { status });

export function renderWithProviders(ui: ReactElement, { route = '/' }: { route?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <MonthProvider>
            <Routes>
              <Route path="*" element={ui} />
            </Routes>
          </MonthProvider>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
