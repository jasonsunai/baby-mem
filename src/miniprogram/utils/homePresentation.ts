const { formatRecordCompactRelativeTime, formatRecordRelativeTime } = require("./displayTime");
const { recordHasOccurred } = require("./recordTimeValidation");
const { TERM_GESTATIONAL_AGE_DAYS, addDays, calendarMonthDayAge, daysBetween, isPretermGestationalAge: isPretermHomeGestationalAge } = require("../shared/domain/growthAge");

type CareRecord = {
  _id?: string;
  id?: string;
  displayId?: string;
  sourceRecordId?: string;
  type?: string;
  detailLabel?: string;
  creatorRelationLabel?: string;
  startTime?: string;
  endTime?: string | null;
  originalStartTime?: string;
  originalEndTime?: string | null;
  originalDurationMinutes?: number;
  durationMinutes?: number;
  deletedAt?: string | null;
  weightKg?: number;
  heightCm?: number;
  headCircumferenceCm?: number;
  breastLeftDurationMinutes?: number;
  breastRightDurationMinutes?: number;
  breastFeedOrder?: "leftToRight" | "rightToLeft" | "leftOnly" | "rightOnly";
};

type DisplayStateItem = {
  label: string;
  timeText: string;
  detailText: string;
  summaryText: string;
  summaryTimeText: string;
  summaryTotalText: string;
  summaryOrderText: string;
  creatorText: string;
  emptyText: string;
};

type HomeHeaderView = {
  avatarText: string;
  monthAgeText: string;
  statusText: string;
  pretermAgeText: string;
  weightText: string;
  heightText: string;
  headCircumferenceText: string;
};

type LastRecordsView = {
  breastFeed: DisplayStateItem;
  bottleFeed: DisplayStateItem;
  sleep: DisplayStateItem;
  pee: DisplayStateItem;
  poop: DisplayStateItem;
};

function formatMeasurement(value: number): string {
  return String(Math.round(Number(value || 0) * 100) / 100);
}

function parseLocalDate(dateText?: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ""));
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

function addCalendarMonths(date: Date, monthCount: number): Date {
  const normalized = new Date(date.getFullYear(), date.getMonth() + monthCount, 1);
  const lastDay = new Date(normalized.getFullYear(), normalized.getMonth() + 1, 0).getDate();
  return new Date(normalized.getFullYear(), normalized.getMonth(), Math.min(date.getDate(), lastDay));
}

function formatMonthDayAge(birthday?: string, now = new Date()): string {
  const birthDate = parseLocalDate(birthday);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!birthDate || birthDate.getTime() > today.getTime()) return "0月0天";
  let months = (today.getFullYear() - birthDate.getFullYear()) * 12 + today.getMonth() - birthDate.getMonth();
  let anchor = addCalendarMonths(birthDate, months);
  if (anchor.getTime() > today.getTime()) {
    months -= 1;
    anchor = addCalendarMonths(birthDate, months);
  }
  return `${months}月${Math.floor((today.getTime() - anchor.getTime()) / 86400000)}天`;
}

function formatPretermAge(birthday: string | undefined, gestationalAgeDays: number | null | undefined, now: Date): string {
  if (typeof gestationalAgeDays !== "number" || !isPretermHomeGestationalAge(gestationalAgeDays)) return "";
  const today = new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const ageDays = daysBetween(birthday, today);
  if (ageDays === null || ageDays < 0) return "";
  const pmaDays = gestationalAgeDays + ageDays;
  if (pmaDays < TERM_GESTATIONAL_AGE_DAYS) return `PMA ${Math.floor(pmaDays / 7)}周${pmaDays % 7}天`;
  const estimatedTermDate = addDays(birthday, TERM_GESTATIONAL_AGE_DAYS - gestationalAgeDays);
  const age = calendarMonthDayAge(estimatedTermDate, today);
  return age ? `纠正月龄 ${age.months}月${age.days}天` : "";
}

function breastFeedOrderText(order?: CareRecord["breastFeedOrder"]): string {
  const labels = { leftToRight: "左->右", rightToLeft: "右->左", leftOnly: "左", rightOnly: "右" };
  return order ? labels[order] || "" : "";
}

function breastFeedDetailText(record: CareRecord): string {
  const left = Number(record.breastLeftDurationMinutes || 0);
  const right = Number(record.breastRightDurationMinutes || 0);
  const total = left + right || Number(record.durationMinutes || 0);
  const order = breastFeedOrderText(record.breastFeedOrder);
  return [`总${total}分钟`, order === "左->右" ? `左${left}分钟->右${right}分钟` : order === "右->左" ? `右${right}分钟->左${left}分钟` : order === "右" ? `右${right || total}分钟` : `左${left || total}分钟`].join(" ");
}

function creatorText(record?: CareRecord | null): string {
  return record?.creatorRelationLabel || "未填写身份";
}

