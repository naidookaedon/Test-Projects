import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Category } from '@expense/shared';
import {
  useCategories,
  useCreateTransaction,
  useDeleteTransaction,
  useTransactions,
  useUpdateTransaction,
} from '../lib/queries';
import { useMonth } from '../lib/month';
import { dateLabel, monthLabel, parseZarAmount } from '../lib/format';
import {
  Button,
  Card,
  CategorySelect,
  EmptyState,
  ErrorState,
  Field,
  InlineError,
  Input,
  LoadingBlock,
  Money,
  MonthPicker,
  PageHeader,
  Select,
} from '../components/ui';

const PAGE_SIZE = 25;

function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function AddTransactionForm({ categories, onDone }: { categories: Category[]; onDone: () => void }) {
  const create = useCreateTransaction();
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [direction, setDirection] = useState<'out' | 'in'>('out');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string>();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseZarAmount(amount);
    if (cents === null || cents === 0) {
      setAmountError('Enter an amount like 149.99');
      return;
    }
    setAmountError(undefined);
    const signed = direction === 'out' ? -Math.abs(cents) : Math.abs(cents);
    create.mutate(
      { date, description, amountCents: signed, categoryId, notes: null },
      { onSuccess: onDone },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
      <Field label="Date">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </Field>
      <div className="lg:col-span-2">
        <Field label="Description">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Woolworths" required maxLength={200} />
        </Field>
      </div>
      <Field label="Amount (R)" error={amountError}>
        <div className="flex gap-1">
          <Select value={direction} onChange={(e) => setDirection(e.target.value as 'out' | 'in')} className="w-20" aria-label="Direction">
            <option value="out">Out</option>
            <option value="in">In</option>
          </Select>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required />
        </div>
      </Field>
      <Field label="Category" hint="Leave empty to use your rules">
        <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
      </Field>
      <Button type="submit" busy={create.isPending}>
        Add
      </Button>
      {create.error && (
        <div className="sm:col-span-2 lg:col-span-6">
          <InlineError error={create.error} />
        </div>
      )}
    </form>
  );
}

export function TransactionsPage() {
  const { month, setMonth } = useMonth();
  const categories = useCategories();
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const debouncedSearch = useDebounced(search);

  // Any filter change goes back to the first page.
  useEffect(() => setPage(1), [month, categoryId, debouncedSearch]);

  const txns = useTransactions({ month, categoryId: categoryId || undefined, search: debouncedSearch || undefined, page, pageSize: PAGE_SIZE });
  const update = useUpdateTransaction();
  const remove = useDeleteTransaction();
  const cats = categories.data ?? [];
  const totalPages = txns.data ? Math.max(1, Math.ceil(txns.data.total / PAGE_SIZE)) : 1;
  const filtered = Boolean(categoryId || debouncedSearch);

  return (
    <>
      <PageHeader
        title="Transactions"
        actions={
          <>
            <MonthPicker month={month} onChange={setMonth} />
            <Button variant={adding ? 'secondary' : 'primary'} onClick={() => setAdding((a) => !a)}>
              {adding ? 'Cancel' : 'Add transaction'}
            </Button>
          </>
        }
      />

      {adding && (
        <Card className="mb-4">
          <AddTransactionForm categories={cats} onDone={() => setAdding(false)} />
        </Card>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        <Input
          type="search"
          placeholder="Search descriptions"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
          aria-label="Search descriptions"
        />
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="max-w-xs" aria-label="Filter by category">
          <option value="">All categories</option>
          <option value="uncategorised">Uncategorised only</option>
          {cats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>

      {(update.error || remove.error) && (
        <div className="mb-3">
          <InlineError error={update.error ?? remove.error} />
        </div>
      )}

      {txns.isPending ? (
        <LoadingBlock />
      ) : txns.isError ? (
        <ErrorState error={txns.error} onRetry={() => void txns.refetch()} />
      ) : txns.data.items.length === 0 ? (
        filtered ? (
          <EmptyState title="Nothing matches those filters" body="Try a different search or category." />
        ) : (
          <EmptyState
            title={`No transactions in ${monthLabel(month)}`}
            body="Import a bank statement, scan a receipt, or add one by hand."
            action={
              <Link to="/import" className="text-sm font-medium text-accent-ink hover:underline">
                Go to import
              </Link>
            }
          />
        )
      ) : (
        <div className={`overflow-hidden rounded-xl border border-line bg-surface ${txns.isPlaceholderData ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-page text-left text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 font-medium">Category</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-2 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {txns.data.items.map((t) => (
                  <tr key={t.id} className="border-t border-line">
                    <td className="tabular whitespace-nowrap px-4 py-2 text-ink-2">{dateLabel(t.date)}</td>
                    <td className="px-4 py-2">
                      <span className="block max-w-xs truncate" title={t.description}>
                        {t.description}
                      </span>
                      {t.source !== 'manual' && <span className="text-xs text-muted">{t.source === 'csv' ? 'Bank import' : 'Receipt'}</span>}
                    </td>
                    <td className="px-4 py-2">
                      <CategorySelect
                        categories={cats}
                        value={t.categoryId}
                        onChange={(id) => update.mutate({ id: t.id, categoryId: id })}
                        aria-label={`Category for ${t.description}`}
                        className="py-1.5"
                      />
                    </td>
                    <td className="px-4 py-2 text-right font-medium">
                      <Money cents={t.amountCents} signed />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <Button
                        variant="danger"
                        className="px-2 py-1 text-xs"
                        aria-label={`Delete ${t.description}`}
                        disabled={remove.isPending && remove.variables === t.id}
                        onClick={() => remove.mutate(t.id)}
                      >
                        Delete
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex items-center justify-between border-t border-line px-4 py-2.5 text-sm text-ink-2">
            <span>
              {txns.data.total} transaction{txns.data.total === 1 ? '' : 's'}
            </span>
            {totalPages > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                Page {page} of {totalPages}
                <Button variant="ghost" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </span>
            )}
          </footer>
        </div>
      )}
    </>
  );
}
