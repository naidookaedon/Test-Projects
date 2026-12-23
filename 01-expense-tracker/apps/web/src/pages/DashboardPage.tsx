import { Link } from 'react-router';
import type { Alert } from '@expense/shared';
import { useCategories, useDashboard } from '../lib/queries';
import { useMonth } from '../lib/month';
import { formatZar, monthLabel } from '../lib/format';
import { IncomeExpenseTrend, SpendingByCategory } from '../components/charts';
import {
  BudgetMeter,
  BudgetStateLabel,
  Card,
  CategoryDot,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Money,
  MonthPicker,
  PageHeader,
} from '../components/ui';

function StatTile({ label, cents, signed }: { label: string; cents: number; signed?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-sm text-ink-2">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tracking-tight ${signed && cents < 0 ? 'text-critical-ink' : ''}`}>
        <Money cents={cents} signed={signed} />
      </p>
    </div>
  );
}

function AlertList({ alerts }: { alerts: Alert[] }) {
  return (
    <div className="space-y-2" aria-label="Budget alerts">
      {alerts.map((a) => (
        <div
          key={a.budgetId}
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm ${a.state === 'over' ? 'bg-critical-wash' : 'bg-warning-wash'}`}
        >
          <span className="flex items-center gap-2">
            <BudgetStateLabel state={a.state} />
            <span>
              <strong>{a.categoryName}</strong>: {formatZar(a.spentCents)} of {formatZar(a.limitCents)} ({a.percentUsed}%)
            </span>
          </span>
          <Link to="/budgets" className="font-medium text-accent-ink hover:underline">
            Review budget
          </Link>
        </div>
      ))}
    </div>
  );
}

export function DashboardPage() {
  const { month, setMonth } = useMonth();
  const dashboard = useDashboard(month);
  const categories = useCategories();
  const categoryById = new Map(categories.data?.map((c) => [c.id, c]));

  const header = (
    <PageHeader
      title="Dashboard"
      description={`Where your money went in ${monthLabel(month)}.`}
      actions={<MonthPicker month={month} onChange={setMonth} />}
    />
  );

  if (dashboard.isPending) return <>{header}<LoadingBlock /></>;
  if (dashboard.isError) return <>{header}<ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} /></>;

  const d = dashboard.data;
  const hasHistory = d.trend.some((t) => t.incomeCents > 0 || t.expenseCents > 0);

  if (!hasHistory) {
    return (
      <>
        {header}
        <EmptyState
          title="No transactions yet"
          body="Import a CSV from your bank or scan a receipt to see your spending here."
          action={
            <Link to="/import" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
              Import transactions
            </Link>
          }
        />
      </>
    );
  }

  return (
    <div className={`space-y-6 transition-opacity ${dashboard.isPlaceholderData ? 'opacity-60' : ''}`}>
      {header}

      {d.alerts.length > 0 && <AlertList alerts={d.alerts} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Money in" cents={d.incomeCents} />
        <StatTile label="Money out" cents={d.expenseCents} />
        <StatTile label="Net" cents={d.netCents} signed />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {d.byCategory.length > 0 ? (
          <SpendingByCategory data={d.byCategory} />
        ) : (
          <Card title="Spending by category">
            <EmptyState title={`No spending in ${monthLabel(month)}`} />
          </Card>
        )}
        <IncomeExpenseTrend data={d.trend} />
      </div>

      <Card
        title="Budgets this month"
        action={
          <Link to="/budgets" className="text-sm font-medium text-accent-ink hover:underline">
            Manage
          </Link>
        }
      >
        {d.budgets.length === 0 ? (
          <EmptyState
            title="No budgets for this month"
            body="Set a monthly limit per category and you'll get an alert as you approach it."
            action={
              <Link to="/budgets" className="text-sm font-medium text-accent-ink hover:underline">
                Set a budget
              </Link>
            }
          />
        ) : (
          <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {d.budgets.map((b) => {
              const cat = categoryById.get(b.categoryId);
              return (
                <li key={b.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <CategoryDot colour={cat?.colour} />
                      {cat?.name ?? 'Category'}
                    </span>
                    <BudgetStateLabel state={b.state} />
                  </div>
                  <BudgetMeter budget={b} />
                  <p className="tabular text-xs text-ink-2">
                    {formatZar(b.spentCents)} of {formatZar(b.limitCents)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
