import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { useAlerts } from '../lib/queries';
import { currentMonth } from '../lib/format';

const links = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/transactions', label: 'Transactions' },
  { to: '/import', label: 'Import' },
  { to: '/budgets', label: 'Budgets' },
  { to: '/categories', label: 'Categories & rules' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const alerts = useAlerts(currentMonth());
  const [menuOpen, setMenuOpen] = useState(false);
  const alertCount = alerts.data?.length ?? 0;

  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-1 md:flex-row md:items-center">
      {links.map((l) => (
        <NavLink
          key={l.to}
          to={l.to}
          end={l.end}
          onClick={() => setMenuOpen(false)}
          className={({ isActive }) =>
            `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-accent-wash text-accent-ink' : 'text-ink-2 hover:text-ink'}`
          }
        >
          {l.label}
          {l.to === '/budgets' && alertCount > 0 && (
            <span className="ml-1.5 rounded-full bg-critical px-1.5 py-0.5 text-xs text-white" aria-label={`${alertCount} budget alerts`}>
              {alertCount}
            </span>
          )}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="min-h-dvh">
      {user?.isDemo && (
        <div className="bg-accent px-4 py-1.5 text-center text-xs text-white">
          You're in a private demo with sample data. Changes are yours alone and are deleted after 24 hours.
        </div>
      )}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <NavLink to="/" className="flex items-center gap-2 font-semibold">
            <img src="/favicon.svg" alt="" className="size-7" />
            Rand Ledger
          </NavLink>
          <div className="hidden md:block">{nav}</div>
          <div className="flex items-center gap-2">
            <span className="hidden text-sm text-ink-2 lg:inline">{user?.name}</span>
            <button
              className="rounded-lg px-3 py-2 text-sm text-ink-2 hover:bg-accent-wash"
              onClick={() => void logout().then(() => navigate('/login'))}
            >
              Log out
            </button>
            <button
              className="rounded-lg px-3 py-2 text-sm md:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              onClick={() => setMenuOpen((o) => !o)}
            >
              Menu
            </button>
          </div>
        </div>
        {menuOpen && (
          <div id="mobile-nav" className="border-t border-line px-4 py-2 md:hidden">
            {nav}
          </div>
        )}
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}
