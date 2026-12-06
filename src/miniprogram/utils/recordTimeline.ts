type TimelineRecord = {
  _id?: string;
  id?: string;
  displayId?: string;
  sourceRecordId?: string;
  type: string;
  startTime?: string;
  endTime?: string | null;
  durationMinutes?: number;
  breastLeftDurationMinutes?: number;
  breastRightDurationMinutes?: number;
  amountMl?: number;
  diaperType?: string;
};

type CareSummary = {
  breastFeedCount: number;
  breastFeedMinutes: number;
  bottleFeedCount: number;
  bottleAmountMl: number;
  sleepCount: number;
  sleepMinutes: number;
  peeCount: number;
  poopCount: number;
};

type DayGroup = {
  date: string;
  title: string;
  summary: CareSummary;
  records: TimelineRecord[];
};

type BuildDayGroupsOptions = {
  birthday: string;
  today: string;
  requiredDates: string[];
};

type HistoryLoadGate = {
  historySeq: number;
  historyLoading: boolean;
};

const BUSINESS_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

function businessDate(isoTime?: string): string {
  const timestamp = new Date(isoTime || "").getTime();
  return Number.isFinite(timestamp)
    ? new Date(timestamp + BUSINESS_TIMEZONE_OFFSET_MS).toISOString().slice(0, 10)
    : "";
}

function addBusinessDays(dateText: string, days: number): string {
  const timestamp = new Date(`${dateText}T00:00:00.000Z`).getTime();
  return new Date(timestamp + Number(days) * 86400000).toISOString().slice(0, 10);
}

function emptyCareSummary(): CareSummary {
  return {
    breastFeedCount: 0,
    breastFeedMinutes: 0,
    bottleFeedCount: 0,
    bottleAmountMl: 0,
    sleepCount: 0,
    sleepMinutes: 0,
    peeCount: 0,
    poopCount: 0
  };
}

function buildCareSummary(records: TimelineRecord[]): CareSummary {
  return (records || []).reduce((summary, record) => {
    if (record.type === "breastFeed") {
      summary.breastFeedCount += 1;
      const sideMinutes = Number(record.breastLeftDurationMinutes || 0) + Number(record.breastRightDurationMinutes || 0);
      summary.breastFeedMinutes += sideMinutes || Number(record.durationMinutes || 0);
    } else if (record.type === "bottleFeed") {
      summary.bottleFeedCount += 1;
      summary.bottleAmountMl += Number(record.amountMl || 0);
    } else if (record.type === "sleep") {
      summary.sleepCount += 1;
      summary.sleepMinutes += Number(record.durationMinutes || 0);
    } else if (record.type === "diaper") {
      summary.peeCount += record.diaperType === "pee" || record.diaperType === "both" ? 1 : 0;
      summary.poopCount += record.diaperType === "poop" || record.diaperType === "both" ? 1 : 0;
    }
    return summary;
  }, emptyCareSummary());
}

function parseDateText(dateText: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ""));
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
}

function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function addCalendarMonths(date: Date, monthCount: number): Date {
  const normalized = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthCount, 1));
  const day = Math.min(date.getUTCDate(), lastDayOfMonth(normalized.getUTCFullYear(), normalized.getUTCMonth()));
  return new Date(Date.UTC(normalized.getUTCFullYear(), normalized.getUTCMonth(), day));
}

function formatMonthDayAge(birthday: string, dateText: string): string {
  const birth = parseDateText(birthday);
  const current = parseDateText(dateText);
  if (!birth || !current || birth.getTime() > current.getTime()) return "月龄未知";
  let months = (current.getUTCFullYear() - birth.getUTCFullYear()) * 12 + current.getUTCMonth() - birth.getUTCMonth();
  let anchor = addCalendarMonths(birth, months);
  if (anchor.getTime() > current.getTime()) {
    months -= 1;
    anchor = addCalendarMonths(birth, months);
  }
  return `${months}月${Math.floor((current.getTime() - anchor.getTime()) / 86400000)}天`;
}

function formatDateTitle(dateText: string, birthday: string, today: string): string {
  const date = parseDateText(dateText);
  if (!date) return "日期未知";
  const parts = [
    `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`,
    `周${"日一二三四五六"[date.getUTCDay()]}`,
    formatMonthDayAge(birthday, dateText)
  ];
  if (dateText === today) parts.push("今天");
  else if (dateText === addBusinessDays(today, -1)) parts.push("昨天");
  return parts.join("·");
}

