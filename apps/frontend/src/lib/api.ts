import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import type { AiInvestigation, BillingSummary, Entitlement, Invitation, PublicPricing } from '../types';

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;

// Same-origin by default: Nginx serves the SPA and proxies every API path.
export const api = axios.create({
  baseURL: env.VITE_API_BASE_URL || '',
  timeout: 15000
});

export const TOKEN_KEY = 'if_access_token';
export const REFRESH_KEY = 'if_refresh_token';

/*
 * Token storage trade-off: tokens live in localStorage so the SPA can attach
 * them to API and Socket.IO calls. The strict CSP (script-src 'self') is the
 * primary XSS control; access tokens are short-lived (15m) and refresh tokens
 * are revocable server-side (logout bumps the user's token version).
 */
const storage = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string | null) => {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* storage unavailable (private mode): session stays in memory */
    }
  }
};

export const setTokens = (tokens: { accessToken: string; refreshToken?: string } | null) => {
  if (!tokens) {
    delete api.defaults.headers.common.Authorization;
    storage.set(TOKEN_KEY, null);
    storage.set(REFRESH_KEY, null);
    return;
  }
  storage.set(TOKEN_KEY, tokens.accessToken);
  if (tokens.refreshToken) storage.set(REFRESH_KEY, tokens.refreshToken);
  api.defaults.headers.common.Authorization = `Bearer ${tokens.accessToken}`;
};

export const getStoredToken = () => storage.get(TOKEN_KEY);
export const getStoredRefreshToken = () => storage.get(REFRESH_KEY);

// Rehydrate on load
const existing = getStoredToken();
if (existing) {
  api.defaults.headers.common.Authorization = `Bearer ${existing}`;
}

let onUnauthorized: (() => void) | null = null;
export const registerUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

let tokenListener: ((accessToken: string) => void) | null = null;
export const onAccessTokenRefreshed = (fn: (accessToken: string) => void) => {
  tokenListener = fn;
};

// Single-flight refresh: concurrent 401s share one refresh request.
let refreshing: Promise<string | null> | null = null;
export const refreshAccessToken = (): Promise<string | null> => {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return Promise.resolve(null);
  refreshing ??= axios
    .post(`${api.defaults.baseURL ?? ''}/auth/refresh`, { refreshToken }, { timeout: 10000 })
    .then((res) => {
      const tokens = res.data?.tokens as { accessToken: string; refreshToken: string } | undefined;
      if (!tokens?.accessToken) return null;
      setTokens(tokens);
      tokenListener?.(tokens.accessToken);
      return tokens.accessToken;
    })
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const config = error.config as RetriableConfig | undefined;
    const isAuthCall = ['/auth/login', '/auth/refresh', '/auth/register', '/auth/password/', '/auth/invitations/accept', '/auth/invitations/lookup'].some((p) => config?.url?.startsWith(p));
    if (error.response?.status === 401 && config && !config._retried && !isAuthCall) {
      config._retried = true;
      const token = await refreshAccessToken();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
        return api(config);
      }
      onUnauthorized?.();
    }
    return Promise.reject(error);
  }
);

export const errorMessage = (e: unknown, fallback = 'Something went wrong'): string => {
  const err = e as AxiosError<{ message?: string | string[] }>;
  if (err?.response?.status === 429) return 'Too many requests. Please wait a moment and try again.';
  const msg = err?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  if (typeof msg === 'string') return msg;
  if (err?.code === 'ECONNABORTED') return 'The request timed out. Check your connection and retry.';
  if (err?.message === 'Network Error') return 'Cannot reach the server. Check your connection and retry.';
  if (err?.message) return err.message;
  return fallback;
};

export const investigationsApi = {
  getForIncident: async (incidentId: string) => (await api.get<AiInvestigation | null>(`/ai/investigations/incidents/${encodeURIComponent(incidentId)}`)).data,
  startForIncident: async (incidentId: string) => (await api.post<{ id: string; status: AiInvestigation['status'] }>(`/ai/investigations/incidents/${encodeURIComponent(incidentId)}/investigate`)).data
};

export const filesApi = {
  list: async (incidentId?: string) =>
    (await api.get('/files', { params: incidentId ? { incidentId } : {} })).data as import('../types').FileRecord[],
  upload: async (file: File, incidentId?: string, onProgress?: (pct: number) => void) => {
    const form = new FormData();
    form.append('file', file);
    if (incidentId) form.append('incidentId', incidentId);
    const res = await api.post('/files/upload', form, {
      timeout: 120000,
      onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100))
    });
    return res.data as import('../types').FileRecord;
  },
  /** Downloads through the authenticated API (storage is never public). */
  download: async (file: { id: string; fileName: string }) => {
    const res = await api.get(`/files/${encodeURIComponent(file.id)}/content`, { responseType: 'blob', timeout: 120000 });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  },
  remove: async (fileId: string) => api.delete(`/files/${encodeURIComponent(fileId)}`),
  indexKnowledge: async (fileId: string, documentType: string, service?: string) =>
    (await api.post(`/ai/knowledge/files/${encodeURIComponent(fileId)}/index`, { documentType, ...(service ? { service } : {}) })).data as {
      status: string;
      chunks?: number;
      retrieval?: string;
      message?: string;
    }
};


export const billingApi = {
  pricing: async () => (await api.get<PublicPricing>('/billing/pricing')).data,
  entitlement: async () => (await api.get<Entitlement>('/billing/entitlement')).data,
  summary: async () => (await api.get<BillingSummary>('/billing/subscription')).data,
  checkout: async (provider: 'RAZORPAY' | 'STRIPE') => (await api.post<{ url: string }>('/billing/checkout', { provider })).data,
  cancel: async () => (await api.post<{ cancelAtPeriodEnd: boolean; accessUntil: string | null }>('/billing/cancel')).data,
  manage: async () => (await api.post<{ url: string | null }>('/billing/manage')).data
};

export const accountApi = {
  invite: async (email: string, role: string) =>
    (await api.post<{ id: string; inviteUrl: string; emailSent: boolean; expiresAt: string }>('/auth/invitations', { email, role })).data,
  invitations: async () => (await api.get<Invitation[]>('/auth/invitations')).data,
  revokeInvitation: async (id: string) => api.delete(`/auth/invitations/${encodeURIComponent(id)}`),
  lookupInvitation: async (token: string) =>
    (await api.get<{ email: string; role: string; organizationName: string }>('/auth/invitations/lookup', { params: { token } })).data,
  acceptInvitation: async (token: string, fullName: string, password: string) => (await api.post('/auth/invitations/accept', { token, fullName, password })).data,
  forgotPassword: async (email: string) => api.post('/auth/password/forgot', { email }),
  resetPassword: async (token: string, password: string) => api.post('/auth/password/reset', { token, password })
};

/** Formats minor units (paise/cents) for display. */
export const formatMoney = (amountMinor: number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: amountMinor % 100 === 0 ? 0 : 2 }).format(amountMinor / 100);
