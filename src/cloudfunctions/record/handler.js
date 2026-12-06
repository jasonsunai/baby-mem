const { createCloudLogger } = require("./logger");

function success(data) {
  return {
    ok: true,
    data,
    error: null
  };
}

function failure(code, message, details) {
  return {
    ok: false,
    data: null,
    error: { code, message, details: details || null }
  };
}

function normalizeRecordInput(input, nowIso) {
  if (!input || !input.babySpaceId) {
    throw new Error("BABY_SPACE_ID_REQUIRED");
  }

  if (!["breastFeed", "bottleFeed", "diaper", "sleep", "weight", "height", "headCircumference", "other", "supplement"].includes(input.type)) {
    throw new Error("INVALID_RECORD_TYPE");
  }

  const base = {
    babySpaceId: input.babySpaceId,
    type: input.type,
    startTime: input.startTime || nowIso,
    endTime: input.endTime || null,
    note: String(input.note || "").trim()
  };
  validateRecordTimeRange(base.startTime, base.endTime);

  if (input.type === "other") {
    if (!base.note) throw new Error("OTHER_NOTE_REQUIRED");
    if (base.note.length > 200) throw new Error("OTHER_NOTE_TOO_LONG");
    const timestamp = new Date(base.startTime).getTime();
    if (!Number.isFinite(timestamp)) throw new Error("INVALID_RECORD_TIME");
    const notePhotoFileId = input.notePhotoFileId ?? "";
    const directory = `note-photos/${encodeURIComponent(input.babySpaceId)}/`;
    const path = typeof notePhotoFileId === "string"
      ? /^cloud:\/\/[\w.-]+\/(.+)$/.exec(notePhotoFileId)?.[1]
      : undefined;
    if (notePhotoFileId !== "" && (!path?.startsWith(directory) || !/^[\w-]+\.jpg$/.test(path.slice(directory.length)))) {
      throw new Error("INVALID_NOTE_PHOTO");
    }
    return { ...base, endTime: null, notePhotoFileId };
  }

  if (input.type === "supplement") {
    if (!["ad", "d3", "probiotic", "dha", "iron", "calcium"].includes(input.supplementType)) {
      throw new Error("INVALID_SUPPLEMENT_TYPE");
    }
    return { ...base, endTime: null, supplementType: input.supplementType };
  }

  if (input.type === "breastFeed") {
    const left = Number(input.breastLeftDurationMinutes || 0);
    const right = Number(input.breastRightDurationMinutes || 0);
    if (left <= 0 && right <= 0) {
      throw new Error("BREAST_FEED_DURATION_REQUIRED");
    }
    const order = input.breastFeedOrder || (left > 0 && right > 0 ? "leftToRight" : left > 0 ? "leftOnly" : "rightOnly");
    if (!["leftToRight", "rightToLeft", "leftOnly", "rightOnly"].includes(order)) {
      throw new Error("INVALID_BREAST_FEED_ORDER");
    }
    return {
      ...base,
      breastLeftDurationMinutes: left,
      breastRightDurationMinutes: right,
      breastFeedOrder: order,
      durationMinutes: left + right
    };
  }

  if (input.type === "bottleFeed") {
    const amountMl = Number(input.amountMl || 0);
    const feedType = input.feedType || "formula";
    if (!["formula", "breastMilk"].includes(feedType)) {
      throw new Error("INVALID_FEED_TYPE");
    }

    if (amountMl <= 0) {
      throw new Error("BOTTLE_FEED_AMOUNT_REQUIRED");
    }

    return {
      ...base,
      feedType,
      amountMl
    };
  }

  if (input.type === "diaper") {
    const diaperType = input.diaperType || "pee";
    if (!["pee", "poop", "both"].includes(diaperType)) {
      throw new Error("INVALID_DIAPER_TYPE");
    }
    const hasPee = diaperType === "pee" || diaperType === "both";
    const hasPoop = diaperType === "poop" || diaperType === "both";

    return {
      ...base,
      diaperType,
      peeCount: hasPee ? 1 : 0,
      poopCount: hasPoop ? 1 : 0,
      peeColor: hasPee ? input.peeColor || "" : "",
      poopColor: hasPoop ? input.poopColor || "" : "",
      poopTexture: hasPoop ? input.poopTexture || "" : "",
      poopPhotoFileId: hasPoop ? input.poopPhotoFileId || "" : ""
    };
  }

  if (input.type === "weight") {
    if (input.weightKg === undefined || input.weightKg === null || input.weightKg === "") {
      throw new Error("WEIGHT_KG_OUT_OF_RANGE");
    }
    const weightKg = Number(input.weightKg);
    if (!Number.isFinite(weightKg) || weightKg < 0 || weightKg > 100 || Math.abs(Math.round(weightKg * 100) - weightKg * 100) > 1e-8) {
      throw new Error("WEIGHT_KG_OUT_OF_RANGE");
    }

    return {
      ...base,
      weightKg
    };
  }

  if (input.type === "height") {
    if (input.heightCm === undefined || input.heightCm === null || input.heightCm === "") {
      throw new Error("HEIGHT_CM_OUT_OF_RANGE");
    }
    const heightCm = Number(input.heightCm);
    if (!Number.isFinite(heightCm) || heightCm < 0 || heightCm > 200 || Math.abs(Math.round(heightCm * 100) - heightCm * 100) > 1e-8) {
      throw new Error("HEIGHT_CM_OUT_OF_RANGE");
    }

    return {
      ...base,
      heightCm
    };
  }

  if (input.type === "headCircumference") {
    if (input.headCircumferenceCm === undefined || input.headCircumferenceCm === null || input.headCircumferenceCm === "") {
      throw new Error("HEAD_CIRCUMFERENCE_CM_OUT_OF_RANGE");
    }
    const headCircumferenceCm = Number(input.headCircumferenceCm);
    if (!Number.isFinite(headCircumferenceCm) || headCircumferenceCm < 0 || headCircumferenceCm > 100 || Math.abs(Math.round(headCircumferenceCm * 100) - headCircumferenceCm * 100) > 1e-8) {
      throw new Error("HEAD_CIRCUMFERENCE_CM_OUT_OF_RANGE");
    }

    return {
      ...base,
      headCircumferenceCm
    };
  }

  const sleepStartTime = input.startTime || nowIso;
  const sleepEndTime = input.endTime || null;

  return {
    ...base,
    startTime: sleepStartTime,
    endTime: sleepEndTime,
    durationMinutes: sleepEndTime ? minutesBetween(sleepStartTime, sleepEndTime) : input.durationMinutes || 0
  };
}

