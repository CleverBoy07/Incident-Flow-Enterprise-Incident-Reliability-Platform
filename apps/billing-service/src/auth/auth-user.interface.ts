export interface AuthUser {
  sub: string;
  email: string;
  orgId: string;
  role: string;
  /** Set by auth-service for operators listed in PLATFORM_ADMIN_EMAILS. */
  platform?: boolean;
}