function sleepDetailText(record: CareRecord): string {
  if (!record.endTime) return "睡眠中";
  const minutes = Math.max(0, Number(record.durationMinutes || 0));
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return hours > 0 ? `${hours}小时${restMinutes}分钟` : `${restMinutes}分钟`;
}

function detailText(record?: CareRecord | null): string {
  if (!record) return "";
  if (record.type === "breastFeed" && !record.detailLabel) return breastFeedDetailText(record);
  if (record.type === "sleep" && !record.detailLabel) return sleepDetailText(record);
  if (record.type === "weight" && !record.detailLabel) return `${formatMeasurement(record.weightKg || 0)} kg`;
  if (record.type === "height" && !record.detailLabel) return `${formatMeasurement(record.heightCm || 0)} cm`;
  if (record.type === "headCircumference" && !record.detailLabel) return `${formatMeasurement(record.headCircumferenceCm || 0)} cm`;
  return record.detailLabel || "-";
}

function buildStateItem(label: string, record: CareRecord | null | undefined, emptyText: string): DisplayStateItem {
  return {
    label,
    timeText: record ? formatRecordRelativeTime(record) : "",
    detailText: detailText(record),
    summaryText: record ? `${formatRecordRelativeTime(record)}，${detailText(record)}` : "",
    summaryTimeText: "",
    summaryTotalText: "",
    summaryOrderText: "",
    creatorText: record ? creatorText(record) : "",
    emptyText
  };
}

function buildBreastFeedLastParts(record?: CareRecord | null) {
  if (!record) return { summaryTimeText: "", summaryTotalText: "", summaryOrderText: "", summaryText: "" };
  const parts = detailText(record).split(" ");
  const summaryTimeText = formatRecordCompactRelativeTime(record);
  const summaryTotalText = parts[0] || "";
  const summaryOrderText = parts.slice(1).join(" ");
  return { summaryTimeText, summaryTotalText, summaryOrderText, summaryText: [summaryTimeText, summaryTotalText, summaryOrderText].filter(Boolean).join(" ") };
}

function buildHomeHeader(home, now = new Date()): HomeHeaderView {
  const sanitizedHome = sanitizeHomeCurrentState(home);
  const state = sanitizedHome?.currentState || {};
  const babyName = home?.baby?.name || "宝宝";
  return {
    avatarText: babyName.slice(0, 1),
    monthAgeText: formatMonthDayAge(home?.baby?.birthday, now),
    statusText: state.awakeState === "sleeping" ? "睡眠中" : "清醒中",
    pretermAgeText: formatPretermAge(home?.baby?.birthday, home?.baby?.gestationalAgeDays, now),
    weightText: state.lastWeight ? `${formatMeasurement(state.lastWeight.weightKg || 0)}kg` : "",
    heightText: state.lastHeight ? `${formatMeasurement(state.lastHeight.heightCm || 0)}cm` : "",
    headCircumferenceText: state.lastHeadCircumference ? `${formatMeasurement(state.lastHeadCircumference.headCircumferenceCm || 0)}cm` : ""
  };
}

function buildLastRecords(home): LastRecordsView {
  const state = sanitizeHomeCurrentState(home)?.currentState || {};
  const latestSleep = selectLatestSleepRecord(state);
  return {
    breastFeed: { ...buildStateItem("亲喂", state.lastBreastFeed, "还没有亲喂记录"), ...buildBreastFeedLastParts(state.lastBreastFeed) },
    bottleFeed: buildStateItem("瓶喂", state.lastBottleFeed, "还没有瓶喂记录"),
    sleep: buildStateItem("睡眠", latestSleep, "还没有睡眠记录"),
    pee: buildStateItem("小便", state.lastPee, "还没有小便记录"),
    poop: buildStateItem("大便", state.lastPoop, "还没有大便记录")
  };
}

