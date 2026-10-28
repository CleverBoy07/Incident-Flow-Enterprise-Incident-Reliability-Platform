import { Role } from '../common/enums/role.enum';

export type JwtPayload = {
  sub: string;
  email: string;
  orgId: string;
  role: Role;
  /** Platform operator (the company running IncidentFlow); never set by tenants. */
  platform?: boolean;
};

export type RefreshPayload = JwtPayload & {
  typ: 'refresh';
  ver: number;
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  organizationId: string;
  platform?: boolean;
};