import { io } from 'socket.io-client';

const EVENTS = ['incident.created', 'incident.updated', 'incident.comment.added'];
const activeClients = new Set();

/**
 * Tenant-scoped incident updates over Socket.IO.
 *
 * - The server derives the organization room from the JWT; the client never
 *   names a room.
 * - Reconnects indefinitely with capped backoff. On an auth rejection
 *   (expired access token) it asks `refreshToken` for a fresh token first.
 * - After any reconnect it emits a synthetic `resync` event so views refetch
 *   whatever changed while the socket was down (no stale UI).
 */
export function createIncidentRealtimeClient({ token, getToken, refreshToken, onEvent, createSocket = io, endpoint }) {
  const currentToken = () => (getToken ? getToken() : token);
  if (!currentToken()) return { disconnect() {} };
  // Socket.IO uses the URL path as its namespace; its transport still uses
  // `/socket.io`, which Nginx proxies to Incident Service.
  const configuredOrigin = import.meta.env?.VITE_API_BASE_URL;
  const origin = endpoint ?? (configuredOrigin || window.location.origin);
  const socket = createSocket(`${origin.replace(/\/$/, '')}/incidents`, {
    path: '/socket.io', auth: { token: currentToken() }, transports: ['websocket', 'polling'],
    reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 500, reconnectionDelayMax: 10_000,
  });
  const handlers = new Map(EVENTS.map((event) => [event, (payload) => onEvent(event, payload)]));
  let connectedBefore = false;
  let refreshing = false;
  handlers.set('connect', () => {
    if (connectedBefore) onEvent('resync', {});
    connectedBefore = true;
  });
  handlers.set('connect_error', async (error) => {
    // The server rejects bad/expired tokens with a generic "unauthorized".
    if (refreshing || !refreshToken || !/unauthorized/i.test(error?.message ?? '')) return;
    refreshing = true;
    try {
      const fresh = await refreshToken();
      if (!fresh) return client.disconnect();
      socket.auth = { token: fresh };
      socket.connect?.();
    } finally {
      refreshing = false;
    }
  });
  handlers.forEach((handler, event) => socket.on(event, handler));
  const client = {
    disconnect() {
      handlers.forEach((handler, event) => socket.off(event, handler));
      socket.disconnect();
      activeClients.delete(client);
    },
  };
  activeClients.add(client);
  return client;
}

// Session changes must not leave a connection authenticated as the prior user.
export function disconnectIncidentRealtimeClients() {
  [...activeClients].forEach((client) => client.disconnect());
}