function validateRecordTimeRange(startTime, endTime) {
  const start = new Date(startTime || "").getTime();
  if (!Number.isFinite(start)) {
    throw new Error("INVALID_RECORD_TIME");
  }
  if (endTime === null || endTime === undefined || endTime === "") {
    return;
  }
  const end = new Date(endTime).getTime();
  if (!Number.isFinite(end)) {
    throw new Error("INVALID_RECORD_TIME");
  }
  if (end < start) {
    throw new Error("INVALID_RECORD_TIME_RANGE");
  }
}

function minutesBetween(startTime, endTime) {
  validateRecordTimeRange(startTime, endTime);
  const start = new Date(startTime).getTime();
  const end = new Date(endTime).getTime();
  return Math.max(1, Math.round((end - start) / 60000));
}

const BUSINESS_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

function businessDate(isoTime) {
  const timestamp = new Date(isoTime || "").getTime();
  if (!Number.isFinite(timestamp)) {
    return "";
  }

  return new Date(timestamp + BUSINESS_TIMEZONE_OFFSET_MS).toISOString().slice(0, 10);
}

function sameDate(isoTime, date) {
  return businessDate(isoTime) === date;
}

function dayBounds(date) {
  const start = new Date(`${date}T00:00:00.000Z`).getTime() - BUSINESS_TIMEZONE_OFFSET_MS;
  return {
    start,
    end: start + 86400000
  };
}

function rangeBounds(dateStart, dateEnd) {
  const start = dayBounds(dateStart).start;
  const end = dayBounds(dateEnd).end;
  return start <= end ? { start, end } : { start: end - 86400000, end: start + 86400000 };
}

function rangeIsoBounds(dateStart, dateEnd) {
  const bounds = rangeBounds(dateStart, dateEnd);
  return {
    rangeStartIso: new Date(bounds.start).toISOString(),
    rangeEndIso: new Date(bounds.end).toISOString()
  };
}

function dateInRange(isoTime, dateStart, dateEnd) {
  const date = businessDate(isoTime);
  return date >= dateStart && date <= dateEnd;
}

function sleepOverlapMinutes(record, date) {
  const bounds = dayBounds(date);
  return sleepOverlapMinutesInBounds(record, bounds);
}

function sleepOverlapMinutesInBounds(record, bounds) {
  const start = new Date(record.startTime).getTime();
  const end = record.endTime ? new Date(record.endTime).getTime() : Number(record.durationMinutes || 0) > 0 ? start + Number(record.durationMinutes || 0) * 60000 : start;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0;
  }

  const overlapStart = Math.max(start, bounds.start);
  const overlapEnd = Math.min(end, bounds.end);
  if (overlapEnd <= overlapStart) {
    return 0;
  }

  return Math.round((overlapEnd - overlapStart) / 60000);
}

function sleepOverlapMinutesInRange(record, dateStart, dateEnd) {
  return sleepOverlapMinutesInBounds(record, rangeBounds(dateStart, dateEnd));
}

function nextBusinessDate(date) {
  const timestamp = new Date(`${date}T00:00:00.000Z`).getTime();
  return new Date(timestamp + 86400000).toISOString().slice(0, 10);
}

function addBusinessDays(date, days) {
  const timestamp = new Date(`${date}T00:00:00.000Z`).getTime();
  return new Date(timestamp + Number(days) * 86400000).toISOString().slice(0, 10);
}

function businessDatesInRange(dateStart, dateEnd) {
  const dates = [];
  let cursor = dateStart;
  while (cursor && cursor <= dateEnd) {
    dates.push(cursor);
    cursor = nextBusinessDate(cursor);
  }
  return dates;
}

