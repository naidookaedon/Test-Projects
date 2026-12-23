import { forwardRef, useSyncExternalStore, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import type { BudgetStatus, Category } from '@expense/shared';
import { errorMessage, slowRequests } from '../lib/api';
import { addMonths, formatZar, monthLabel } from '../lib/format';
import { themedColour, UNCATEGORISED_COLOUR } from '../lib/palette';
import { useDarkMode } from '../lib/theme';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

// ---- Buttons and inputs -------------------------------------------------

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:brightness-110 disabled:opacity-50',
  secondary: 'bg-raised text-ink border border-line-strong hover:bg-surface disabled:opacity-50',
  ghost: 'text-ink-2 hover:bg-accent-wash hover:text-ink disabled:opacity-50',
  danger: 'text-critical-ink hover:bg-critical-wash disabled:opacity-50',
};

export function Button({
  variant = 'primary',
  busy,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed',
        variants[variant],
        className,
      )}
    >
      {busy && <Spinner small />}
      {children}
    </button>
  );
}

const fieldClass =
  'rounded-lg border border-line-strong bg-raised px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none';

/** Full width unless the caller sets a width (w-28, not max-w-xs), so two width classes never compete. */
const widthClass = (className?: string) => (/(^|\s)w-/.test(className ?? '') ? null : 'w-full');

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} {...props} className={cx(fieldClass, widthClass(className), className)} />;
});

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={cx(fieldClass, widthClass(className), 'pr-8', className)}>
      {children}
    </select>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-ink-2">{label}</span>
      {children}
      {error ? (
        <span className="block text-xs text-critical-ink" role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="block text-xs text-muted">{hint}</span>
      )}
    </label>
  );
}

// ---- Layout -------------------------------------------------------------

export function Card({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-xl border border-line bg-surface p-4 sm:p-5', className)}>
      {(title || action) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ---- States -------------------------------------------------------------

export function Spinner({ small, label }: { small?: boolean; label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-ink-2">
      <span
        aria-hidden
        className={cx('animate-spin rounded-full border-2 border-current border-t-transparent', small ? 'size-3.5' : 'size-5')}
      />
      {label ? <span>{label}</span> : <span className="sr-only">Loading</span>}
    </span>
  );
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex min-h-40 items-center justify-center">
      <Spinner label={label} />
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {body && <p className="max-w-sm text-sm text-ink-2">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-critical/40 bg-critical-wash px-6 py-8 text-center">
      <p className="font-medium text-critical-ink">Couldn't load this</p>
      <p className="text-sm text-ink-2">{errorMessage(error)}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function InlineError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-lg bg-critical-wash px-3 py-2 text-sm text-critical-ink">
      {errorMessage(error)}
    </p>
  );
}

/** Shown while any request is unusually slow, typically the free-tier API waking up. */
export function WakeBanner() {
  const slow = useSyncExternalStore(slowRequests.subscribe, slowRequests.getSnapshot);
  if (!slow) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-50 flex justify-center p-2">
      <div className="flex items-center gap-2 rounded-full border border-line bg-raised px-4 py-2 text-sm shadow-lg">
        <Spinner small />
        Waking the demo server. Free hosting sleeps when idle, so this can take up to a minute.
      </div>
    </div>
  );
}

// ---- Money and categories ----------------------------------------------

export function Money({ cents, signed, className }: { cents: number; signed?: boolean; className?: string }) {
  const positive = cents > 0;
  return (
    <span className={cx('tabular whitespace-nowrap', signed && positive && 'text-good-ink', className)}>
      {signed && positive ? '+' : ''}
      {formatZar(cents)}
    </span>
  );
}

export function CategoryDot({ colour }: { colour: string | null | undefined }) {
  const dark = useDarkMode();
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 shrink-0 rounded-full"
      style={{ background: colour ? themedColour(colour, dark) : UNCATEGORISED_COLOUR }}
    />
  );
}

export function CategorySelect({
  categories,
  value,
  onChange,
  allowNone = true,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> & {
  categories: Category[];
  value: string | null;
  onChange: (id: string | null) => void;
  allowNone?: boolean;
}) {
  return (
    <Select {...props} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      {allowNone ? (
        <option value="">Uncategorised</option>
      ) : (
        <option value="" disabled>
          Choose a category
        </option>
      )}
      {(['expense', 'income'] as const).map((kind) => {
        const group = categories.filter((c) => c.kind === kind);
        if (group.length === 0) return null;
        return (
          <optgroup key={kind} label={kind === 'expense' ? 'Expenses' : 'Income'}>
            {group.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </Select>
  );
}

// ---- Month picker -------------------------------------------------------

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="inline-flex items-center rounded-lg border border-line-strong bg-raised">
      <button
        type="button"
        className="rounded-l-lg px-2.5 py-2 text-ink-2 hover:bg-accent-wash"
        aria-label="Previous month"
        onClick={() => onChange(addMonths(month, -1))}
      >
        ‹
      </button>
      <span className="min-w-36 px-2 text-center text-sm font-medium" aria-live="polite">
        {monthLabel(month)}
      </span>
      <button
        type="button"
        className="rounded-r-lg px-2.5 py-2 text-ink-2 hover:bg-accent-wash"
        aria-label="Next month"
        onClick={() => onChange(addMonths(month, 1))}
      >
        ›
      </button>
    </div>
  );
}

// ---- Budget meter -------------------------------------------------------

const stateStyle: Record<BudgetStatus['state'], { label: string; icon: string; bar: string; text: string }> = {
  ok: { label: 'On track', icon: '✓', bar: 'bg-good', text: 'text-good-ink' },
  warning: { label: 'Near limit', icon: '!', bar: 'bg-warning', text: 'text-warning-ink' },
  over: { label: 'Over budget', icon: '✕', bar: 'bg-critical', text: 'text-critical-ink' },
};

/** Status colour always comes with an icon and a text label, never colour alone. */
export function BudgetStateLabel({ state }: { state: BudgetStatus['state'] }) {
  const s = stateStyle[state];
  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium', s.text)}>
      <span aria-hidden className="font-bold">
        {s.icon}
      </span>
      {s.label}
    </span>
  );
}

export function BudgetMeter({ budget }: { budget: Pick<BudgetStatus, 'spentCents' | 'limitCents' | 'alertThreshold' | 'state'> }) {
  const pct = budget.limitCents > 0 ? (budget.spentCents / budget.limitCents) * 100 : 0;
  return (
    <div className="relative h-2 overflow-hidden rounded-full bg-line" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Budget used">
      <div className={cx('h-full rounded-full', stateStyle[budget.state].bar)} style={{ width: `${Math.min(pct, 100)}%` }} />
      <div aria-hidden className="absolute inset-y-0 w-0.5 bg-surface" style={{ left: `${budget.alertThreshold}%` }} />
    </div>
  );
}
