import { useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DashboardSummary } from '@expense/shared';
import { formatZar, monthLabel, monthShortLabel } from '../lib/format';
import { useDarkMode } from '../lib/theme';
import { CategoryDot } from './ui';

/** Concrete chart colours per theme (Recharts needs hex, not CSS variables). */
function useChartColours() {
  const dark = useDarkMode();
  return dark
    ? { s1: '#3987e5', s2: '#d95926', grid: '#2c2c2a', axis: '#383835', muted: '#9d9b94', ink: '#ffffff', surface: '#1a1a19', hover: 'rgba(255,255,255,0.06)' }
    : { s1: '#2a78d6', s2: '#eb6834', grid: '#e1e0d9', axis: '#c3c2b7', muted: '#6b6a65', ink: '#0b0b0b', surface: '#fcfcfb', hover: 'rgba(11,11,11,0.04)' };
}

const compactRand = (cents: number) => {
  const rand = cents / 100;
  if (Math.abs(rand) >= 1000) return `R${(rand / 1000).toLocaleString('en-ZA', { maximumFractionDigits: 1 })}k`;
  return `R${Math.round(rand)}`;
};

function TooltipCard({ title, rows }: { title: string; rows: { label: string; value: number; swatch?: string }[] }) {
  return (
    <div className="rounded-lg border border-line bg-raised px-3 py-2 text-sm shadow-lg">
      <p className="mb-1 font-medium">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center justify-between gap-4 text-ink-2">
          <span className="flex items-center gap-1.5">
            {r.swatch && <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: r.swatch }} />}
            {r.label}
          </span>
          <span className="tabular text-ink">{formatZar(r.value)}</span>
        </p>
      ))}
    </div>
  );
}

/** Wraps a chart with a "table" toggle so the data is readable without the graphic. */
function ChartOrTable({ title, chart, table }: { title: string; chart: ReactNode; table: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        <button className="text-xs font-medium text-accent-ink hover:underline" onClick={() => setAsTable((t) => !t)}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </header>
      {asTable ? table : chart}
    </section>
  );
}

export function SpendingByCategory({ data }: { data: DashboardSummary['byCategory'] }) {
  const c = useChartColours();
  const rows = data.slice(0, 8);
  const height = Math.max(160, rows.length * 40);
  return (
    <ChartOrTable
      title="Spending by category"
      chart={
        <div style={{ height }} aria-label="Bar chart of spending by category" role="img">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 64, top: 0, bottom: 0 }} barCategoryGap={8}>
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="name"
                width={132}
                tickLine={false}
                axisLine={false}
                tick={{ fill: c.muted, fontSize: 12 }}
              />
              <Tooltip
                cursor={{ fill: c.hover }}
                content={({ active, payload }) =>
                  active && payload?.[0] ? (
                    <TooltipCard
                      title={String(payload[0].payload.name)}
                      rows={[{ label: 'Spent', value: payload[0].payload.spentCents }]}
                    />
                  ) : null
                }
              />
              <Bar
                dataKey="spentCents"
                isAnimationActive={false}
                fill={c.s1}
                radius={[0, 4, 4, 0]}
                maxBarSize={20}
                label={{
                  position: 'right',
                  fill: c.ink,
                  fontSize: 12,
                  formatter: (v: unknown) => formatZar(Number(v)),
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      }
      table={
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 font-medium">Category</th>
              <th className="py-1 text-right font-medium">Spent</th>
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.categoryId ?? 'none'} className="border-t border-line">
                <td className="py-1.5">
                  <span className="flex items-center gap-2">
                    <CategoryDot colour={r.categoryId ? r.colour : null} />
                    {r.name}
                  </span>
                </td>
                <td className="tabular py-1.5 text-right">{formatZar(r.spentCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}

export function IncomeExpenseTrend({ data }: { data: DashboardSummary['trend'] }) {
  const c = useChartColours();
  return (
    <ChartOrTable
      title="Income and expenses, last 6 months"
      chart={
        <div className="h-64" role="img" aria-label="Bar chart of monthly income and expenses">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} barGap={2} barCategoryGap="24%">
              <CartesianGrid vertical={false} stroke={c.grid} />
              <XAxis
                dataKey="month"
                tickFormatter={monthShortLabel}
                tickLine={false}
                axisLine={{ stroke: c.axis }}
                tick={{ fill: c.muted, fontSize: 12 }}
              />
              <YAxis
                tickFormatter={compactRand}
                tickLine={false}
                axisLine={false}
                width={48}
                tick={{ fill: c.muted, fontSize: 12 }}
              />
              <Tooltip
                cursor={{ fill: c.hover }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <TooltipCard
                      title={monthLabel(String(label))}
                      rows={[
                        { label: 'Income', value: Number(payload[0]?.payload.incomeCents), swatch: c.s1 },
                        { label: 'Expenses', value: Number(payload[0]?.payload.expenseCents), swatch: c.s2 },
                      ]}
                    />
                  ) : null
                }
              />
              <Legend
                verticalAlign="top"
                align="right"
                itemSorter={null}
                iconType="square"
                iconSize={10}
                wrapperStyle={{ fontSize: 12, paddingBottom: 8, color: c.muted }}
                formatter={(value) => <span style={{ color: c.muted }}>{value}</span>}
              />
              <Bar name="Income" dataKey="incomeCents" isAnimationActive={false} fill={c.s1} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar name="Expenses" dataKey="expenseCents" isAnimationActive={false} fill={c.s2} radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      }
      table={
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 font-medium">Month</th>
              <th className="py-1 text-right font-medium">Income</th>
              <th className="py-1 text-right font-medium">Expenses</th>
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.month} className="border-t border-line">
                <td className="py-1.5">{monthLabel(r.month)}</td>
                <td className="tabular py-1.5 text-right">{formatZar(r.incomeCents)}</td>
                <td className="tabular py-1.5 text-right">{formatZar(r.expenseCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
