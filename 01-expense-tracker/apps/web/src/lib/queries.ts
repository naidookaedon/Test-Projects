import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  Alert,
  BudgetInput,
  BudgetStatus,
  Category,
  CategoryInput,
  CsvPreview,
  DashboardSummary,
  ImportCommit,
  ImportResult,
  Paginated,
  Rule,
  RuleInput,
  Transaction,
  TransactionInput,
  TransactionQuery,
  TransactionUpdate,
  ColumnMapping,
  User,
} from '@expense/shared';
import { api } from './api';

/**
 * Server state lives in TanStack Query. Keys are grouped so a mutation can
 * invalidate everything it affects, e.g. any change to transactions also
 * refreshes the dashboard and budgets.
 */
export const keys = {
  me: ['me'] as const,
  categories: ['categories'] as const,
  rules: ['rules'] as const,
  transactions: (q?: Partial<TransactionQuery>) => (q ? (['transactions', q] as const) : (['transactions'] as const)),
  dashboard: (month?: string) => (month ? (['dashboard', month] as const) : (['dashboard'] as const)),
  budgets: (month?: string) => (month ? (['budgets', month] as const) : (['budgets'] as const)),
  alerts: (month?: string) => (month ? (['alerts', month] as const) : (['alerts'] as const)),
  imports: ['imports'] as const,
};

/**
 * Switch identity: drop every cached query except the session, then set it.
 * The session query must survive, because clear() would detach the auth
 * context's subscription and leave it showing the previous user.
 */
export function setSessionUser(qc: QueryClient, user: User | null): void {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
  qc.setQueryData(keys.me, user);
}

function useInvalidateMoney() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [keys.transactions(), keys.dashboard(), keys.budgets(), keys.alerts(), keys.imports].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );
}

// ---- Categories and rules ----------------------------------------------

export const useCategories = () =>
  useQuery({
    queryKey: keys.categories,
    queryFn: () => api<{ items: Category[] }>('/categories').then((r) => r.items),
    staleTime: 60_000,
  });

export function useSaveCategory() {
  const qc = useQueryClient();
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: ({ id, ...input }: CategoryInput & { id?: string }) =>
      api<Category>(id ? `/categories/${id}` : '/categories', { method: id ? 'PUT' : 'POST', body: input }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: keys.categories }), invalidateMoney()]),
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/categories/${id}`, { method: 'DELETE' }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.categories }),
        qc.invalidateQueries({ queryKey: keys.rules }),
        invalidateMoney(),
      ]),
  });
}

export const useRules = () =>
  useQuery({
    queryKey: keys.rules,
    queryFn: () => api<{ items: Rule[] }>('/rules').then((r) => r.items),
  });

export function useSaveRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: RuleInput & { id?: string }) =>
      api<Rule>(id ? `/rules/${id}` : '/rules', { method: id ? 'PUT' : 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.rules }),
  });
}

export function useDeleteRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.rules }),
  });
}

export function useApplyRules() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: () => api<{ updated: number; remaining: number }>('/rules/apply', { method: 'POST' }),
    onSuccess: invalidateMoney,
  });
}

// ---- Transactions -------------------------------------------------------

export function useTransactions(query: Partial<TransactionQuery>) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params.set(k, String(v));
  return useQuery({
    queryKey: keys.transactions(query),
    queryFn: ({ signal }) => api<Paginated<Transaction>>(`/transactions?${params}`, { signal }),
    // Keep the old page on screen while the next one loads, instead of flashing a spinner.
    placeholderData: keepPreviousData,
  });
}

export function useCreateTransaction() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (input: TransactionInput) => api<Transaction>('/transactions', { body: input }),
    onSuccess: invalidateMoney,
  });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: ({ id, ...patch }: TransactionUpdate & { id: string }) =>
      api<Transaction>(`/transactions/${id}`, { method: 'PATCH', body: patch }),
    // Update the visible row immediately; roll back if the server rejects it.
    onMutate: async ({ id, ...patch }) => {
      await qc.cancelQueries({ queryKey: keys.transactions() });
      const snapshots = qc.getQueriesData<Paginated<Transaction>>({ queryKey: keys.transactions() });
      for (const [key, data] of snapshots) {
        if (!data) continue;
        qc.setQueryData<Paginated<Transaction>>(key, {
          ...data,
          items: data.items.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        });
      }
      return { snapshots };
    },
    onError: (_err, _vars, context) => {
      for (const [key, data] of context?.snapshots ?? []) qc.setQueryData(key, data);
    },
    onSettled: invalidateMoney,
  });
}

export function useDeleteTransaction() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/transactions/${id}`, { method: 'DELETE' }),
    onSuccess: invalidateMoney,
  });
}

// ---- Imports ------------------------------------------------------------

export function useCsvPreview() {
  return useMutation({
    mutationFn: ({ file, mapping }: { file: File; mapping?: ColumnMapping }) => {
      const form = new FormData();
      form.append('file', file);
      if (mapping) form.append('mapping', JSON.stringify(mapping));
      return api<CsvPreview>('/imports/csv/preview', { body: form });
    },
  });
}

export function useCommitImport() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (input: ImportCommit) => api<ImportResult & { batchId: string | null }>('/imports/commit', { body: input }),
    onSuccess: invalidateMoney,
  });
}

export interface ImportBatch {
  id: string;
  source: 'csv' | 'receipt';
  fileName: string | null;
  rowCount: number;
  createdAt: string;
}

export const useImports = () =>
  useQuery({
    queryKey: keys.imports,
    queryFn: () => api<{ items: ImportBatch[] }>('/imports').then((r) => r.items),
  });

export function useUndoImport() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/imports/${id}`, { method: 'DELETE' }),
    onSuccess: invalidateMoney,
  });
}

export interface PossibleDuplicate {
  id: string;
  date: string;
  description: string;
  amountCents: number;
}

export const checkReceiptDuplicates = (date: string, amountCents: number) =>
  api<{ possibleDuplicates: PossibleDuplicate[] }>('/imports/receipt/check', { body: { date, amountCents } }).then(
    (r) => r.possibleDuplicates,
  );

// ---- Budgets and dashboard ---------------------------------------------

export const useDashboard = (month: string) =>
  useQuery({
    queryKey: keys.dashboard(month),
    queryFn: ({ signal }) => api<DashboardSummary>(`/dashboard?month=${month}`, { signal }),
    placeholderData: keepPreviousData,
  });

export const useBudgets = (month: string) =>
  useQuery({
    queryKey: keys.budgets(month),
    queryFn: () => api<{ items: BudgetStatus[] }>(`/budgets?month=${month}`).then((r) => r.items),
  });

export const useAlerts = (month: string) =>
  useQuery({
    queryKey: keys.alerts(month),
    queryFn: () => api<{ items: Alert[] }>(`/budgets/alerts?month=${month}`).then((r) => r.items),
    staleTime: 30_000,
  });

export function useSaveBudget() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (input: BudgetInput) => api<{ id: string }>('/budgets', { method: 'PUT', body: input }),
    onSuccess: invalidateMoney,
  });
}

export function useDeleteBudget() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/budgets/${id}`, { method: 'DELETE' }),
    onSuccess: invalidateMoney,
  });
}

export function useCopyBudgets() {
  const invalidateMoney = useInvalidateMoney();
  return useMutation({
    mutationFn: (body: { from: string; to: string }) => api<{ copied: number }>('/budgets/copy', { body }),
    onSuccess: invalidateMoney,
  });
}
