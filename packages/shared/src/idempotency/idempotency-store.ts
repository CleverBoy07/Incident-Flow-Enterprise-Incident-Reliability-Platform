import { RedisCache } from '../cache/redis-cache';

export class IdempotencyStore {
  constructor(private readonly cache: RedisCache) {}

  async acquireKey(key: string, ttlSeconds = 300): Promise<boolean> {
    return this.cache.setNx(`idem:${key}`, '1', ttlSeconds);
  }

  async releaseKey(key: string): Promise<void> {
    await this.cache.del(`idem:${key}`);
  }

  async storeResult<T>(key: string, result: T, ttlSeconds = 3600): Promise<void> {
    await this.cache.set(`idem:result:${key}`, result, ttlSeconds);
  }

  async getResult<T>(key: string): Promise<T | null> {
    return this.cache.get<T>(`idem:result:${key}`);
  }
}