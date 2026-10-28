export type AiAuthUser = {
  sub: string;
  orgId: string;
  role: 'OWNER' | 'ADMIN' | 'RESPONDER' | 'VIEWER';
};