function sleepEndTime(record) {
  const start = new Date(record.startTime).getTime();
  const end = record.endTime ? new Date(record.endTime).getTime() : Number(record.durationMinutes || 0) > 0 ? start + Number(record.durationMinutes || 0) * 60000 : start;
  return Number.isFinite(end) ? end : start;
}

function sleepEndBusinessDate(record) {
  const end = sleepEndTime(record);
  return businessDate(new Date(Math.max(0, end - 1)).toISOString());
}

function isCrossDaySleep(record) {
  if (record.type !== "sleep" || !record.startTime || !record.endTime) {
    return false;
  }

  return businessDate(record.startTime) !== sleepEndBusinessDate(record);
}

function sleepSegmentCountInRange(record, dateStart, dateEnd) {
  if (record.type !== "sleep") {
    return 0;
  }

  return businessDatesInRange(dateStart, dateEnd).filter((date) => sleepOverlapMinutes(record, date) > 0).length;
}

function buildSleepDisplaySegments(record, dateStart, dateEnd) {
  if (record.type !== "sleep" || !record.endTime || !isCrossDaySleep(record)) {
    return [record];
  }

  const originalId = record._id || record.id || "";
  const originalStartTime = record.startTime;
  const originalEndTime = record.endTime;
  const originalDurationMinutes = Number(record.durationMinutes || 0);

  return businessDatesInRange(dateStart, dateEnd)
    .map((date) => {
      const bounds = dayBounds(date);
      const start = new Date(record.startTime).getTime();
      const end = sleepEndTime(record);
      const segmentStart = Math.max(start, bounds.start);
      const segmentEnd = Math.min(end, bounds.end);
      if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentEnd) || segmentEnd <= segmentStart) {
        return null;
      }

      return {
        ...record,
        id: originalId,
        displayId: `${originalId}:sleep:${date}`,
        sourceRecordId: originalId,
        startTime: new Date(segmentStart).toISOString(),
        endTime: new Date(segmentEnd).toISOString(),
        durationMinutes: Math.round((segmentEnd - segmentStart) / 60000),
        originalStartTime,
        originalEndTime,
        originalDurationMinutes,
        isSleepSegment: true,
        isCrossDaySleepSegment: true
      };
    })
    .filter(Boolean);
}

function buildDisplayRecordsForRange(records, dateStart, dateEnd) {
  return (records || []).flatMap((record) => buildSleepDisplaySegments(record, dateStart, dateEnd));
}

function emptyDailySummary() {
  return {
    feedAmountMl: 0,
    feedCount: 0,
    sleepMinutes: 0,
    sleepCount: 0,
    peeCount: 0,
    poopCount: 0
  };
}

function calculateDailySummary(records, date) {
  return calculateRangeSummary(records, date, date);
}

function calculateRangeSummary(records, dateStart, dateEnd) {
  return records
    .filter((record) => !record.deletedAt)
    .reduce((summary, record) => {
      const startedInRange = dateInRange(record.startTime, dateStart, dateEnd);

      if (startedInRange && (record.type === "breastFeed" || record.type === "bottleFeed")) {
        summary.feedCount += 1;
      }

      if (startedInRange && record.type === "bottleFeed") {
        summary.feedAmountMl += Number(record.amountMl || 0);
      }

      if (record.type === "sleep") {
        const overlapMinutes = sleepOverlapMinutesInRange(record, dateStart, dateEnd);
        if (overlapMinutes > 0) {
          summary.sleepCount += sleepSegmentCountInRange(record, dateStart, dateEnd) || 1;
          summary.sleepMinutes += overlapMinutes;
        } else if (startedInRange) {
          summary.sleepCount += 1;
        }
      }

      if (startedInRange && record.type === "diaper" && (record.diaperType === "pee" || record.diaperType === "both")) {
        summary.peeCount += 1;
      }

      if (startedInRange && record.type === "diaper" && (record.diaperType === "poop" || record.diaperType === "both")) {
        summary.poopCount += 1;
      }

      return summary;
    }, emptyDailySummary());
}

function recordVisibleOnDate(record, date) {
  return recordVisibleInRange(record, date, date);
}

function recordVisibleInRange(record, dateStart, dateEnd) {
  if (record.deletedAt) {
    return false;
  }

  if (record.type === "sleep") {
    return sleepOverlapMinutesInRange(record, dateStart, dateEnd) > 0 || dateInRange(record.startTime, dateStart, dateEnd);
  }

  return dateInRange(record.startTime, dateStart, dateEnd);
}

function sortDesc(records) {
  return records.slice().sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)));
}

