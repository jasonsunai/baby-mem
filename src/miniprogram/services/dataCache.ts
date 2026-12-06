type CacheOptions<T = unknown> = {
  forceRefresh?: boolean;
  shouldCache?: (value: T) => boolean;
  staleWhileRevalidateMs?: number;
  onRevalidated?: (value: T) => void | Promise<void>;
  onRevalidateError?: (error: unknown) => void | Promise<void>;
};

type CacheEntry<T> = {
  hasValue: boolean;
  value?: T;
  expiresAt: number;
  inflight?: Promise<T>;
};

function staleCacheError(key: string): Error & { code: string } {
  const error = new Error(`STALE_CACHE_RESULT:${key}`) as Error & { code: string };
  error.code = "STALE_CACHE_RESULT";
  return error;
}

const entries: Record<string, CacheEntry<unknown>> = {};
const keyGenerations: Record<string, number> = {};
const { createLogger } = require("./logger");
const log = createLogger("cache");

function currentGeneration(key: string): number {
  return keyGenerations[key] || 0;
}

function advanceGeneration(key: string): number {
  const generation = currentGeneration(key) + 1;
  keyGenerations[key] = generation;
  return generation;
}

function invokeCallback<T>(callback: ((value: T) => void | Promise<void>) | undefined, value: T, event: string, key: string) {
  if (!callback) return;
  try {
    Promise.resolve(callback(value)).catch((error) => {
      log.error(event, "cache callback failed", { key, error });
    });
  } catch (error) {
    log.error(event, "cache callback failed", { key, error });
  }
}

function startLoad<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options: CacheOptions<T>,
  cached: CacheEntry<T> | undefined,
  revalidate: boolean
): Promise<T> {
  const requestGeneration = advanceGeneration(key);
  const eventPrefix = revalidate ? "cache.revalidate" : "cache.load";
  log.info(`${eventPrefix}.start`, revalidate ? "cache revalidate start" : "cache load start", {
    key,
    forceRefresh: Boolean(options.forceRefresh),
    hasCachedValue: Boolean(cached?.hasValue),
    generation: requestGeneration
  });

  const inflight = Promise.resolve()
    .then(loader)
    .then((value) => {
      if (requestGeneration !== currentGeneration(key)) {
        const latest = entries[key] as CacheEntry<T> | undefined;
        if (latest?.inflight && latest.inflight !== inflight) {
          log.info("cache.load.adopt_latest", "cache load adopted newer in-flight request", { key, generation: requestGeneration });
          return latest.inflight;
        }
        log.info("cache.load.stale", "cache load skipped because key generation changed", { key, generation: requestGeneration });
        throw staleCacheError(key);
      }

      if (options.shouldCache && !options.shouldCache(value)) {
        if (cached?.hasValue) {
          entries[key] = { hasValue: true, value: cached.value, expiresAt: cached.expiresAt || 0 };
        } else {
          delete entries[key];
        }
        log.info("cache.load.skip_store", "cache load result skipped by cache policy", { key });
        return value;
      }

      entries[key] = { hasValue: true, value, expiresAt: Date.now() + ttlMs };
      log.info(`${eventPrefix}.ok`, revalidate ? "cache revalidate ok" : "cache load ok", { key, ttlMs, generation: requestGeneration });
      if (revalidate) invokeCallback(options.onRevalidated, value, "cache.revalidate.callback_failed", key);
      return value;
    })
    .catch((error) => {
      const isCurrent = requestGeneration === currentGeneration(key);
      if (isCurrent) {
        if (cached?.hasValue) {
          entries[key] = { hasValue: true, value: cached.value, expiresAt: cached.expiresAt || 0 };
        } else {
          delete entries[key];
        }
      }
      if (error?.code !== "STALE_CACHE_RESULT") {
        log.error(`${eventPrefix}.failed`, revalidate ? "cache revalidate failed" : "cache load failed", { key, error });
      }
      if (revalidate && isCurrent) invokeCallback(options.onRevalidateError, error, "cache.revalidate.error_callback_failed", key);
      throw error;
    })
    .finally(() => {
      const latest = entries[key] as CacheEntry<T> | undefined;
      if (latest?.inflight === inflight) delete latest.inflight;
    });

  entries[key] = {
    hasValue: cached?.hasValue || false,
    value: cached?.value,
    expiresAt: cached?.expiresAt || 0,
    inflight
  };
  return inflight;
}

function getCached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options: CacheOptions<T> = {}
): Promise<T> {
  const cached = entries[key] as CacheEntry<T> | undefined;
  const now = Date.now();

  if (!options.forceRefresh && cached?.hasValue && cached.expiresAt > now) {
    log.info("cache.hit", "cache hit", { key, ttlLeftMs: cached.expiresAt - now });
    return Promise.resolve(cached.value as T);
  }

  const staleWhileRevalidateMs = Math.max(0, Number(options.staleWhileRevalidateMs || 0));
  const staleAgeMs = cached?.hasValue ? Math.max(0, now - cached.expiresAt) : Number.POSITIVE_INFINITY;
  if (!options.forceRefresh && cached?.hasValue && staleWhileRevalidateMs > 0 && staleAgeMs <= staleWhileRevalidateMs) {
    log.info("cache.stale_hit", "stale cache hit", { key, staleAgeMs, staleWhileRevalidateMs });
    if (!cached.inflight) {
      const background = startLoad(key, ttlMs, loader, options, cached, true);
      background.catch(() => undefined);
    }
    return Promise.resolve(cached.value as T);
  }

  if (!options.forceRefresh && cached?.inflight) {
    log.info("cache.inflight", "cache inflight reused", { key });
    return cached.inflight;
  }

  return startLoad(key, ttlMs, loader, options, cached, false);
}

function invalidateCache(key: string) {
  const generation = advanceGeneration(key);
  delete entries[key];
  log.info("cache.invalidate", "cache key invalidated", { key, generation });
}

function invalidateCacheByPrefix(prefix: string) {
  const matchedKeys = Object.keys(entries).filter((key) => key.startsWith(prefix));
  for (const key of matchedKeys) {
    advanceGeneration(key);
    delete entries[key];
  }
  log.info("cache.invalidate_prefix", "cache prefix invalidated", { prefix, count: matchedKeys.length });
}

function getCachedEntry(key: string) {
  return entries[key];
}

module.exports = {
  entries,
  getCached,
  getCachedEntry,
  invalidateCache,
  invalidateCacheByPrefix
};
