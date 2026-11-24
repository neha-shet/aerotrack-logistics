import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { UserPublic } from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';

interface AuthContextValue {
  user: UserPublic | null;
  isLoading: boolean;
  simulateDriveAllowed: boolean;
  login: (email: string, password: string) => Promise<UserPublic>;
  signup: (input: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<UserPublic>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<UserPublic>;
  refreshUser: () => Promise<UserPublic | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [simulateDriveAllowed, setSimulateDriveAllowed] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const refreshUser = useCallback(async (): Promise<UserPublic | null> => {
    try {
      const data = await apiFetch<{
        user: UserPublic;
        features?: { simulateDrive?: boolean };
      }>('/api/v1/auth/me');
      setUser(data.user);
      setSimulateDriveAllowed(Boolean(data.features?.simulateDrive));
      return data.user;
    } catch {
      setUser(null);
      setSimulateDriveAllowed(false);
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshUser().finally(() => setIsLoading(false));
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string): Promise<UserPublic> => {
    const data = await apiFetch<{ user: UserPublic }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipRefresh: true,
    });
    setUser(data.user);
    void refreshUser();
    return data.user;
  }, [refreshUser]);

  const signup = useCallback(
    async (input: { fullName: string; email: string; phone: string; password: string }) => {
      const data = await apiFetch<{ user: UserPublic }>('/api/v1/auth/signup', {
        method: 'POST',
        body: JSON.stringify(input),
        skipRefresh: true,
      });
      setUser(data.user);
      return data.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST', skipRefresh: true });
    } finally {
      setUser(null);
    }
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const data = await apiFetch<{ user: UserPublic }>('/api/v1/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    setUser(data.user);
    return data.user;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      simulateDriveAllowed,
      login,
      signup,
      logout,
      changePassword,
      refreshUser,
    }),
    [user, isLoading, simulateDriveAllowed, login, signup, logout, changePassword, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
