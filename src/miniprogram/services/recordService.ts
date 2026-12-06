const { callCloudFunction } = require("./cloud");
const { getCached, getCachedEntry, invalidateCacheByPrefix } = require("./dataCache");
const { createLogger } = require("./logger");

const RECORDS_CACHE_TTL_MS = 15000;
const log = createLogger("recordService");

type CacheOptions<T = unknown> = {
  forceRefresh?: boolean;
  staleWhileRevalidateMs?: number;
  onRevalidated?: (value: T) => void | Promise<void>;
  onRevalidateError?: (error: unknown) => void | Promise<void>;
};

type RecordType = "breastFeed" | "bottleFeed" | "diaper" | "sleep" | "weight" | "height" | "headCircumference" | "other" | "supplement";
type SupplementType = "ad" | "d3" | "probiotic" | "dha" | "iron" | "calcium";
type FeedType = "formula" | "breastMilk";
type DiaperType = "pee" | "poop" | "both";
type BreastFeedOrder = "leftToRight" | "rightToLeft" | "leftOnly" | "rightOnly";

type CreateRecordInput = {
  babySpaceId: string;
  type: RecordType;
  startTime?: string;
  endTime?: string | null;
  breastLeftDurationMinutes?: number;
  breastRightDurationMinutes?: number;
  breastFeedOrder?: BreastFeedOrder;
  durationMinutes?: number;
  feedType?: FeedType;
  amountMl?: number;
  weightKg?: number;
  heightCm?: number;
  headCircumferenceCm?: number;
  diaperType?: DiaperType;
  peeColor?: string;
  poopColor?: string;
  poopTexture?: string;
  poopPhotoFileId?: string;
  notePhotoFileId?: string;
  note?: string;
  supplementType?: SupplementType;
};

type CreatedRecord = {
  record: {
    id: string;
    _id?: string;
    babySpaceId: string;
    type: RecordType;
    startTime: string;
    endTime: string | null;
    createdBy?: string;
    amountMl?: number;
    weightKg?: number;
    heightCm?: number;
    headCircumferenceCm?: number;
    feedType?: FeedType;
    diaperType?: DiaperType;
    peeCount?: number;
    poopCount?: number;
    poopPhotoFileId?: string;
    notePhotoFileId?: string;
    notePhotoUrl?: string;
    durationMinutes?: number;
    breastLeftDurationMinutes?: number;
    breastRightDurationMinutes?: number;
    breastFeedOrder?: BreastFeedOrder;
    note?: string;
    supplementType?: SupplementType;
    typeLabel?: string;
    detailLabel?: string;
    creatorRelation?: string;
    creatorRelationLabel?: string;
  };
};

type RecordFilterType = "all" | RecordType;

type DailySummary = {
  feedAmountMl: number;
  feedCount: number;
  sleepMinutes: number;
  sleepCount: number;
  peeCount: number;
  poopCount: number;
};

type ListByDateResult = {
  date: string;
  dateStart?: string;
  dateEnd?: string;
  filterType: RecordFilterType;
  timezoneOffsetMinutes?: number;
  rangeStartIso?: string;
  rangeEndIso?: string;
  dailySummary: DailySummary;
  records: CreatedRecord["record"][];
};

type ListHistoryResult = {
  beforeDate: string;
  dateStart: string;
  dateEnd: string;
  nextBeforeDate: string;
  hasMore: boolean;
  timezoneOffsetMinutes: number;
  records: CreatedRecord["record"][];
};

type ListGrowthResult = {
  records: CreatedRecord["record"][];
};

function invalidateRecordsCache(babySpaceId?: string) {
  log.info("record.cache.invalidate", "record related cache invalidated", { babySpaceId });
  if (babySpaceId) {
    invalidateCacheByPrefix(`records:listByDate:${babySpaceId}:`);
    invalidateCacheByPrefix(`records:listHistory:${babySpaceId}:`);
    invalidateCacheByPrefix(`records:listGrowth:${babySpaceId}`);
    invalidateCacheByPrefix(`summary:getHome:${babySpaceId}:`);
    return;
  }

  invalidateCacheByPrefix("records:listByDate:");
  invalidateCacheByPrefix("records:listHistory:");
  invalidateCacheByPrefix("records:listGrowth:");
  invalidateCacheByPrefix("summary:getHome:");
}

function recordsCacheKey(babySpaceId: string, date: string, filterType: RecordFilterType, dateEnd?: string): string {
  return `records:listByDate:${babySpaceId}:${date}:${dateEnd || date}:${filterType}`;
}

function createRecord(input: CreateRecordInput): Promise<CreatedRecord> {
  log.info("record.create.start", "create record requested", { babySpaceId: input.babySpaceId, type: input.type });
  return callCloudFunction<CreatedRecord>("record", "create", input).then((result) => {
    invalidateRecordsCache(input.babySpaceId);
    log.info("record.create.ok", "record created", { babySpaceId: input.babySpaceId, recordId: result.record.id || result.record._id, type: result.record.type });
    return result;
  });
}

function endSleep(babySpaceId: string, recordId?: string, endTime?: string): Promise<CreatedRecord> {
  log.info("record.endSleep.start", "end sleep requested", { babySpaceId, recordId, hasEndTime: Boolean(endTime) });
  return callCloudFunction<CreatedRecord>("record", "endSleep", { babySpaceId, recordId, endTime }).then((result) => {
    invalidateRecordsCache(babySpaceId);
    log.info("record.endSleep.ok", "sleep ended", { babySpaceId, recordId: result.record.id || result.record._id, durationMinutes: result.record.durationMinutes });
    return result;
  });
}

