import Redis from 'ioredis';

export class RedisCache {
  private readonly client: Redis;

  constructor(options?: { host?: string; port?: number }) {
    this.client = new Redis({
      host: options?.host ?? process.env.REDIS_HOST ?? 'localhost',
      port: options?.port ?? Number(process.env.REDIS_PORT ?? 6379),
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableOfflineQueue: false,
    });
  }

  async connect(): Promise<void> {
    if (this.client.status === 'ready') return;
    await this.client.connect();
  }

  async disconnect(): Promise<void> {
    await this.client.quit();
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await this.client.get(key);
    return value ? (JSON.parse(value) as T) : null;
  }

  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const payload = JSON.stringify(value);
    if (ttlSeconds && ttlSeconds > 0) {
      await this.client.set(key, payload, 'EX', ttlSeconds);
      return;
    }
    await this.client.set(key, payload);
  }

  async del(key: string): Promise<number> {
    return this.client.del(key);
  }

  async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  rawClient(): Redis {
    return this.client;
  }
}