import { useState } from 'react';
import { Link } from 'react-router';
import type { BudgetStatus, Category } from '@expense/shared';
import { useBudgets, useCategories, useCopyBudgets, useDashboard, useDeleteBudget, useSaveBudget } from '../lib/queries';
import { useMonth } from '../lib/month';
import { addMonths, formatZar, monthLabel, parseZarAmount } from '../lib/format';
import {
  BudgetMeter,
  BudgetStateLabel,
  Button,
  CategoryDot,
  EmptyState,
  ErrorState,
  InlineError,
  Input,
  LoadingBlock,
  MonthPicker,
  PageHeader,
} from '../components/ui';

function BudgetRow({ category, budget, spentCents, month }: { category: Category; budget?: BudgetStatus; spentCents: number; month: string }) {
  const save = useSaveBudget();
  const remove = useDeleteBudget();
  const [limit, setLimit] = useState(budget ? (budget.limitCents / 100).toFixed(2) : '');
  const [threshold, setThreshold] = useState(String(budget?.alertThreshold ?? 80));
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const cents = parseZarAmount(limit);
    const pct = Number(threshold);
    if (cents === null || cents <= 0) return setError('Enter a limit above R0');
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) return setError('Alert threshold must be 1–100%');
    setError(null);
    save.mutate({ categoryId: category.id, month, limitCents: cents, alertThreshold: pct });
  };

  const dirty = budget ? parseZarAmount(limit) !== budget.limitCents || Number(threshold) !== budget.alertThreshold : limit !== '';

  return (
    <li className="grid gap-3 py-4 md:grid-cols-[1fr_auto] md:items-center">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <CategoryDot colour={category.colour} />
            {category.name}
          </span>
          {budget ? <BudgetStateLabel state={budget.state} /> : <span className="text-xs text-muted">No budget</span>}
        </div>
        {budget ? (
          <>
            <BudgetMeter budget={budget} />
            <p className="tabular text-xs text-ink-2">
              {formatZar(budget.spentCents)} of {formatZar(budget.limitCents)} · {formatZar(Math.max(0, budget.limitCents - budget.spentCents))} left
            </p>
          </>
        ) : (
          <p className="tabular text-xs text-ink-2">{formatZar(spentCents)} spent this month</p>
        )}
        {(error || save.error || remove.error) && <InlineError error={error ? new Error(error) : (save.error ?? remove.error)} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 whitespace-nowrap text-sm text-ink-2">
          R
          <Input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Limit" className="w-28" aria-label={`Monthly limit for ${category.name}`} />
        </label>
        <label className="flex items-center gap-1 whitespace-nowrap text-sm text-ink-2" title="Warn me when spending reaches this share of the limit">
          Alert at
          <Input inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="w-16" aria-label={`Alert threshold for ${category.name}`} />%
        </label>
        <Button variant={budget ? 'secondary' : 'primary'} onClick={submit} busy={save.isPending} disabled={!dirty}>
          {budget ? 'Update' : 'Set'}
        </Button>
        {budget && (
          <Button variant="danger" onClick={() => remove.mutate(budget.id)} busy={remove.isPending}>
            Remove
          </Button>
        )}
      </div>
    </li>
  );
}

export function BudgetsPage() {
  const { month, setMonth } = useMonth();
  const categories = useCategories();
  const budgets = useBudgets(month);
  const dashboard = useDashboard(month);
  const copy = useCopyBudgets();
  const previous = addMonths(month, -1);

  const header = (
    <PageHeader
      title="Budgets"
      description={`Monthly limits for ${monthLabel(month)}. You'll see an alert once spending passes the threshold.`}
      actions={
        <>
          <MonthPicker month={month} onChange={setMonth} />
          <Button variant="secondary" busy={copy.isPending} onClick={() => copy.mutate({ from: previous, to: month })}>
            Copy from {monthLabel(previous)}
          </Button>
        </>
      }
    />
  );

  if (categories.isPending || budgets.isPending) return <>{header}<LoadingBlock /></>;
  if (categories.isError) return <>{header}<ErrorState error={categories.error} onRetry={() => void categories.refetch()} /></>;
  if (budgets.isError) return <>{header}<ErrorState error={budgets.error} onRetry={() => void budgets.refetch()} /></>;

  const expenseCategories = categories.data.filter((c) => c.kind === 'expense');
  const byCategory = new Map(budgets.data.map((b) => [b.categoryId, b]));
  const spent = new Map(dashboard.data?.byCategory.map((c) => [c.categoryId, c.spentCents]));

  return (
    <>
      {header}
      {copy.isSuccess && (
        <p role="status" className="mb-4 text-sm text-ink-2">
          {copy.data.copied === 0 ? `No new budgets to copy from ${monthLabel(previous)}.` : `Copied ${copy.data.copied} budget(s).`}
        </p>
      )}
      <InlineError error={copy.error} />
      {expenseCategories.length === 0 ? (
        <EmptyState
          title="Create a category first"
          body="Budgets are set per spending category."
          action={
            <Link to="/categories" className="text-sm font-medium text-accent-ink hover:underline">
              Add categories
            </Link>
          }
        />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface px-4 sm:px-5">
          {expenseCategories.map((c) => (
            // Keyed by month too, so the inputs reset when the month changes.
            <BudgetRow key={`${c.id}-${month}-${byCategory.get(c.id)?.limitCents ?? 'none'}`} category={c} budget={byCategory.get(c.id)} spentCents={spent.get(c.id) ?? 0} month={month} />
          ))}
        </ul>
      )}
    </>
  );
}
