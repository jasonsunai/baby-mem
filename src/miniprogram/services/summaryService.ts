const { callCloudFunction } = require("./cloud");
const { getCached, invalidateCacheByPrefix } = require("./dataCache");
const { createLogger } = require("./logger");

const HOME_CACHE_TTL_MS = 15000;
const log = createLogger("summaryService");

type CacheOptions = {
  forceRefresh?: boolean;
  staleWhileRevalidateMs?: number;
  onRevalidated?: (value: HomeSummary) => void | Promise<void>;
  onRevalidateError?: (error: unknown) => void | Promise<void>;
};

type HomeSummary = {
  baby: {
    id: string;
    name: string;
    birthday: string;
    gender: string;
    gestationalAgeDays: number | null;
    avatarFileId: string;
    avatarUrl?: string;
    dayAge: number | null;
  };
  currentState: {
    awakeState: "awake" | "sleeping";
    sleepingRecordId: string | null;
    sleepingRecord: unknown | null;
    latestSleep: unknown | null;
    lastFeed: unknown | null;
    lastBreastFeed: unknown | null;
    lastBottleFeed: unknown | null;
    lastSleep: unknown | null;
    lastPee: unknown | null;
    lastPoop: unknown | null;
    lastWeight: unknown | null;
    lastHeight: unknown | null;
    lastHeadCircumference: unknown | null;
  };
  todaySummary: {
    feedAmountMl: number;
    feedCount: number;
    sleepMinutes: number;
    sleepCount: number;
    peeCount: number;
    poopCount: number;
  };
  todayCareSummary?: {
    breastFeedCount: number;
    breastFeedMinutes: number;
    bottleFeedCount: number;
    bottleAmountMl: number;
    sleepMinutes: number;
    sleepCount: number;
    peeCount: number;
    poopCount: number;
  };
  recentRecords: unknown[];
};

function homeCacheKey(babySpaceId: string, date?: string): string {
  return `summary:getHome:${babySpaceId}:${date || "today"}`;
}

function getHome(babySpaceId: string, date?: string, options: CacheOptions = {}): Promise<HomeSummary> {
  log.info("summary.getHome.start", "get home summary requested", { babySpaceId, date: date || "today", forceRefresh: Boolean(options.forceRefresh) });
  return getCached<HomeSummary>(
    homeCacheKey(babySpaceId, date),
    HOME_CACHE_TTL_MS,
    () =>
      callCloudFunction<HomeSummary>("summary", "getHome", { babySpaceId, date }).then((home) => {
        log.info("summary.getHome.ok", "get home summary ok", {
          babySpaceId,
          babyId: home.baby?.id,
          recentCount: home.recentRecords?.length || 0,
          sleepingRecordId: home.currentState?.sleepingRecordId || "",
          latestSleepId: (home.currentState?.latestSleep as { _id?: string } | null)?._id || ""
        });
        return home;
      }),
    options
  );
}

function invalidateHomeCache(babySpaceId?: string) {
  invalidateCacheByPrefix(babySpaceId ? `summary:getHome:${babySpaceId}:` : "summary:getHome:");
  log.info("summary.cache.invalidate", "home summary cache invalidated", { babySpaceId });
}

module.exports = {
  getHome,
  invalidateHomeCache
};