function uniqueRecords(records) {
  const seen = new Set();
  return (records || []).filter((record) => {
    const key = record._id || `${record.type}-${record.startTime}-${record.createdBy || ""}`;
    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

function isCloudFileId(value) {
  return /^cloud:\/\//.test(String(value || ""));
}

function uniqueCloudFileIds(values) {
  return Array.from(new Set((values || []).filter(isCloudFileId)));
}

function displayImageUrl(value, urls) {
  const rawUrl = String(value || "");
  if (!rawUrl) {
    return "";
  }

  if (!isCloudFileId(rawUrl)) {
    return rawUrl;
  }

  return urls[rawUrl] || "";
}

function canUseRangeQuery(db) {
  return Boolean(db.command && typeof db.command.gte === "function" && typeof db.command.lt === "function");
}

const OLDER_SLEEP_LOOKBACK_MS = 48 * 60 * 60 * 1000;

function sleepLookbackStartIso(startIso) {
  const start = new Date(startIso).getTime();
  return new Date(start - OLDER_SLEEP_LOOKBACK_MS).toISOString();
}

async function fetchAllQuery(query, pageSize = 100) {
  const records = [];
  let offset = 0;
  while (true) {
    const result = await query.skip(offset).limit(pageSize).get();
    const batch = result.data || [];
    records.push(...batch);
    if (batch.length < pageSize) {
      return records;
    }
    offset += batch.length;
  }
}

async function fetchRangeCandidateRecords(db, babySpaceId, dateStart, dateEnd) {
  if (!canUseRangeQuery(db)) {
    const result = await db.collection("records").where({ babySpaceId }).get();
    return result.data || [];
  }

  const _ = db.command;
  const { rangeStartIso: startIso, rangeEndIso: endIso } = rangeIsoBounds(dateStart, dateEnd);
  const [startedInRange, olderSleeps] = await Promise.all([
    fetchAllQuery(db
      .collection("records")
      .where({
        babySpaceId,
        deletedAt: null,
        startTime: _.gte(startIso).and(_.lt(endIso))
      })),
    fetchOlderSleepCandidateRecords(db, babySpaceId, startIso)
  ]);

  return uniqueRecords([...(startedInRange || []), ...(olderSleeps || [])]);
}

async function fetchOlderSleepCandidateRecords(db, babySpaceId, startIso) {
  const _ = db.command;
  const lookbackStartIso = sleepLookbackStartIso(startIso);
  const [recentOlderSleeps, openSleeps] = await Promise.all([
    fetchAllQuery(db
      .collection("records")
      .where({
        babySpaceId,
        type: "sleep",
        deletedAt: null,
        startTime: _.gte(lookbackStartIso).and(_.lt(startIso))
      })),
    fetchAllQuery(db
      .collection("records")
      .where({
        babySpaceId,
        type: "sleep",
        deletedAt: null,
        startTime: _.lt(startIso),
        endTime: null
      }))
  ]);

  return uniqueRecords([...(recentOlderSleeps || []), ...(openSleeps || [])]);
}

function canManageRecord(member, record, userId) {
  return member.role === "admin" || record.createdBy === userId;
}

const RECORD_TYPE_LABELS = {
  breastFeed: "亲喂",
  bottleFeed: "瓶喂",
  diaper: "尿片",
  sleep: "睡眠",
  weight: "体重",
  height: "身高",
  headCircumference: "头围",
  other: "简记",
  supplement: "补剂"
};

const SUPPLEMENT_TYPE_LABELS = {
  ad: "AD",
  d3: "D3",
  probiotic: "益生菌",
  dha: "DHA",
  iron: "铁剂",
  calcium: "钙"
};

const FEED_TYPE_LABELS = {
  formula: "配方奶",
  breastMilk: "母乳"
};

const DIAPER_TYPE_LABELS = {
  pee: "尿尿",
  poop: "便便",
  both: "尿便"
};

const RELATION_LABELS = {
  father: "爸爸",
  mother: "妈妈",
  grandpa: "爷爷",
  grandma: "奶奶",
  maternalGrandma: "姥姥",
  maternalGrandpa: "姥爷",
  nanny: "姨姨"
};

function formatDurationText(minutes) {
  const safeMinutes = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(safeMinutes / 60);
  const restMinutes = safeMinutes % 60;
  return hours > 0 ? `${hours}小时${restMinutes}分钟` : `${restMinutes}分钟`;
}

function formatRecordDetail(record) {
  if (record.type === "breastFeed") {
    const totalMinutes = Number(record.breastLeftDurationMinutes || 0) + Number(record.breastRightDurationMinutes || 0) || Number(record.durationMinutes || 0);
    const leftMinutes = Number(record.breastLeftDurationMinutes || 0);
    const rightMinutes = Number(record.breastRightDurationMinutes || 0);
    if (record.breastFeedOrder === "rightToLeft") {
      return `总${totalMinutes}分钟 右${rightMinutes}分钟->左${leftMinutes}分钟`;
    }
    if (record.breastFeedOrder === "rightOnly") {
      return `总${totalMinutes}分钟 右${rightMinutes || totalMinutes}分钟`;
    }
    if (record.breastFeedOrder === "leftOnly") {
      return `总${totalMinutes}分钟 左${leftMinutes || totalMinutes}分钟`;
    }
    if (leftMinutes > 0 && rightMinutes > 0) {
      return `总${totalMinutes}分钟 左${leftMinutes}分钟->右${rightMinutes}分钟`;
    }
    if (rightMinutes > 0) {
      return `总${totalMinutes}分钟 右${rightMinutes}分钟`;
    }
    return `总${totalMinutes}分钟 左${leftMinutes || totalMinutes}分钟`;
  }

  if (record.type === "bottleFeed") {
    return `${FEED_TYPE_LABELS[record.feedType] || "奶"} ${Number(record.amountMl || 0)} ml`;
  }

  if (record.type === "diaper") {
    const parts = [DIAPER_TYPE_LABELS[record.diaperType] || "尿片"];
    const hasPee = record.diaperType === "pee" || record.diaperType === "both";
    const hasPoop = record.diaperType === "poop" || record.diaperType === "both";
    if (hasPee && record.peeColor) {
      parts.push(`小便${record.peeColor}`);
    }
    if (hasPoop && record.poopColor) {
      parts.push(`大便${record.poopColor}`);
    }
    if (hasPoop && record.poopTexture) {
      parts.push(record.poopTexture);
    }
    return parts.join(" · ");
  }

  if (record.type === "sleep") {
    if (!record.endTime) {
      return "睡眠中";
    }

    const detail = formatDurationText(record.durationMinutes);
    if (record.isCrossDaySleepSegment) {
      const continuousDuration = formatDurationText(record.originalDurationMinutes || record.durationMinutes);
      return `${detail} · 跨天 · 连续时长 ${continuousDuration}`;
    }
    return detail;
  }

  if (record.type === "weight") {
    return `${Math.round(Number(record.weightKg || 0) * 100) / 100} kg`;
  }

  if (record.type === "height") {
    return `${Number(record.heightCm || 0)} cm`;
  }

  if (record.type === "headCircumference") {
    return `${Number(record.headCircumferenceCm || 0)} cm`;
  }

  if (record.type === "other") {
    return record.note || "-";
  }

  if (record.type === "supplement") {
    return SUPPLEMENT_TYPE_LABELS[record.supplementType] || "补剂";
  }

  return record.note || "-";
}

function formatRecords(records, members) {
  const memberByUserId = new Map((members || []).map((member) => [member.userId, member]));

  return records.map((record) => {
    const creatorMember = memberByUserId.get(record.createdBy);
    const relation = creatorMember && creatorMember.relation;

    return {
      ...record,
      typeLabel: RECORD_TYPE_LABELS[record.type] || record.type,
      detailLabel: formatRecordDetail(record),
      creatorRelation: relation || "",
      creatorRelationLabel: RELATION_LABELS[relation] || "未填写身份"
    };
  });
}

function formatCreatedRecord(record) {
  return formatRecords([record], [])[0];
}

function createMain(deps) {
  const db = deps.db;
  const getWXContext = deps.getWXContext;
  const now = deps.now || (() => new Date().toISOString());
  const getTempFileUrls = deps.getTempFileUrls || (async () => ({}));
  const log = createCloudLogger("cloud.record", Boolean(deps.enableLogs));
  let coldStartPending = true;

  async function applyRecordPhotoUrls(records) {
    const fileIds = uniqueCloudFileIds(records.flatMap((record) => [record.poopPhotoFileId, record.notePhotoFileId]));
    const batches = [];
    for (let index = 0; index < fileIds.length; index += 50) {
      batches.push(fileIds.slice(index, index + 50));
    }
    const urlMaps = await Promise.all(batches.map(async (batch) => {
      try {
        return await getTempFileUrls(batch);
      } catch (error) {
        log.warn("record.photoUrls.failed", "record photo URL lookup failed", { count: batch.length, error });
        return {};
      }
    }));
    const urls = Object.assign({}, ...urlMaps);
    return records.map((record) => ({
      ...record,
      poopPhotoUrl: displayImageUrl(record.poopPhotoFileId, urls),
      ...(record.notePhotoFileId ? { notePhotoUrl: urls[record.notePhotoFileId] || "" } : {})
    }));
  }

  async function resolveCurrentUser() {
    const wxContext = getWXContext();
    const openid = wxContext.OPENID;
    if (!openid) {
      throw new Error("OPENID_NOT_FOUND");
    }

    const result = await db.collection("users").where({ openid }).limit(1).get();
    if (!result.data || !result.data[0]) {
      throw new Error("USER_NOT_FOUND");
    }

    return result.data[0];
  }

  async function assertActiveMember(userId, babySpaceId) {
    const result = await db
      .collection("members")
      .where({ userId, babySpaceId, status: "active" })
      .limit(1)
      .get();

    if (!result.data || !result.data[0]) {
      throw new Error("PERMISSION_DENIED");
    }

    return result.data[0];
  }

  async function getRecord(recordId, babySpaceId) {
    const result = await db.collection("records").where({ _id: recordId, babySpaceId, deletedAt: null }).limit(1).get();
    const record = result.data && result.data[0];
    if (!record) {
      throw new Error("RECORD_NOT_FOUND");
    }

    return record;
  }

  async function assertNoOpenSleep(babySpaceId) {
    const result = await db.collection("records").where({ babySpaceId, type: "sleep", endTime: null, deletedAt: null }).limit(1).get();
    const openSleep = result.data && result.data[0];
    if (openSleep) {
      const error = new Error("SLEEP_ALREADY_OPEN");
      error.details = { recordId: openSleep._id, startTime: openSleep.startTime };
      throw error;
    }
  }

  async function createRecord(input, currentUser) {
    const timestamp = now();
    const record = {
      ...normalizeRecordInput(input, timestamp),
      createdBy: currentUser._id,
      updatedBy: currentUser._id,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null
    };

    await assertActiveMember(currentUser._id, record.babySpaceId);

    if (record.type === "sleep" && record.endTime === null) {
      await assertNoOpenSleep(record.babySpaceId);
    }

    const created = await db.collection("records").add({ data: record });
    return formatCreatedRecord({ id: created._id, ...record });
  }

  async function endSleep(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    const memberCheckStartedAt = Date.now();
    await assertActiveMember(currentUser._id, babySpaceId);
    const memberCheckMs = Date.now() - memberCheckStartedAt;

    const dbQueryStartedAt = Date.now();
    const query = input.recordId
      ? { _id: input.recordId, babySpaceId, type: "sleep", endTime: null, deletedAt: null }
      : { babySpaceId, type: "sleep", endTime: null, deletedAt: null };
    const result = await db.collection("records").where(query).limit(1).get();
    const record = result.data && result.data[0];
    if (!record) {
      throw new Error("OPEN_SLEEP_NOT_FOUND");
    }
    const dbQueryMs = Date.now() - dbQueryStartedAt;

    const timestamp = now();
    const endTime = input.endTime || timestamp;
    const patch = {
      endTime,
      durationMinutes: minutesBetween(record.startTime, endTime),
      updatedBy: currentUser._id,
      updatedAt: timestamp
    };

    const updateStartedAt = Date.now();
    await db.collection("records").where({ _id: record._id }).update({ data: patch });
    const updateMs = Date.now() - updateStartedAt;

    return {
      ...record,
      ...patch,
      _timing: { memberCheckMs, dbQueryMs, updateMs }
    };
  }

  async function listByDate(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    const date = input.date;
    const dateStart = input.dateStart || date;
    const dateEnd = input.dateEnd || dateStart;
    const filterType = input.filterType || "all";
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    if (!dateStart || !dateEnd) {
      throw new Error("DATE_REQUIRED");
    }
    const rangeDebug = rangeIsoBounds(dateStart, dateEnd);

    const memberCheckStartedAt = Date.now();
    await assertActiveMember(currentUser._id, babySpaceId);
    const memberCheckMs = Date.now() - memberCheckStartedAt;

    const dbQueryStartedAt = Date.now();
    const [memberResult, allRecords] = await Promise.all([
      input.membersSnapshot ? Promise.resolve({ data: null }) : db.collection("members").where({ babySpaceId }).get(),
      fetchRangeCandidateRecords(db, babySpaceId, dateStart, dateEnd)
    ]);
    const dbQueryMs = Date.now() - dbQueryStartedAt;
    const members = input.membersSnapshot || memberResult.data || [];

    const formatStartedAt = Date.now();
    const visibleRecords = allRecords.filter((record) => {
      if (!recordVisibleInRange(record, dateStart, dateEnd)) {
        return false;
      }

      return filterType === "all" || record.type === filterType;
    });
    const records = sortDesc(
      buildDisplayRecordsForRange(visibleRecords, dateStart, dateEnd)
    );
    const formatMs = Date.now() - formatStartedAt;

    const tempUrlStartedAt = Date.now();
    const recordsWithPhotos = await applyRecordPhotoUrls(formatRecords(records, members));
    const tempUrlMs = Date.now() - tempUrlStartedAt;

    const result = {
      date: dateEnd,
      dateStart,
      dateEnd,
      filterType,
      timezoneOffsetMinutes: BUSINESS_TIMEZONE_OFFSET_MS / 60000,
      ...rangeDebug,
      dailySummary: calculateRangeSummary(allRecords, dateStart, dateEnd),
      records: recordsWithPhotos,
      _timing: { memberCheckMs, dbQueryMs, formatMs, tempUrlMs }
    };
    return result;
  }

  async function listHistory(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    const beforeDate = String(input.beforeDate || "");
    const dayWindow = Number(input.dayWindow);
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(beforeDate)) {
      throw new Error("DATE_REQUIRED");
    }
    if (dayWindow !== 7) {
      throw new Error("INVALID_DAY_WINDOW");
    }

    const memberCheckStartedAt = Date.now();
    await assertActiveMember(currentUser._id, babySpaceId);
    const memberCheckMs = Date.now() - memberCheckStartedAt;
    const _ = db.command;
    const beforeIso = rangeIsoBounds(beforeDate, beforeDate).rangeStartIso;
    const anchorStartedAt = Date.now();
    const anchorResult = await db
      .collection("records")
      .where({ babySpaceId, deletedAt: null, startTime: _.lt(beforeIso) })
      .orderBy("startTime", "desc")
      .limit(1)
      .get();
    const anchor = anchorResult.data && anchorResult.data[0];
    const anchorMs = Date.now() - anchorStartedAt;
    if (!anchor) {
      return {
        beforeDate,
        dateStart: beforeDate,
        dateEnd: beforeDate,
        nextBeforeDate: beforeDate,
        hasMore: false,
        timezoneOffsetMinutes: 480,
        records: [],
        _timing: { memberCheckMs, anchorMs, dbQueryMs: 0, formatMs: 0, tempUrlMs: 0 }
      };
    }

    const dateEnd = businessDate(anchor.startTime);
    const dateStart = addBusinessDays(dateEnd, -6);
    const earlierIso = rangeIsoBounds(dateStart, dateStart).rangeStartIso;
    const dbQueryStartedAt = Date.now();
    const [memberResult, allRecords, earlierResult] = await Promise.all([
      input.membersSnapshot ? Promise.resolve({ data: null }) : db.collection("members").where({ babySpaceId }).get(),
      fetchRangeCandidateRecords(db, babySpaceId, dateStart, dateEnd),
      db
        .collection("records")
        .where({ babySpaceId, deletedAt: null, startTime: _.lt(earlierIso) })
        .orderBy("startTime", "desc")
        .limit(1)
        .get()
    ]);
    const dbQueryMs = Date.now() - dbQueryStartedAt;
    const members = input.membersSnapshot || memberResult.data || [];
    const formatStartedAt = Date.now();
    const visible = allRecords.filter((record) => recordVisibleInRange(record, dateStart, dateEnd));
    const displayRecords = sortDesc(buildDisplayRecordsForRange(visible, dateStart, dateEnd));
    const formatted = formatRecords(displayRecords, members);
    const formatMs = Date.now() - formatStartedAt;
    const tempUrlStartedAt = Date.now();
    const recordsWithPhotos = await applyRecordPhotoUrls(formatted);
    const tempUrlMs = Date.now() - tempUrlStartedAt;
    return {
      beforeDate,
      dateStart,
      dateEnd,
      nextBeforeDate: dateStart,
      hasMore: Boolean(earlierResult.data && earlierResult.data[0]),
      timezoneOffsetMinutes: 480,
      records: recordsWithPhotos,
      _timing: { memberCheckMs, anchorMs, dbQueryMs, formatMs, tempUrlMs }
    };
  }

  async function listGrowth(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    const memberCheckStartedAt = Date.now();
    await assertActiveMember(currentUser._id, babySpaceId);
    const memberCheckMs = Date.now() - memberCheckStartedAt;
    const growthTypes = ["weight", "height", "headCircumference"];
    const canFilterTypes = db.command && typeof db.command.in === "function";
    const where = canFilterTypes
      ? { babySpaceId, deletedAt: null, type: db.command.in(growthTypes) }
      : { babySpaceId, deletedAt: null };
    const dbQueryStartedAt = Date.now();
    const [allRecords, memberResult] = await Promise.all([
      fetchAllQuery(db.collection("records").where(where)),
      input.membersSnapshot ? Promise.resolve({ data: null }) : db.collection("members").where({ babySpaceId }).get()
    ]);
    const dbQueryMs = Date.now() - dbQueryStartedAt;
    const members = input.membersSnapshot || memberResult.data || [];
    const memberByUserId = new Map((members || []).map((member) => [member.userId, member]));
    const records = allRecords
      .filter((record) => !record.deletedAt && growthTypes.includes(record.type))
      .sort((left, right) => String(left.startTime || "").localeCompare(String(right.startTime || "")))
      .map((record) => ({
        creatorRelationLabel: RELATION_LABELS[(memberByUserId.get(record.createdBy) || {}).relation] || "未填写身份",
        id: record._id || record.id || "",
        _id: record._id,
        babySpaceId: record.babySpaceId,
        type: record.type,
        startTime: record.startTime,
        weightKg: record.weightKg,
        heightCm: record.heightCm,
        headCircumferenceCm: record.headCircumferenceCm
      }));

    return { records, _timing: { memberCheckMs, dbQueryMs } };
  }

  async function updateRecord(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    const recordId = input.recordId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    if (!recordId) {
      throw new Error("RECORD_ID_REQUIRED");
    }

    const member = await assertActiveMember(currentUser._id, babySpaceId);
    const existing = await getRecord(recordId, babySpaceId);
    if (!canManageRecord(member, existing, currentUser._id)) {
      throw new Error("PERMISSION_DENIED");
    }

    const timestamp = now();
    const normalized = normalizeRecordInput(
      {
        ...existing,
        ...(input.patch || {}),
        babySpaceId,
        type: existing.type
      },
      existing.startTime
    );
    const patch = {
      ...normalized,
      updatedBy: currentUser._id,
      updatedAt: timestamp,
      deletedAt: null
    };

    if (patch.type === "sleep" && patch.startTime && patch.endTime) {
      patch.durationMinutes = minutesBetween(patch.startTime, patch.endTime);
    }

    await db.collection("records").where({ _id: recordId }).update({ data: patch });

    return {
      ...existing,
      ...patch
    };
  }

  async function deleteRecord(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    const recordId = input.recordId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    if (!recordId) {
      throw new Error("RECORD_ID_REQUIRED");
    }

    const member = await assertActiveMember(currentUser._id, babySpaceId);
    const existing = await getRecord(recordId, babySpaceId);
    if (!canManageRecord(member, existing, currentUser._id)) {
      throw new Error("PERMISSION_DENIED");
    }

    const patch = {
      deletedAt: now(),
      updatedBy: currentUser._id,
      updatedAt: now()
    };

    await db.collection("records").where({ _id: recordId }).update({ data: patch });

    return {
      ...existing,
      ...patch
    };
  }

  return async function main(event = {}) {
    const action = event.action || "ping";
    const startedAt = Date.now();
    const coldStart = coldStartPending;
    coldStartPending = false;
    try {
      if (action === "ping") {
        log.info("record.ping", "record ping", { durationMs: Date.now() - startedAt });
        return success({ functionName: "record", action });
      }

      const input = event.input || event.data || {};
      log.info(`record.${action}.start`, "record action start", {
        action,
        babySpaceId: input.babySpaceId,
        recordId: input.recordId,
        type: input.type,
        beforeDate: input.beforeDate,
        dayWindow: input.dayWindow,
        memberCount: Array.isArray(input.membersSnapshot) ? input.membersSnapshot.length : 0
      });
      const userResolveStartedAt = Date.now();
      const currentUser = await resolveCurrentUser();
      const userResolveMs = Date.now() - userResolveStartedAt;

      if (action === "create") {
        const record = await createRecord(input, currentUser);
        log.info("record.create.ok", "record create ok", { userId: currentUser._id, babySpaceId: record.babySpaceId, recordId: record.id || record._id, type: record.type, durationMs: Date.now() - startedAt });
        return success({ record });
      }

      if (action === "endSleep") {
        const record = await endSleep(input, currentUser);
        log.info("record.endSleep.ok", "record endSleep ok", { userId: currentUser._id, babySpaceId: record.babySpaceId, recordId: record.id || record._id, durationMinutes: record.durationMinutes, timing: record._timing, durationMs: Date.now() - startedAt });
        const { _timing: endSleepTiming, ...endSleepRecord } = record;
        return success({ record: endSleepRecord });
      }

      if (action === "listByDate") {
        const result = await listByDate(input, currentUser);
        const { memberCheckMs, dbQueryMs, formatMs, tempUrlMs } = result._timing;
        log.info("record.listByDate.ok", "record listByDate ok", {
          userId: currentUser._id,
          babySpaceId: input.babySpaceId,
          dateStart: result.dateStart,
          dateEnd: result.dateEnd,
          filterType: result.filterType,
          timezoneOffsetMinutes: result.timezoneOffsetMinutes,
          rangeStartIso: result.rangeStartIso,
          rangeEndIso: result.rangeEndIso,
          count: result.records.length,
          timing: result._timing,
          coldStart,
          userResolveMs,
          memberCheckMs,
          dbQueryMs,
          formatMs,
          tempUrlMs,
          durationMs: Date.now() - startedAt
        });
        const { _timing: listByDateTiming, ...listByDateResult } = result;
        return success(listByDateResult);
      }

      if (action === "listHistory") {
        const result = await listHistory(input, currentUser);
        log.info("record.listHistory.ok", "record listHistory ok", {
          userId: currentUser._id,
          babySpaceId: input.babySpaceId,
          beforeDate: input.beforeDate,
          dateStart: result.dateStart,
          dateEnd: result.dateEnd,
          count: result.records.length,
          hasMore: result.hasMore,
          timing: result._timing,
          durationMs: Date.now() - startedAt
        });
        const { _timing: listHistoryTiming, ...listHistoryResult } = result;
        return success(listHistoryResult);
      }

      if (action === "listGrowth") {
        const result = await listGrowth(input, currentUser);
        log.info("record.listGrowth.ok", "record listGrowth ok", {
          userId: currentUser._id,
          babySpaceId: input.babySpaceId,
          count: result.records.length,
          timing: result._timing,
          durationMs: Date.now() - startedAt
        });
        const { _timing: listGrowthTiming, ...listGrowthResult } = result;
        return success(listGrowthResult);
      }

      if (action === "update") {
        const record = await updateRecord(input, currentUser);
        log.info("record.update.ok", "record update ok", { userId: currentUser._id, babySpaceId: input.babySpaceId, recordId: input.recordId, type: record.type, durationMs: Date.now() - startedAt });
        return success({ record });
      }

      if (action === "delete") {
        const record = await deleteRecord(input, currentUser);
        log.warn("record.delete.ok", "record delete ok", { userId: currentUser._id, babySpaceId: input.babySpaceId, recordId: input.recordId, type: record.type, durationMs: Date.now() - startedAt });
        return success({ record });
      }

      log.warn("record.unknown", "unknown record action", { action, durationMs: Date.now() - startedAt });
      return failure("UNKNOWN_ACTION", `Unsupported record action: ${action}`);
    } catch (error) {
      log.error(`record.${action}.failed`, "record action failed", { action, durationMs: Date.now() - startedAt, error });
      const details = error.message === "SLEEP_ALREADY_OPEN" ? error.details : null;
      return failure(error.message || "INTERNAL_ERROR", "record action failed", details);
    }
  };
}


module.exports = { createMain };
