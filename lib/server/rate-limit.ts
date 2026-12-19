interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_BUCKETS = 5_000;

export class LoginRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    windowMs = DEFAULT_WINDOW_MS,
  ) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  private prune(now: number): void {
    if (this.buckets.size < MAX_BUCKETS) {
      return;
    }
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }

  public check(
    key: string,
    now = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number } {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (bucket.count >= this.maxAttempts) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }

  public recordFailure(key: string, now = Date.now()): void {
    this.prune(now);
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    existing.count += 1;
  }

  public reset(key: string): void {
    this.buckets.delete(key);
  }

  public clearAll(): void {
    this.buckets.clear();
  }
}

const globalForRateLimit = globalThis as unknown as {
  ddposLoginRateLimiter?: LoginRateLimiter;
};

export const loginRateLimiter =
  globalForRateLimit.ddposLoginRateLimiter ?? new LoginRateLimiter();

if (process.env.NODE_ENV !== "production") {
  globalForRateLimit.ddposLoginRateLimiter = loginRateLimiter;
}
