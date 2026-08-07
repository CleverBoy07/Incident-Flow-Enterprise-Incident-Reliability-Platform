import axios from 'axios';

const baseURL =
  (import.meta as ImportMeta & { env: { VITE_API_BASE_URL?: string } }).env.VITE_API_BASE_URL ||
  'http://localhost';

export const api = axios.create({
  baseURL,
  timeout: 15000
});

export const setToken = (token: string | null) => {
  if (!token) {
    delete api.defaults.headers.common.Authorization;
    return;
  }
  api.defaults.headers.common.Authorization = `Bearer ${token}`;
};