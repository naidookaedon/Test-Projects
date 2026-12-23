import { createContext, useContext, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoginInput, RegisterInput, User } from '@expense/shared';
import { api } from './api';
import { keys } from './queries';

interface AuthState {
  user: User | null;
  /** True until the first /me check finishes. */
  checking: boolean;
  /** Set when the session check failed for a reason other than "not logged in". */
  checkError: Error | null;
  retryCheck: () => void;
  login: ReturnType<typeof useAuthMutation<LoginInput>>;
  register: ReturnType<typeof useAuthMutation<RegisterInput>>;
  demo: ReturnType<typeof useAuthMutation<void>>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

function useAuthMutation<T>(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: T) => api<{ user: User }>(path, { method: 'POST', body: (body ?? {}) as Record<string, unknown> }),
    onSuccess: ({ user }) => {
      // A new identity must never see the previous user's cached data.
      qc.clear();
      qc.setQueryData(keys.me, user);
    },
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: keys.me,
    queryFn: async () => (await api<{ user: User | null }>('/auth/me')).user,
    staleTime: Infinity,
    retry: 1,
  });

  const login = useAuthMutation<LoginInput>('/auth/login');
  const register = useAuthMutation<RegisterInput>('/auth/register');
  const demo = useAuthMutation<void>('/auth/demo');

  const logout = async () => {
    try {
      await api<void>('/auth/logout', { method: 'POST' });
    } finally {
      qc.clear();
      qc.setQueryData(keys.me, null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user: me.data ?? null,
        checking: me.isPending,
        checkError: me.isError ? me.error : null,
        retryCheck: () => void me.refetch(),
        login,
        register,
        demo,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
