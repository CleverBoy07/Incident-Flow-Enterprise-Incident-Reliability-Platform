import { AsyncLocalStorage } from 'async_hooks';

export type RequestContextValues = {
  correlationId: string;
  userId?: string;
  organizationId?: string;
};

const als = new AsyncLocalStorage<RequestContextValues>();

export const RequestContext = {
  run<T>(ctx: RequestContextValues, fn: () => T): T {
    return als.run(ctx, fn);
  },

  get(): RequestContextValues | undefined {
    return als.getStore();
  },

  getCorrelationId(): string | undefined {
    return als.getStore()?.correlationId;
  },
};