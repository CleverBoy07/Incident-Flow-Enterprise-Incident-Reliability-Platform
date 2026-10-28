export type ProviderStatus = 'SUCCESS' | 'FAILED' | 'NOT_CONFIGURED';

export type ProviderErrorCategory =
  | 'NOT_CONFIGURED'
  | 'AUTHENTICATION_FAILED'
  | 'CONNECTION_FAILED'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'INVALID_RESPONSE'
  | 'PROVIDER_ERROR';

export type ProviderResult = {
  status: ProviderStatus;
  provider: string;
  providerMessageId?: string;
  errorCategory?: ProviderErrorCategory;
  errorMessage?: string;
};

export type ProviderNotification = {
  id: string;
  organizationId: string;
  recipientUserId: string;
  subject: string;
  message: string;
  metadata: Record<string, unknown>;
};

export class NotificationProviderError extends Error {
  constructor(
    readonly category: ProviderErrorCategory,
    message: string,
  ) {
    super(message);
  }
}
