import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, getStoredToken, refreshAccessToken, registerUnauthorizedHandler, setTokens } from './api';
import { disconnectIncidentRealtimeClients } from './realtime-client';
import type { AuthUser } from '../types';

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    organizationName: string;
    organizationSlug: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  adoptSession: (data: { user: AuthUser; tokens: { accessToken: string; refreshToken: string } }) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type AuthResponse = { user: AuthUser; tokens: { accessToken: string; refreshToken: string } };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    disconnectIncidentRealtimeClients();
    setTokens(null);
    setUser(null);
  }, []);

  const logout = useCallback(async () => {
    // Revoke refresh tokens server-side; clear locally even if that fails.
    await api.post('/auth/logout').catch(() => undefined);
    clearSession();
  }, [clearSession]);

  useEffect(() => {
    registerUnauthorizedHandler(clearSession);
    const restore = async () => {
      if (!getStoredToken() && !(await refreshAccessToken())) return;
      const res = await api.get('/auth/me');
      const me = res.data as { id: string; email: string; fullName: string; role: AuthUser['role']; platform?: boolean; organization: { id: string; name: string; slug: string } };
      setUser({ id: me.id, email: me.email, fullName: me.fullName, role: me.role, platform: me.platform, organizationId: me.organization.id, organization: me.organization });
    };
    restore()
      .catch(() => setTokens(null))
      .finally(() => setLoading(false));
  }, [clearSession]);

  const establish = (data: AuthResponse) => {
    disconnectIncidentRealtimeClients();
    setTokens(data.tokens);
    setUser(data.user);
  };

  const login = async (email: string, password: string) => {
    try {
      establish((await api.post<AuthResponse>('/auth/login', { email, password })).data);
    } catch (e) {
      throw new Error(errorMessage(e, 'Login failed'));
    }
  };

  const register: AuthContextValue['register'] = async (payload) => {
    try {
      establish((await api.post<AuthResponse>('/auth/register', payload)).data);
    } catch (e) {
      throw new Error(errorMessage(e, 'Registration failed'));
    }
  };

  /** Signs in with tokens obtained elsewhere (invitation acceptance). */
  const adoptSession = (data: AuthResponse) => establish(data);

  const value = useMemo(() => ({ user, loading, login, register, logout, adoptSession }), [user, loading, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export const isOpsRole = (role?: string | null) => role === 'OWNER' || role === 'ADMIN';
export const canRespond = (role?: string | null) => isOpsRole(role) || role === 'RESPONDER';
