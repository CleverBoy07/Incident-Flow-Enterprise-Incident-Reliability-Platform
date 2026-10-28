export type Role = 'OWNER' | 'ADMIN' | 'RESPONDER' | 'VIEWER';

export type IncidentSeverity = 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4';

export type IncidentStatus =
  | 'OPEN'
  | 'ACKNOWLEDGED'
  | 'INVESTIGATING'
  | 'MITIGATED'
  | 'RESOLVED'
  | 'CLOSED';

export type Channel = 'EMAIL' | 'WEBHOOK' | 'IN_APP' | 'SMS' | 'SLACK';

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  organizationId: string;
  organization?: { id: string; name: string; slug: string };
  /** Platform operator (the company running IncidentFlow). */
  platform?: boolean;
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type Incident = {
  id: string;
  organizationId: string;
  serviceId: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  createdByUserId: string;
  acknowledgedById?: string | null;
  resolvedById?: string | null;
  startedAt: string;
  acknowledgedAt?: string | null;
  mitigatedAt?: string | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  service?: { id: string; name: string; slug: string } | null;
  responders?: Array<{ userId: string }>;
};

export type Service = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
};

export type IncidentListResult = {
  items: Incident[];
  total?: number;
  page?: number;
  limit?: number;
};

export type IncidentComment = {
  id: string;
  incidentId: string;
  authorUserId: string;
  message: string;
  createdAt: string;
};

export type IncidentActivity = {
  id: string;
  incidentId: string;
  actorUserId?: string | null;
  action: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
};

export type AiInvestigation = {
  id: string;
  incidentId: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'INSUFFICIENT_EVIDENCE' | 'FAILED' | 'CANCELLED';
  provider?: string | null;
  model?: string | null;
  summary?: string | null;
  rootCause?: string | null;
  confidence?: number | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  hypotheses: Array<{ id: string; statement: string; description?: string | null; status: 'OPEN' | 'SUPPORTED' | 'REFUTED' | 'INCONCLUSIVE'; confidence?: number | null; rank: number; supportingEvidence?: string[] | null; contradictingEvidence?: string[] | null }>;
  evidence: Array<{ id: string; sourceType: string; sourceId?: string | null; summary: string; metadata?: Record<string, unknown> | null }>;
  toolCalls: Array<{ id: string; toolName: string; status: string; startedAt: string; completedAt?: string | null; durationMs?: number | null; errorMessage?: string | null }>;
  recommendations: Array<{
    id: string;
    action: string;
    rationale: string;
    riskLevel: string;
    requiresApproval: boolean;
  }>;
};

export type AnalyticsOverview = {
  organizationId: string;
  totals: {
    total: number;
    open: number;
    resolved: number;
    breachedSla: number;
  };
  averages: {
    mttaMinutes: number | null;
    mttrMinutes: number | null;
  };
};

export type AnalyticsDailyPoint = {
  date: string;
  opened: number;
  resolved: number;
};

export type AuditEntry = {
  id: string;
  organizationId: string;
  actorUserId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
};

export type AuditListResult = {
  items: AuditEntry[];
  total?: number;
  page?: number;
  limit?: number;
};

export type NotificationRecord = {
  id: string;
  organizationId: string;
  recipientUserId: string;
  channel: Channel;
  subject: string;
  message: string;
  status: string;
  createdAt: string;
};

export type FileRecord = {
  id: string;
  incidentId?: string | null;
  uploadedByUserId?: string;
  fileName: string;
  contentType: string;
  sizeBytes: number | null;
  status?: 'INITIATED' | 'UPLOADED' | 'DELETED';
  createdAt: string;
};

export type AdminUser = {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Paginated<T> = {
  items: T[];
  total?: number;
  page?: number;
  limit?: number;
};

export type BillingProvider = 'RAZORPAY' | 'STRIPE';
export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';

export type Entitlement = {
  active: boolean;
  status: SubscriptionStatus;
  reason: 'trial' | 'subscribed' | 'grace' | 'cancelled_until_period_end' | 'trial_ended' | 'payment_failed' | 'subscription_ended';
  accessUntil: string | null;
  trialDaysLeft: number | null;
};

export type PriceOption = {
  provider: BillingProvider;
  currency: 'INR' | 'USD';
  amountMinor: number;
  available: boolean;
  methods: string;
};

export type PublicPricing = {
  name: string;
  interval: 'month';
  trialDays: number;
  features: string[];
  priceOptions: PriceOption[];
};

export type BillingSummary = {
  plan: PublicPricing;
  account: {
    status: SubscriptionStatus;
    trialEndsAt: string;
    provider: BillingProvider | null;
    currency: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    graceUntil: string | null;
    hasSubscription: boolean;
  };
  entitlement: Entitlement;
  payments: Array<{ id: string; provider: BillingProvider; amountMinor: number; currency: string; status: 'SUCCEEDED' | 'FAILED'; paidAt: string; invoiceUrl: string | null }>;
};

export type Invitation = { id: string; email: string; role: Role; expiresAt: string; createdAt: string };
