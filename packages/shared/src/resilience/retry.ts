export type RetryOptions = {
  retries: number;
  initialDelayMs: number;
  maxDelayMs?: number;
  backoffFactor?: number;
  retryIf?: (error: unknown) => boolean;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const retries = Math.max(0, options.retries);
  const factor = options.backoffFactor ?? 2;
  const maxDelay = options.maxDelayMs ?? 30_000;
  let delay = options.initialDelayMs;

  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      const shouldRetry =
        attempt < retries && (options.retryIf ? options.retryIf(error) : true);

      if (!shouldRetry) break;

      await sleep(delay);
      delay = Math.min(Math.floor(delay * factor), maxDelay);
    }
  }

  throw lastError;
}