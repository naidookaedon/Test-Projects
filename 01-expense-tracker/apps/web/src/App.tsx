import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './lib/auth';
import { ErrorState, LoadingBlock, WakeBanner } from './components/ui';
import { AppShell } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { ImportPage } from './pages/ImportPage';
import { BudgetsPage } from './pages/BudgetsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { MonthProvider } from './lib/month';

function RequireAuth() {
  const { user, checking, checkError, retryCheck } = useAuth();
  const location = useLocation();
  if (checking) return <LoadingBlock label="Checking your session…" />;
  if (checkError)
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorState error={checkError} onRetry={retryCheck} />
      </div>
    );
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return (
    <MonthProvider>
      <AppShell>
        <Outlet />
      </AppShell>
    </MonthProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <WakeBanner />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<RequireAuth />}>
            <Route index element={<DashboardPage />} />
            <Route path="transactions" element={<TransactionsPage />} />
            <Route path="import" element={<ImportPage />} />
            <Route path="budgets" element={<BudgetsPage />} />
            <Route path="categories" element={<CategoriesPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
