const { createCloudLogger } = require("./logger");

const RECENT_RECORD_LIMIT = 50;
const BUSINESS_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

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

function calculateDayAge(birthday, today) {
  if (!birthday) {
    return null;
  }

  const start = new Date(`${birthday}T00:00:00.000Z`);
  const end = new Date(`${today}T00:00:00.000Z`);
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 86400000) + 1);
}

function emptyTodaySummary() {
  return {
    feedAmountMl: 0,
    feedCount: 0,
    sleepMinutes: 0,
    sleepCount: 0,
    peeCount: 0,
    poopCount: 0
  };
}

function emptyTodayCareSummary() {
  return {
    breastFeedCount: 0,
    breastFeedMinutes: 0,
    bottleFeedCount: 0,
    bottleAmountMl: 0,
    sleepMinutes: 0,
    sleepCount: 0,
    peeCount: 0,
    poopCount: 0
  };
}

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

function sleepOverlapMinutes(record, date) {
  const bounds = dayBounds(date);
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

function sortDesc(records) {
  return records.slice().sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)));
}

function recordHasOccurred(record, nowIso) {
  const now = new Date(nowIso).getTime();
  const start = new Date(record && record.startTime || "").getTime();
  if (!Number.isFinite(now) || !Number.isFinite(start) || start > now) {
    return false;
  }
  if (record.endTime === null || record.endTime === undefined || record.endTime === "") {
    return true;
  }
  const end = new Date(record.endTime).getTime();
  return Number.isFinite(end) && end >= start && end <= now;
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

function displayGestationalAgeDays(babySpace) {
  const days = Number(babySpace && babySpace.gestationalAgeDays);
  return Number.isInteger(days) && days >= 28 * 7 && days <= 42 * 7 + 6 ? days : null;
}

function collectPoopPhotoFileIds(records) {
  return uniqueCloudFileIds((records || []).map((record) => record.poopPhotoFileId || ""));
}

function applyPoopPhotoUrls(records, urls) {
  return (records || []).map((record) => ({
    ...record,
    poopPhotoUrl: displayImageUrl(record.poopPhotoFileId, urls)
  }));
}

function canUseOptimizedQueries(db) {
  return Boolean(
    db.command &&
      typeof db.command.gte === "function" &&
      typeof db.command.lt === "function" &&
      typeof db.command.in === "function" &&
      typeof db.command.neq === "function"
  );
}

const OLDER_SLEEP_LOOKBACK_MS = 48 * 60 * 60 * 1000;

function sleepLookbackStartIso(startIso) {
  const start = new Date(startIso).getTime();
  return new Date(start - OLDER_SLEEP_LOOKBACK_MS).toISOString();
}

async function fetchRangeCandidateRecords(db, babySpaceId, date) {
  if (!canUseOptimizedQueries(db)) {
    return null;
  }

  const _ = db.command;
  const bounds = dayBounds(date);
  const startIso = new Date(bounds.start).toISOString();
  const endIso = new Date(bounds.end).toISOString();
  const [startedToday, olderSleeps] = await Promise.all([
    db
      .collection("records")
      .where({
        babySpaceId,
        deletedAt: null,
        startTime: _.gte(startIso).and(_.lt(endIso))
      })
      .get(),
    fetchOlderSleepCandidateRecords(db, babySpaceId, startIso)
  ]);

  return uniqueRecords([...(startedToday.data || []), ...(olderSleeps || [])]);
}

async function fetchOlderSleepCandidateRecords(db, babySpaceId, startIso) {
  const _ = db.command;
  const lookbackStartIso = sleepLookbackStartIso(startIso);
  const [recentOlderSleeps, openSleeps] = await Promise.all([
    db
      .collection("records")
      .where({
        babySpaceId,
        type: "sleep",
        deletedAt: null,
        startTime: _.gte(lookbackStartIso).and(_.lt(startIso))
      })
      .get(),
    db
      .collection("records")
      .where({
        babySpaceId,
        type: "sleep",
        deletedAt: null,
        startTime: _.lt(startIso),
        endTime: null
      })
      .get()
  ]);

  return uniqueRecords([...(recentOlderSleeps.data || []), ...(openSleeps.data || [])]);
}

async function fetchRecentStateRecords(db, babySpaceId) {
  const query = db.collection("records").where({ babySpaceId, deletedAt: null });
  if (typeof query.orderBy !== "function") {
    return null;
  }

  const result = await query.orderBy("startTime", "desc").limit(RECENT_RECORD_LIMIT).get();
  return result.data || [];
}

function hasStateRecord(records, key, nowIso) {
  return (records || []).some((record) => {
    if (!recordHasOccurred(record, nowIso)) return false;
    if (["breastFeed", "bottleFeed", "weight", "height", "headCircumference"].includes(key)) return record.type === key;
    if (key === "sleep") return record.type === "sleep" && Boolean(record.endTime);
    if (key === "pee") return record.type === "diaper" && (record.diaperType === "pee" || record.diaperType === "both" || Number(record.peeCount || 0) > 0);
    if (key === "poop") return record.type === "diaper" && (record.diaperType === "poop" || record.diaperType === "both" || Number(record.poopCount || 0) > 0);
    return false;
  });
}

async function fetchLatestStateRecords(db, babySpaceId, recentRecords = [], nowIso) {
  const _ = db.command;
  const queryDefinitions = [
    ["breastFeed", () => ({ type: "breastFeed" })],
    ["bottleFeed", () => ({ type: "bottleFeed" })],
    ["sleep", () => ({ type: "sleep", endTime: _.neq(null) })],
    ["pee", () => ({ type: "diaper", diaperType: _.in(["pee", "both"]) })],
    ["peeLegacy", () => ({ type: "diaper", peeCount: 1 })],
    ["poop", () => ({ type: "diaper", diaperType: _.in(["poop", "both"]) })],
    ["poopLegacy", () => ({ type: "diaper", poopCount: 1 })],
    ["weight", () => ({ type: "weight" })],
    ["height", () => ({ type: "height" })],
    ["headCircumference", () => ({ type: "headCircumference" })]
  ];
  const missing = queryDefinitions.filter(([key]) => !hasStateRecord(recentRecords, key.replace(/Legacy$/, ""), nowIso));
  const results = await Promise.allSettled(missing.map(([, buildWhere]) =>
    db.collection("records")
      .where({ babySpaceId, deletedAt: null, ...buildWhere() })
      .orderBy("startTime", "desc")
      .limit(RECENT_RECORD_LIMIT)
      .get()
  ));
  return {
    records: uniqueRecords(results.filter((result) => result.status === "fulfilled").flatMap((result) => result.value.data || []).filter((record) => recordHasOccurred(record, nowIso))),
    failedCount: results.filter((result) => result.status === "rejected").length
  };
}

async function fetchAllQuery(query, pageSize = 100) {
  if (typeof query.skip !== "function") {
    const result = await query.get();
    return result.data || [];
  }

  const records = [];
  let offset = 0;
  while (true) {
    const result = await query.skip(offset).limit(pageSize).get();
    const batch = result.data || [];
    records.push(...batch);
    if (batch.length < pageSize) return records;
    offset += batch.length;
  }
}

async function fetchAllHomeRecords(db, babySpaceId) {
  const records = await fetchAllQuery(db.collection("records").where({ babySpaceId }));
  return {
    summaryRecords: records,
    stateRecords: records,
    recentRecords: sortDesc(records.filter((record) => !record.deletedAt)),
    partialState: false
  };
}

async function fetchOptimizedHomeRecords(db, babySpaceId, date, nowIso) {
  const [summaryRecords, recentStateRecords] = await Promise.all([
    fetchRangeCandidateRecords(db, babySpaceId, date),
    fetchRecentStateRecords(db, babySpaceId)
  ]);
  if (!summaryRecords || !recentStateRecords) return null;

  const latestState = await fetchLatestStateRecords(db, babySpaceId, recentStateRecords, nowIso);
  const recentRecords = sortDesc(recentStateRecords.filter((record) => !record.deletedAt));
  return {
    summaryRecords,
    stateRecords: uniqueRecords([...summaryRecords, ...recentStateRecords, ...latestState.records]),
    recentRecords,
    partialState: latestState.failedCount > 0
  };
}

async function fetchHomeRecords(db, babySpaceId, date, nowIso) {
  if (!canUseOptimizedQueries(db)) {
    return fetchAllHomeRecords(db, babySpaceId);
  }

  try {
    return (await fetchOptimizedHomeRecords(db, babySpaceId, date, nowIso)) || fetchAllHomeRecords(db, babySpaceId);
  } catch (_) {
    return fetchAllHomeRecords(db, babySpaceId);
  }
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
    return record.endTime ? formatDurationText(record.durationMinutes) : "睡眠中";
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

function calculateTodaySummary(records, date) {
  return records
    .filter((record) => !record.deletedAt)
    .reduce((summary, record) => {
      const startedToday = sameDate(record.startTime, date);

      if (startedToday && (record.type === "breastFeed" || record.type === "bottleFeed")) {
        summary.feedCount += 1;
      }

      if (startedToday && record.type === "bottleFeed") {
        summary.feedAmountMl += Number(record.amountMl || 0);
      }

      if (record.type === "sleep") {
        const overlapMinutes = sleepOverlapMinutes(record, date);
        if (overlapMinutes > 0) {
          summary.sleepCount += 1;
          summary.sleepMinutes += overlapMinutes;
        } else if (startedToday) {
          summary.sleepCount += 1;
        }
      }

      if (startedToday && record.type === "diaper" && (record.diaperType === "pee" || record.diaperType === "both")) {
        summary.peeCount += 1;
      }

      if (startedToday && record.type === "diaper" && (record.diaperType === "poop" || record.diaperType === "both")) {
        summary.poopCount += 1;
      }

      return summary;
    }, emptyTodaySummary());
}

function breastDurationMinutes(record) {
  const sideMinutes = Number(record.breastLeftDurationMinutes || 0) + Number(record.breastRightDurationMinutes || 0);
  return sideMinutes > 0 ? sideMinutes : Number(record.durationMinutes || 0);
}

function calculateTodayCareSummary(records, date) {
  return records
    .filter((record) => !record.deletedAt)
    .reduce((summary, record) => {
      const startedToday = sameDate(record.startTime, date);

      if (startedToday && record.type === "breastFeed") {
        summary.breastFeedCount += 1;
        summary.breastFeedMinutes += breastDurationMinutes(record);
      }

      if (startedToday && record.type === "bottleFeed") {
        summary.bottleFeedCount += 1;
        summary.bottleAmountMl += Number(record.amountMl || 0);
      }

      if (record.type === "sleep") {
        const overlapMinutes = sleepOverlapMinutes(record, date);
        if (overlapMinutes > 0) {
          summary.sleepCount += 1;
          summary.sleepMinutes += overlapMinutes;
        } else if (startedToday) {
          summary.sleepCount += 1;
        }
      }

      if (startedToday && record.type === "diaper" && (record.diaperType === "pee" || record.diaperType === "both")) {
        summary.peeCount += 1;
      }

      if (startedToday && record.type === "diaper" && (record.diaperType === "poop" || record.diaperType === "both")) {
        summary.poopCount += 1;
      }

      return summary;
    }, emptyTodayCareSummary());
}

function pickLast(records, predicate) {
  return sortDesc(records.filter((record) => !record.deletedAt && predicate(record)))[0] || null;
}

function calculateCurrentState(records) {
  const activeRecords = records.filter((record) => !record.deletedAt);
  const sleepingRecord = activeRecords.find((record) => record.type === "sleep" && record.endTime === null);

  return {
    awakeState: sleepingRecord ? "sleeping" : "awake",
    sleepingRecordId: sleepingRecord ? sleepingRecord._id : null,
    sleepingRecord: sleepingRecord || null,
    lastFeed: pickLast(activeRecords, (record) => record.type === "breastFeed" || record.type === "bottleFeed"),
    lastBreastFeed: pickLast(activeRecords, (record) => record.type === "breastFeed"),
    lastBottleFeed: pickLast(activeRecords, (record) => record.type === "bottleFeed"),
    latestSleep: pickLast(activeRecords, (record) => record.type === "sleep"),
    lastSleep: pickLast(activeRecords, (record) => record.type === "sleep" && Boolean(record.endTime)),
    lastPee: pickLast(
      activeRecords,
      (record) => record.type === "diaper" && (Number(record.peeCount || 0) > 0 || record.diaperType === "pee" || record.diaperType === "both")
    ),
    lastPoop: pickLast(
      activeRecords,
      (record) => record.type === "diaper" && (Number(record.poopCount || 0) > 0 || record.diaperType === "poop" || record.diaperType === "both")
    ),
    lastWeight: pickLast(activeRecords, (record) => record.type === "weight"),
    lastHeight: pickLast(activeRecords, (record) => record.type === "height"),
    lastHeadCircumference: pickLast(activeRecords, (record) => record.type === "headCircumference")
  };
}

function createMain(deps) {
  const db = deps.db;
  const getWXContext = deps.getWXContext;
  const today = deps.today || (() => businessDate(new Date().toISOString()));
  const now = deps.now || (() => new Date().toISOString());
  const getTempFileUrls = deps.getTempFileUrls || (async () => ({}));
  const log = createCloudLogger("cloud.summary", Boolean(deps.enableLogs));
  let coldStartPending = true;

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

  return async function main(event = {}) {
    const action = event.action || "ping";
    const startedAt = Date.now();
    const coldStart = coldStartPending;
    coldStartPending = false;
    try {
      if (action === "ping") {
        log.info("summary.ping", "summary ping", { durationMs: Date.now() - startedAt });
        return success({ functionName: "summary", action });
      }

      if (action !== "getHome") {
        log.warn("summary.unknown", "unknown summary action", { action, durationMs: Date.now() - startedAt });
        return failure("UNKNOWN_ACTION", `Unsupported summary action: ${action}`);
      }

      const input = event.input || event.data || {};
      log.info("summary.getHome.start", "summary getHome start", { input });
      const babySpaceId = input.babySpaceId;
      if (!babySpaceId) {
        throw new Error("BABY_SPACE_ID_REQUIRED");
      }

      const userResolveStartedAt = Date.now();
      const currentUser = await resolveCurrentUser();
      const userResolveMs = Date.now() - userResolveStartedAt;

      const date = input.date || today();
      const nowIso = now();
      const memberCheckStartedAt = Date.now();
      const activeMemberResult = await db.collection("members").where({ babySpaceId, userId: currentUser._id, status: "active" }).limit(1).get();
      const activeMember = activeMemberResult.data && activeMemberResult.data[0];
      if (!activeMember) {
        throw new Error("PERMISSION_DENIED");
      }
      const memberCheckMs = Date.now() - memberCheckStartedAt;

      const dbQueryStartedAt = Date.now();
      const [babyResult, memberResult, homeRecords] = await Promise.all([
        db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).limit(1).get(),
        db.collection("members").where({ babySpaceId }).get(),
        fetchHomeRecords(db, babySpaceId, date, nowIso)
      ]);
      if (!babyResult.data || !babyResult.data[0]) {
        throw new Error("BABY_SPACE_NOT_FOUND");
      }
      const dbQueryMs = Date.now() - dbQueryStartedAt;

      const formatStartedAt = Date.now();
      const babySpace = babyResult.data[0];
      const members = memberResult.data || [];

      const summaryRecords = homeRecords.summaryRecords.filter((record) => !record.deletedAt && recordHasOccurred(record, nowIso));
      const formattedStateRecords = formatRecords(homeRecords.stateRecords.filter((record) => !record.deletedAt && recordHasOccurred(record, nowIso)), members);
      const formattedRecentRecords = formatRecords(
        sortDesc(homeRecords.recentRecords.filter((record) => !record.deletedAt && recordHasOccurred(record, nowIso))).slice(0, 5),
        members
      );
      const formatMs = Date.now() - formatStartedAt;

      const tempUrlStartedAt = Date.now();
      const imageUrls = await getTempFileUrls(
        uniqueCloudFileIds([
          babySpace.avatarFileId || "",
          ...collectPoopPhotoFileIds(formattedStateRecords),
          ...collectPoopPhotoFileIds(formattedRecentRecords)
        ])
      );
      const tempUrlMs = Date.now() - tempUrlStartedAt;

      const displayStateRecords = applyPoopPhotoUrls(formattedStateRecords, imageUrls);
      const displayRecentRecords = applyPoopPhotoUrls(formattedRecentRecords, imageUrls);

      const currentState = calculateCurrentState(displayStateRecords);
      const response = success({
        baby: {
          id: babySpace._id,
          name: babySpace.babyName,
          birthday: babySpace.birthday,
          gender: babySpace.gender || "unknown",
          gestationalAgeDays: displayGestationalAgeDays(babySpace),
          avatarFileId: babySpace.avatarFileId || "",
          avatarUrl: displayImageUrl(babySpace.avatarFileId, imageUrls),
          dayAge: calculateDayAge(babySpace.birthday, date)
        },
        currentState,
        todaySummary: calculateTodaySummary(summaryRecords, date),
        todayCareSummary: calculateTodayCareSummary(summaryRecords, date),
        recentRecords: displayRecentRecords,
        partialState: Boolean(homeRecords.partialState)
      });
      log.info("summary.getHome.ok", "summary getHome ok", {
        userId: currentUser._id,
        babySpaceId,
        date,
        recentCount: formattedRecentRecords.length,
        awakeState: currentState.awakeState,
        sleepingRecordId: currentState.sleepingRecordId,
        latestSleepId: currentState.latestSleep ? currentState.latestSleep._id : null,
        latestSleepStartTime: currentState.latestSleep ? currentState.latestSleep.startTime : null,
        latestSleepEndTime: currentState.latestSleep ? currentState.latestSleep.endTime : null,
        memberRole: activeMember.role,
        coldStart,
        userResolveMs,
        memberCheckMs,
        dbQueryMs,
        formatMs,
        tempUrlMs,
        durationMs: Date.now() - startedAt
      });
      return response;
    } catch (error) {
      log.error(`summary.${action}.failed`, "summary action failed", { action, durationMs: Date.now() - startedAt, error });
      return failure(error.message || "INTERNAL_ERROR", "summary.getHome failed");
    }
  };
}


module.exports = { createMain };
