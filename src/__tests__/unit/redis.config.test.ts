import { getRedisOptions } from '@/config/redis.config';
import type { RedisOptions } from 'ioredis';

// ─── Why the cast is needed ────────────────────────────────────────────────
// BullMQ exports `ConnectionOptions` as a union:
//   RedisOptions | ClusterOptions | IORedis
// TypeScript cannot narrow a union to a specific branch without a type guard,
// so properties like `host`, `port`, `maxRetriesPerRequest` don't exist on
// the union type even though they exist on the `RedisOptions` branch.
// We cast to `RedisOptions` (the ioredis standalone options interface) because
// that's exactly what getRedisOptions() returns — a plain options object for a
// single-node Redis connection. The cast is safe here because the test is the
// source of truth for what the function is supposed to return.

function opts() {
  return getRedisOptions() as RedisOptions;
}

describe('redis.config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns default host and port when env vars are not set', () => {
    delete process.env.REDIS_HOST;
    delete process.env.REDIS_PORT;

    const o = opts();
    expect(o.host).toBe('localhost');
    expect(o.port).toBe(6379);
  });

  it('reads REDIS_HOST and REDIS_PORT from environment', () => {
    process.env.REDIS_HOST = 'redis.internal';
    process.env.REDIS_PORT = '6380';

    const o = opts();
    expect(o.host).toBe('redis.internal');
    expect(o.port).toBe(6380);
  });

  it('returns a new object on each call — never shares a reference', () => {
    const o1 = opts();
    const o2 = opts();

    // BullMQ requires separate connection instances for Queue and Worker.
    // If the same object were returned, a consumer could mutate it and affect
    // the other caller. Each call must produce a distinct object.
    expect(o1).not.toBe(o2);
    expect(o1).toEqual(o2);
  });

  it('sets maxRetriesPerRequest to null (required by BullMQ)', () => {
    expect(opts().maxRetriesPerRequest).toBeNull();
  });

  it('sets enableReadyCheck to false (required by BullMQ)', () => {
    expect(opts().enableReadyCheck).toBe(false);
  });

  it('parses REDIS_PORT as an integer, not a string', () => {
    process.env.REDIS_PORT = '6381';
    const o = opts();
    expect(typeof o.port).toBe('number');
    expect(o.port).toBe(6381);
  });
});