function recordTimestamp(record): number {
  const timestamp = new Date(record?.originalStartTime || record?.startTime || "").getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function recordIdentity(record): string {
  return String(record?.sourceRecordId || record?.id || record?._id || "");
}

function isSameRecord(left, right): boolean {
  const leftId = recordIdentity(left);
  return Boolean(leftId) && leftId === recordIdentity(right);
}

function isAtLeastAsRecent(record, current): boolean {
  return Boolean(record) && recordTimestamp(record) >= recordTimestamp(current);
}

function selectLatestSleepRecord(state, nowMs = Date.now()) {
  return [state?.latestSleep, state?.sleepingRecord, state?.lastSleep]
    .filter((record) => record && recordHasOccurred(record, nowMs))
    .reduce((latest, record) => (isAtLeastAsRecent(record, latest) ? record : latest), null);
}

const CURRENT_STATE_RECORD_KEYS = [
  "sleepingRecord",
  "latestSleep",
  "lastFeed",
  "lastBreastFeed",
  "lastBottleFeed",
  "lastSleep",
  "lastPee",
  "lastPoop",
  "lastWeight",
  "lastHeight",
  "lastHeadCircumference"
];

function latestOccurred(records, nowMs) {
  return (records || [])
    .filter((record) => record && recordHasOccurred(record, nowMs))
    .reduce((latest, record) => (isAtLeastAsRecent(record, latest) ? record : latest), null);
}

function sanitizeHomeCurrentState(home, nowMs = Date.now()) {
  if (!home?.currentState) return home;
  const originalState = home.currentState;
  const state = { ...originalState };
  let changed = false;
  for (const key of CURRENT_STATE_RECORD_KEYS) {
    if (state[key] && !recordHasOccurred(state[key], nowMs)) {
      state[key] = null;
      changed = true;
    }
  }

  const latestSleep = selectLatestSleepRecord(state, nowMs);
  if (state.latestSleep !== latestSleep) {
    state.latestSleep = latestSleep;
    changed = true;
  }
  const lastFeed = latestOccurred([state.lastBreastFeed, state.lastBottleFeed, state.lastFeed], nowMs);
  if (state.lastFeed !== lastFeed) {
    state.lastFeed = lastFeed;
    changed = true;
  }
  if (!state.sleepingRecord) {
    if (state.sleepingRecordId !== null) changed = true;
    if (state.awakeState !== "awake") changed = true;
    state.sleepingRecordId = null;
    state.awakeState = "awake";
  }
  return changed ? { ...home, currentState: state } : home;
}

function canonicalRecord(record) {
  if (record?.type !== "sleep" || !record.originalStartTime) return record;
  const sourceId = record.sourceRecordId || record.id || record._id || "";
  return {
    ...record,
    _id: sourceId || record._id,
    id: sourceId || record.id,
    startTime: record.originalStartTime,
    endTime: record.originalEndTime !== undefined ? record.originalEndTime : record.endTime,
    durationMinutes: record.originalDurationMinutes !== undefined ? record.originalDurationMinutes : record.durationMinutes
  };
}

function reconcileHomeWithRecords(home, records, nowMs = Date.now()) {
  if (!home) return home;
  const sanitizedHome = sanitizeHomeCurrentState(home, nowMs);
  if (!(records || []).length) return sanitizedHome;
  const latestById = new Map();
  for (const rawRecord of records || []) {
    if (!rawRecord || rawRecord.deletedAt) continue;
    const record = canonicalRecord(rawRecord);
    if (!recordHasOccurred(record, nowMs)) continue;
    const identity = recordIdentity(record) || `${record.type || "record"}:${record.startTime || ""}`;
    const current = latestById.get(identity);
    if (!current || recordTimestamp(record) >= recordTimestamp(current)) latestById.set(identity, record);
  }
  return Array.from(latestById.values())
    .sort((left, right) => recordTimestamp(left) - recordTimestamp(right))
    .reduce((currentHome, record) => applyRecordWriteToHome(currentHome, record, nowMs), sanitizedHome);
}

function applyRecordWriteToHome(home, record, nowMs = Date.now()) {
  if (!home || !record || record.type === "other") return home;
  const sanitizedHome = sanitizeHomeCurrentState(home, nowMs);
  if (!recordHasOccurred(record, nowMs)) return sanitizedHome;
  const state = { ...(sanitizedHome.currentState || {}) };
  const id = record.id || record._id || "";
  const withId = id && !record._id ? { ...record, _id: id } : record;
  const setLatest = (key) => {
    if (isSameRecord(withId, state[key]) || isAtLeastAsRecent(withId, state[key])) state[key] = withId;
  };

  if (record.type === "breastFeed") {
    setLatest("lastBreastFeed");
    setLatest("lastFeed");
  } else if (record.type === "bottleFeed") {
    setLatest("lastBottleFeed");
    setLatest("lastFeed");
  } else if (record.type === "diaper") {
    if (record.diaperType === "pee" || record.diaperType === "both") setLatest("lastPee");
    if (record.diaperType === "poop" || record.diaperType === "both") setLatest("lastPoop");
  } else if (record.type === "sleep") {
    setLatest("latestSleep");
    if (!record.endTime) {
      if (isSameRecord(withId, state.sleepingRecord) || isAtLeastAsRecent(withId, state.sleepingRecord)) {
        state.awakeState = "sleeping";
        state.sleepingRecordId = id;
        state.sleepingRecord = withId;
      }
    } else {
      setLatest("lastSleep");
      if (isSameRecord(withId, state.sleepingRecord)) {
        state.awakeState = "awake";
        state.sleepingRecordId = null;
        state.sleepingRecord = null;
      }
    }
  }

  return { ...sanitizedHome, currentState: state };
}

module.exports = { applyRecordWriteToHome, buildHomeHeader, buildLastRecords, reconcileHomeWithRecords, selectLatestSleepRecord };
