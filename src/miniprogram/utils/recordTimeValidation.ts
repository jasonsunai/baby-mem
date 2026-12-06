type RecordTimeInput = {
  startTime?: string | number | Date | null;
  endTime?: string | number | Date | null;
  originalStartTime?: string | number | Date | null;
  originalEndTime?: string | number | Date | null;
};

function timestamp(value: string | number | Date | null | undefined): number {
  if (value === null || value === undefined || value === "") return Number.NaN;
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function hasFutureRecordTime(record: RecordTimeInput, nowMs = Date.now()): boolean {
  const values = [record?.startTime, record?.endTime].filter((value) => value !== null && value !== undefined && value !== "");
  return values.some((value) => timestamp(value) > nowMs);
}

function recordHasOccurred(record: RecordTimeInput, nowMs = Date.now()): boolean {
  const startValue = record?.originalStartTime || record?.startTime;
  const start = timestamp(startValue);
  if (!Number.isFinite(start) || start > nowMs) return false;

  const hasOriginalEnd = record?.originalEndTime !== undefined;
  const endValue = hasOriginalEnd ? record.originalEndTime : record?.endTime;
  if (endValue === null || endValue === undefined || endValue === "") return true;
  const end = timestamp(endValue);
  return Number.isFinite(end) && end >= start && end <= nowMs;
}

function recordTimeErrorMessage(error: { code?: string } | null | undefined): string {
  if (error?.code === "INVALID_RECORD_TIME") return "记录时间无效，请重新选择";
  if (error?.code === "INVALID_RECORD_TIME_RANGE" || error?.code === "INVALID_BREAST_FEED_TIME_RANGE") return "结束时间不能早于开始时间";
  return "";
}

module.exports = {
  hasFutureRecordTime,
  recordHasOccurred,
  recordTimeErrorMessage
};
