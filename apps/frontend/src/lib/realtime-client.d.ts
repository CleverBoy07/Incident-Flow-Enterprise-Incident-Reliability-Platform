export type RealtimeEvent = 'incident.created' | 'incident.updated' | 'incident.comment.added' | 'resync';
export type RealtimeClient = { disconnect(): void };
export function createIncidentRealtimeClient(options: {
  token?: string | null;
  getToken?: () => string | null;
  refreshToken?: () => Promise<string | null>;
  onEvent: (event: RealtimeEvent, payload: any) => void;
  createSocket?: unknown;
  endpoint?: string;
}): RealtimeClient;
export function disconnectIncidentRealtimeClients(): void;
