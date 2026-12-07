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

  /** Counts the call and tells whether it is still within the limit. */
  allow(key: string, now: EpochMs): boolean {
    if (this.windows.size > 10_000) this.prune(now)
    const window = this.windows.get(key)
    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.options.windowMs })
      return true
    }
    window.count++
    return window.count <= this.options.limit
  }

  private prune(now: EpochMs): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key)
    }
  }
}