function getMembersSnapshot(babySpaceId) {
  const entry = getCachedEntry("member:" + babySpaceId + ":overview");
  if (entry && entry.hasValue && entry.value) {
    const overview = entry.value;
    return overview.members;
  }
  return undefined;
}

function listRecordsByDate(
  babySpaceId: string,
  date: string,
  filterType: RecordFilterType,
  dateEnd?: string,
  options: CacheOptions<ListByDateResult> = {}
): Promise<ListByDateResult> {
  log.info("record.listByDate.start", "list records requested", { babySpaceId, date, dateEnd: dateEnd || date, filterType, forceRefresh: Boolean(options.forceRefresh) });
  const membersSnapshot = getMembersSnapshot(babySpaceId);
  return getCached<ListByDateResult>(
    recordsCacheKey(babySpaceId, date, filterType, dateEnd),
    RECORDS_CACHE_TTL_MS,
    () => callCloudFunction<ListByDateResult>("record", "listByDate", {
      babySpaceId,
      date,
      dateStart: date,
      dateEnd: dateEnd || date,
      filterType,
      membersSnapshot
    }).then((result) => {
      log.info("record.listByDate.ok", "list records ok", { babySpaceId, date, dateEnd: dateEnd || date, filterType, timezoneOffsetMinutes: result.timezoneOffsetMinutes, rangeStartIso: result.rangeStartIso, rangeEndIso: result.rangeEndIso, count: result.records.length });
      return result;
    }),
    options
  );
}

function listRecordHistory(
  babySpaceId: string,
  beforeDate: string,
  dayWindow = 7,
  options: CacheOptions<ListHistoryResult> = {}
): Promise<ListHistoryResult> {
  log.info("record.listHistory.start", "list history requested", {
    babySpaceId,
    beforeDate,
    dayWindow,
    forceRefresh: Boolean(options.forceRefresh)
  });
  const membersSnapshot = getMembersSnapshot(babySpaceId);
  const key = `records:listHistory:${babySpaceId}:${beforeDate}:${dayWindow}`;
  return getCached<ListHistoryResult>(
    key,
    RECORDS_CACHE_TTL_MS,
    () => callCloudFunction<ListHistoryResult>("record", "listHistory", {
      babySpaceId,
      beforeDate,
      dayWindow,
      membersSnapshot
    }).then((result) => {
      log.info("record.listHistory.ok", "list history ok", {
        babySpaceId,
        beforeDate,
        dayWindow,
        dateStart: result.dateStart,
        dateEnd: result.dateEnd,
        count: result.records.length,
        hasMore: result.hasMore
      });
      return result;
    }),
    options
  );
}

function listGrowthRecords(
  babySpaceId: string,
  options: CacheOptions<ListGrowthResult> = {}
): Promise<ListGrowthResult> {
  log.info("record.listGrowth.start", "list growth records requested", {
    babySpaceId,
    forceRefresh: Boolean(options.forceRefresh)
  });
  const membersSnapshot = getMembersSnapshot(babySpaceId);
  return getCached<ListGrowthResult>(
    `records:listGrowth:${babySpaceId}`,
    RECORDS_CACHE_TTL_MS,
    () => callCloudFunction<ListGrowthResult>("record", "listGrowth", { babySpaceId, membersSnapshot }).then((result) => {
      log.info("record.listGrowth.ok", "list growth records ok", {
        babySpaceId,
        count: result.records.length
      });
      return result;
    }),
    options
  );
}

function listGrowthRecordsTracked(
  babySpaceId: string,
  options: CacheOptions<ListGrowthResult> = {}
): { result: Promise<ListGrowthResult>; settled: Promise<ListGrowthResult> } {
  const result = listGrowthRecords(babySpaceId, options);
  const entry = getCachedEntry(`records:listGrowth:${babySpaceId}`) as { inflight?: Promise<ListGrowthResult> } | undefined;
  return { result, settled: entry?.inflight || result };
}

function updateRecord(
  babySpaceId: string,
  recordId: string,
  patch: Partial<CreateRecordInput>
): Promise<CreatedRecord> {
  log.info("record.update.start", "update record requested", { babySpaceId, recordId, fields: Object.keys(patch || {}) });
  return callCloudFunction<CreatedRecord>("record", "update", { babySpaceId, recordId, patch }).then((result) => {
    invalidateRecordsCache(babySpaceId);
    log.info("record.update.ok", "record updated", { babySpaceId, recordId, type: result.record.type });
    return result;
  });
}

function deleteRecord(babySpaceId: string, recordId: string): Promise<CreatedRecord> {
  log.warn("record.delete.start", "delete record requested", { babySpaceId, recordId });
  return callCloudFunction<CreatedRecord>("record", "delete", { babySpaceId, recordId }).then((result) => {
    invalidateRecordsCache(babySpaceId);
    log.warn("record.delete.ok", "record deleted", { babySpaceId, recordId, type: result.record.type });
    return result;
  });
}

module.exports = {
  createRecord,
  deleteRecord,
  endSleep,
  invalidateRecordsCache,
  listGrowthRecords,
  listGrowthRecordsTracked,
  listRecordHistory,
  listRecordsByDate,
  updateRecord
};
