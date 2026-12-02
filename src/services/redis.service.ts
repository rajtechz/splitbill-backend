import { Redis } from 'ioredis';
import { config } from '../config/index.js';

interface MemoryEntry {
  value: string;
  expiresAt: number | null;
}

/**
 * Resilient Redis service using ioredis with automatic in-memory fallback.
 * Ensures SplitMate continues operating even if Redis is temporarily unreachable.
 */
class RedisServiceImpl {
  private client: Redis | null = null;
  private connected = false;
  private memoryFallback = new Map<string, MemoryEntry>();

  async connect(): Promise<boolean> {
    if (!config.redisEnabled) {
      console.log('ℹ️  [Redis] Disabled via REDIS_ENABLED=false (using in-memory fallback)');
      return false;
    }

    if (this.client && this.connected) {
      return true;
    }

    try {
      const client = new Redis(config.redisUrl, {
        maxRetriesPerRequest: 2,
        connectTimeout: 4000,
        lazyConnect: true,
        retryStrategy: (times: number) => {
          if (times > 3) {
            return null;
          }
          return Math.min(times * 500, 2000);
        },
      });

      client.on('ready', () => {
        this.connected = true;
      });

      client.on('close', () => {
        this.connected = false;
      });

      client.on('error', (err: Error) => {
        this.connected = false;
        if (config.nodeEnv !== 'production') {
          console.warn(`⚠️  [Redis] Connection warning: ${err.message}`);
        }
      });

      await client.connect();
      await client.ping();
      this.client = client;
      this.connected = true;
      console.log(`⚡ [Redis] Connected to ${config.redisUrl}`);
      return true;
    } catch (err: any) {
      this.connected = false;
      console.warn(
        `⚠️  [Redis] Could not connect (${err?.message || 'unknown error'}). Using in-memory fallback.`,
      );
      return false;
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
      this.client = null;
      this.connected = false;
    }
  }

  isConnected(): boolean {
    return this.connected && this.client !== null;
  }

  async get(key: string): Promise<string | null> {
    if (this.isConnected() && this.client) {
      try {
        return await this.client.get(key);
      } catch {
        // Fall through to memory fallback
      }
    }

    const entry = this.memoryFallback.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.memoryFallback.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.isConnected() && this.client) {
      try {
        if (ttlSeconds && ttlSeconds > 0) {
          await this.client.set(key, value, 'EX', ttlSeconds);
        } else {
          await this.client.set(key, value);
        }
        return;
      } catch {
        // Fall through to memory fallback
      }
    }

    this.memoryFallback.set(key, {
      value,
      expiresAt: ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null,
    });
  }

  async del(key: string): Promise<void> {
    if (this.isConnected() && this.client) {
      try {
        await this.client.del(key);
      } catch {
        // Ignore and clean memory fallback
      }
    }
    this.memoryFallback.delete(key);
  }

  async incr(key: string, ttlSeconds: number): Promise<number> {
    if (this.isConnected() && this.client) {
      try {
        const count = await this.client.incr(key);
        if (count === 1 && ttlSeconds > 0) {
          await this.client.expire(key, ttlSeconds);
        }
        return count;
      } catch {
        // Fall through to memory fallback
      }
    }

    const existing = await this.get(key);
    const next = existing ? parseInt(existing, 10) + 1 : 1;
    await this.set(key, String(next), ttlSeconds);
    return next;
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    await this.set(key, JSON.stringify(value), ttlSeconds);
  }
}

export const redisService = new RedisServiceImpl();

