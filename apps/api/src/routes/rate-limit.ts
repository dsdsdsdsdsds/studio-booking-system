import type { EpochMs } from '@studio-booking/core'

export interface RateLimitOptions {
  /** Allowed calls per key and window. */
  limit: number
  windowMs: number
}

/**
 * Small fixed-window limiter kept in memory (K7: spam protection without a captcha).
 * Good enough for one instance; several instances would each count on their own.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: EpochMs }>()

  constructor(private readonly options: RateLimitOptions) {}

  /** Counts the call; `retryAfterMs` is set if it exceeds the limit. */
  check(key: string, now: EpochMs): { allowed: true } | { allowed: false; retryAfterMs: number } {
    if (this.windows.size > 10_000) this.prune(now)
    const window = this.windows.get(key)
    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.options.windowMs })
      return { allowed: true }
    }
    window.count++
    return window.count <= this.options.limit
      ? { allowed: true }
      : { allowed: false, retryAfterMs: window.resetAt - now }
  }

  private prune(now: EpochMs): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key)
    }
  }
}
