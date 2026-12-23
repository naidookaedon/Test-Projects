import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { Button, Field, InlineError, Input } from '../components/ui';

export function LoginPage() {
  const { user, login, register, demo } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });

  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (user) return <Navigate to={from} replace />;

  const mutation = mode === 'login' ? login : register;
  const fieldErrors = new Map<string, string>();
  if (mutation.error instanceof ApiError && Array.isArray(mutation.error.details)) {
    for (const d of mutation.error.details as { path: string; message: string }[]) fieldErrors.set(d.path, d.message);
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const onSuccess = () => navigate(from, { replace: true });
    if (mode === 'login') login.mutate({ email: form.email, password: form.password }, { onSuccess });
    else register.mutate(form, { onSuccess });
  };

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <img src="/favicon.svg" alt="" className="mx-auto size-12" />
          <h1 className="mt-3 text-2xl font-semibold tracking-tight">Rand Ledger</h1>
          <p className="mt-1 text-sm text-ink-2">
            Import bank statements, scan receipts and stay inside your budgets, in rand.
          </p>
        </div>

        <div className="rounded-xl border border-accent/40 bg-accent-wash p-5 text-center">
          <p className="text-sm font-medium">Just looking around?</p>
          <p className="mt-1 text-sm text-ink-2">Open a private demo with six months of sample spending. No sign-up.</p>
          <Button
            className="mt-4 w-full py-2.5"
            busy={demo.isPending}
            onClick={() => demo.mutate(undefined, { onSuccess: () => navigate('/', { replace: true }) })}
          >
            {demo.isPending ? 'Setting up your demo…' : 'Try the demo'}
          </Button>
          {demo.error && (
            <div className="mt-3 text-left">
              <InlineError error={demo.error} />
            </div>
          )}
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-xl border border-line bg-surface p-5" noValidate>
          <div className="flex rounded-lg bg-page p-1" role="tablist">
            {(['login', 'register'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => {
                  setMode(m);
                  login.reset();
                  register.reset();
                }}
                className={`flex-1 rounded-md py-1.5 text-sm font-medium ${mode === m ? 'bg-raised shadow-sm' : 'text-ink-2'}`}
              >
                {m === 'login' ? 'Log in' : 'Create account'}
              </button>
            ))}
          </div>

          {mode === 'register' && (
            <Field label="Name" error={fieldErrors.get('name')}>
              <Input value={form.name} onChange={set('name')} autoComplete="name" required />
            </Field>
          )}
          <Field label="Email" error={fieldErrors.get('email')}>
            <Input type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
          </Field>
          <Field
            label="Password"
            hint={mode === 'register' ? 'At least 8 characters' : undefined}
            error={fieldErrors.get('password')}
          >
            <Input
              type="password"
              value={form.password}
              onChange={set('password')}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
            />
          </Field>

          {mutation.error && fieldErrors.size === 0 && <InlineError error={mutation.error} />}

          <Button type="submit" className="w-full" busy={mutation.isPending}>
            {mode === 'login' ? 'Log in' : 'Create account'}
          </Button>
        </form>
      </div>
    </div>
  );
}
