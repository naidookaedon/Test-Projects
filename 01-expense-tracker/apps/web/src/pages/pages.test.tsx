import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, delay } from 'msw';
import type { DashboardSummary } from '@expense/shared';
import { apiError, baseHandlers, demoUser, renderWithProviders, server } from '../test/utils';
import { LoginPage } from './LoginPage';
import { DashboardPage } from './DashboardPage';
import { TransactionsPage } from './TransactionsPage';

const emptyDashboard = (month: string): DashboardSummary => ({
  month,
  incomeCents: 0,
  expenseCents: 0,
  netCents: 0,
  byCategory: [],
  trend: [],
  budgets: [],
  alerts: [],
  transactionCount: 0,
});

describe('LoginPage', () => {
  it('starts a demo session in one click', async () => {
    let called = false;
    server.use(
      ...baseHandlers(null),
      http.post('*/api/auth/demo', async () => {
        called = true;
        await delay(50);
        return HttpResponse.json({ user: demoUser }, { status: 201 });
      }),
    );
    renderWithProviders(<LoginPage />, { route: '/login' });
    await userEvent.click(await screen.findByRole('button', { name: 'Try the demo' }));
    expect(await screen.findByRole('button', { name: /Setting up your demo/ })).toBeDisabled();
    await waitFor(() => expect(called).toBe(true));
  });

  it('shows the server message when the demo is rate limited', async () => {
    server.use(
      ...baseHandlers(null),
      http.post('*/api/auth/demo', () => apiError(429, 'Too many demo sessions from this network. Try again later.')),
    );
    renderWithProviders(<LoginPage />, { route: '/login' });
    await userEvent.click(await screen.findByRole('button', { name: 'Try the demo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many demo sessions');
  });

  it('shows field errors from validation', async () => {
    server.use(
      ...baseHandlers(null),
      http.post('*/api/auth/register', () =>
        HttpResponse.json(
          { error: { code: 'validation_error', message: 'x', details: [{ path: 'password', message: 'At least 8 characters' }] } },
          { status: 400 },
        ),
      ),
    );
    renderWithProviders(<LoginPage />, { route: '/login' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Create account' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Sam');
    await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('At least 8 characters')).toBeInTheDocument();
  });

  it('says plainly when the server cannot be reached', async () => {
    server.use(
      ...baseHandlers(null),
      http.post('*/api/auth/login', () => HttpResponse.error()),
    );
    renderWithProviders(<LoginPage />, { route: '/login' });
    await userEvent.type(await screen.findByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'whatever123');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach the server");
  });
});

describe('DashboardPage', () => {
  it('shows a loading state, then an empty state with a way forward', async () => {
    server.use(
      ...baseHandlers(),
      http.get('*/api/dashboard', async ({ request }) => {
        await delay(50);
        return HttpResponse.json(emptyDashboard(new URL(request.url).searchParams.get('month')!));
      }),
    );
    renderWithProviders(<DashboardPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(await screen.findByText('No transactions yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Import transactions' })).toHaveAttribute('href', '/import');
  });

  it('shows an error with a working retry', async () => {
    let calls = 0;
    server.use(
      ...baseHandlers(),
      http.get('*/api/dashboard', ({ request }) => {
        calls++;
        if (calls === 1) return apiError(500, 'The server had a problem. Please try again.');
        return HttpResponse.json({
          ...emptyDashboard(new URL(request.url).searchParams.get('month')!),
          incomeCents: 2_850_000,
          trend: [{ month: '2026-12', incomeCents: 2_850_000, expenseCents: 0 }],
        });
      }),
    );
    renderWithProviders(<DashboardPage />);
    expect(await screen.findByText("Couldn't load this")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Money in')).toBeInTheDocument();
    expect(screen.getAllByText(/R\s?28\s?500,00/).length).toBeGreaterThan(0);
  });

  it('lists budget alerts with a label, not just a colour', async () => {
    server.use(
      ...baseHandlers(),
      http.get('*/api/dashboard', ({ request }) =>
        HttpResponse.json({
          ...emptyDashboard(new URL(request.url).searchParams.get('month')!),
          trend: [{ month: '2026-12', incomeCents: 0, expenseCents: 120_000 }],
          alerts: [
            { budgetId: 'b1', categoryId: 'c1', categoryName: 'Eating out', state: 'over', spentCents: 120_000, limitCents: 100_000, percentUsed: 120 },
          ],
        }),
      ),
    );
    renderWithProviders(<DashboardPage />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Over budget');
    expect(alert).toHaveTextContent('Eating out');
    expect(alert).toHaveTextContent('120%');
  });
});

describe('TransactionsPage', () => {
  it('rolls back an optimistic category change when the server rejects it', async () => {
    const txn = {
      id: '33333333-3333-4333-8333-333333333333',
      date: '2026-12-02',
      description: 'WOOLWORTHS',
      amountCents: -45000,
      categoryId: null,
      notes: null,
      source: 'csv',
    };
    server.use(
      ...baseHandlers(),
      http.get('*/api/transactions', () => HttpResponse.json({ items: [txn], total: 1, page: 1, pageSize: 25 })),
      http.patch('*/api/transactions/:id', async () => {
        await delay(50);
        return apiError(400, 'Unknown category', 'invalid_category');
      }),
    );
    renderWithProviders(<TransactionsPage />);
    const select = await screen.findByLabelText('Category for WOOLWORTHS');
    await userEvent.selectOptions(select, 'Groceries');
    expect(select).toHaveValue('11111111-1111-4111-8111-111111111111');
    expect(await screen.findByText('Unknown category')).toBeInTheDocument();
    await waitFor(() => expect(select).toHaveValue(''));
  });

  it('distinguishes "no data" from "no matches"', async () => {
    server.use(
      ...baseHandlers(),
      http.get('*/api/transactions', () => HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 25 })),
    );
    renderWithProviders(<TransactionsPage />);
    expect(await screen.findByText(/No transactions in/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search descriptions'), 'zzz');
    expect(await screen.findByText('Nothing matches those filters')).toBeInTheDocument();
  });
});