function buildRecordDayGroups(records: TimelineRecord[], options: BuildDayGroupsOptions): DayGroup[] {
  const groups = new Map<string, { date: string; records: TimelineRecord[] }>();
  const seen = new Set<string>();
  for (const record of records || []) {
    const key = record.displayId || record.id || record._id;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const date = businessDate(record.startTime);
    if (!date) continue;
    const group = groups.get(date) || { date, records: [] };
    group.records.push(record);
    groups.set(date, group);
  }
  for (const date of options.requiredDates || []) {
    if (!groups.has(date)) groups.set(date, { date, records: [] });
  }
  return Array.from(groups.values())
    .map((group) => ({
      date: group.date,
      title: formatDateTitle(group.date, options.birthday, options.today),
      summary: buildCareSummary(group.records),
      records: group.records.slice().sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)))
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

function recordTypeClass(record: TimelineRecord): string {
  if (record.type === "diaper") {
    if (record.diaperType === "poop") return "record-poop";
    if (record.diaperType === "both") return "record-both";
    return "record-pee";
  }
  const typeClasses: Record<string, string> = {
    breastFeed: "record-breastFeed",
    bottleFeed: "record-bottleFeed",
    sleep: "record-sleep",
    weight: "record-weight",
    height: "record-height",
    headCircumference: "record-head-circumference",
    other: "record-other",
    supplement: "record-supplement"
  };
  return typeClasses[record.type] || `record-${record.type}`;
}

function beginHistoryLoad(gate: HistoryLoadGate): number {
  gate.historyLoading = true;
  gate.historySeq += 1;
  return gate.historySeq;
}

function invalidateHistoryLoad(gate: HistoryLoadGate): number {
  gate.historyLoading = false;
  gate.historySeq += 1;
  return gate.historySeq;
}

function isHistoryLoadCurrent(gate: HistoryLoadGate, requestSeq: number): boolean {
  return requestSeq === gate.historySeq;
}

function rebuildDayGroupTitles<T extends { date: string; title: string }>(groups: T[], birthday: string, today: string): T[] {
  const birthdayText = String(birthday || "");
  const birth = parseDateText(birthdayText);
  const hasBirthday = Boolean(birth && /^\d{4}-\d{2}-\d{2}$/.test(birthdayText) && birth.toISOString().slice(0, 10) === birthdayText);
  return (groups || []).map((group) => {
    if (hasBirthday) return { ...group, title: formatDateTitle(group.date, birthdayText, today) };
    const parts = String(group.title || "").split("·");
    const relative = group.date === today ? "今天" : group.date === addBusinessDays(today, -1) ? "昨天" : "";
    const preserved = parts.slice(0, 3);
    preserved[2] = preserved[2] || "月龄未知";
    return { ...group, title: [...preserved.slice(0, 3), relative].filter(Boolean).join("·") };
  });
}

function recordDates(record?: TimelineRecord | null): string[] {
  if (!record || !record.startTime) return [];
  const start = businessDate(record.startTime);
  if (record.type !== "sleep" || !record.endTime) return start ? [start] : [];
  const endMs = new Date(record.endTime).getTime();
  const end = Number.isFinite(endMs) ? businessDate(new Date(Math.max(0, endMs - 1)).toISOString()) : start;
  const dates: string[] = [];
  for (let cursor = start; cursor && cursor <= end; cursor = addBusinessDays(cursor, 1)) dates.push(cursor);
  return dates;
}

function collectAffectedDates(oldRecord?: TimelineRecord | null, newRecord?: TimelineRecord | null): string[] {
  return Array.from(new Set([...recordDates(oldRecord), ...recordDates(newRecord)])).sort();
}

module.exports = {
  businessDate,
  addBusinessDays,
  formatMonthDayAge,
  formatDateTitle,
  buildCareSummary,
  buildRecordDayGroups,
  collectAffectedDates,
  recordTypeClass,
  beginHistoryLoad,
  invalidateHistoryLoad,
  isHistoryLoadCurrent,
  rebuildDayGroupTitles
};
