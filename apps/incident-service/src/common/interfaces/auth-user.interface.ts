import { Role } from '../enums/role.enum';

export interface AuthUser {
  sub: string;
  email: string;
  orgId: string;
  role: Role;
}