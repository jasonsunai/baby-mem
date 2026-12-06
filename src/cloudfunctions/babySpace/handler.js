const { createCloudLogger } = require("./logger");

const MIN_GESTATIONAL_AGE_DAYS = 28 * 7;
const MAX_GESTATIONAL_AGE_DAYS = 42 * 7 + 6;

function normalizeGestationalAgeDays(value, required = false) {
  if (value === undefined || value === null || value === "") {
    if (required) {
      throw new Error("GESTATIONAL_AGE_REQUIRED");
    }
    return null;
  }

  const days = Number(value);
  if (!Number.isInteger(days) || days < MIN_GESTATIONAL_AGE_DAYS || days > MAX_GESTATIONAL_AGE_DAYS) {
    throw new Error("INVALID_GESTATIONAL_AGE");
  }
  return days;
}

function displayGestationalAgeDays(babySpace) {
  const days = Number(babySpace && babySpace.gestationalAgeDays);
  return Number.isInteger(days) && days >= MIN_GESTATIONAL_AGE_DAYS && days <= MAX_GESTATIONAL_AGE_DAYS ? days : null;
}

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

function normalizeCreateInput(input) {
  const babyName = String(input.babyName || input.nickname || "").trim();
  const birthday = String(input.birthday || "").trim();
  const gender = input.gender || "unknown";
  const creatorRelation = input.creatorRelation || "father";
  const gestationalAgeDays = normalizeGestationalAgeDays(input.gestationalAgeDays, true);

  if (!babyName) {
    throw new Error("BABY_NAME_REQUIRED");
  }

  if (!birthday) {
    throw new Error("BIRTHDAY_REQUIRED");
  }

  if (!["male", "female", "unknown"].includes(gender)) {
    throw new Error("INVALID_GENDER");
  }

  if (!["father", "mother", "grandpa", "grandma", "maternalGrandma", "maternalGrandpa", "nanny"].includes(creatorRelation)) {
    throw new Error("INVALID_CREATOR_RELATION");
  }

  return {
    babyName,
    birthday,
    gender,
    gestationalAgeDays,
    creatorRelation,
    avatarFileId: input.avatarFileId || ""
  };
}

const LEGAL_AGREEMENT_VERSION = "2026-11-28";
const PREVIOUS_LEGAL_AGREEMENT_VERSION = "2026-07-03";
const PRIVACY_POLICY_VERSION = "2026-11-28";
const PREVIOUS_PRIVACY_POLICY_VERSION = "2026-07-03";

function normalizeLegalConsent(input) {
  const consent = input.legalConsent || {};
  if (consent.accepted !== true) {
    throw new Error("LEGAL_CONSENT_REQUIRED");
  }

  return {
    agreementVersion: consent.agreementVersion === LEGAL_AGREEMENT_VERSION
      ? LEGAL_AGREEMENT_VERSION
      : PREVIOUS_LEGAL_AGREEMENT_VERSION,
    privacyPolicyVersion: consent.privacyPolicyVersion === PRIVACY_POLICY_VERSION
      ? PRIVACY_POLICY_VERSION
      : PREVIOUS_PRIVACY_POLICY_VERSION
  };
}

function normalizeUpdateInput(input) {
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(input, "babyName") || Object.prototype.hasOwnProperty.call(input, "nickname")) {
    const babyName = String(input.babyName || input.nickname || "").trim();
    if (!babyName) {
      throw new Error("BABY_NAME_REQUIRED");
    }
    patch.babyName = babyName;
  }

  if (Object.prototype.hasOwnProperty.call(input, "birthday")) {
    const birthday = String(input.birthday || "").trim();
    if (!birthday) {
      throw new Error("BIRTHDAY_REQUIRED");
    }
    patch.birthday = birthday;
  }

  if (Object.prototype.hasOwnProperty.call(input, "gender")) {
    if (!["male", "female", "unknown"].includes(input.gender)) {
      throw new Error("INVALID_GENDER");
    }
    patch.gender = input.gender;
  }

  if (Object.prototype.hasOwnProperty.call(input, "gestationalAgeDays")) {
    patch.gestationalAgeDays = normalizeGestationalAgeDays(input.gestationalAgeDays, true);
  }

  if (Object.prototype.hasOwnProperty.call(input, "avatarFileId")) {
    patch.avatarFileId = String(input.avatarFileId || "");
  }

  return patch;
}

function profileName(user) {
  return user ? user.nickname || user.nickName || "" : "";
}

function profileAvatar(user) {
  return user ? user.avatarUrl || user.avatar || "" : "";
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

function createMain(deps) {
  const db = deps.db;
  const getWXContext = deps.getWXContext;
  const now = deps.now || (() => new Date().toISOString());
  const getTempFileUrls = deps.getTempFileUrls || (async () => ({}));
  const log = createCloudLogger("cloud.babySpace", Boolean(deps.enableLogs));
  let coldStartPending = true;

  async function resolveCurrentUser() {
    const wxContext = getWXContext();
    const openid = wxContext.OPENID;
    if (!openid) {
      throw new Error("OPENID_NOT_FOUND");
    }

    const users = db.collection("users");
    const existing = await users.where({ openid }).limit(1).get();
    if (existing.data && existing.data[0]) {
      return existing.data[0];
    }

    const timestamp = now();
    const user = {
      openid,
      unionid: wxContext.UNIONID || "",
      nickname: "",
      avatarUrl: "",
      createdAt: timestamp,
      updatedAt: timestamp
    };
    const created = await users.add({ data: user });

    return {
      _id: created._id,
      ...user
    };
  }

  async function listBabySpaces(currentUser, timing) {
    const memberCheckStartedAt = Date.now();
    const memberResult = await db.collection("members").where({ userId: currentUser._id, status: "active" }).get();
    timing.memberCheckMs += Date.now() - memberCheckStartedAt;
    const members = memberResult.data || [];
    const babySpaceIds = members.map((member) => member.babySpaceId).filter(Boolean);
    const dbQueryStartedAt = Date.now();
    const babySpaceById = await getBabySpacesByIds(babySpaceIds);
    timing.dbQueryMs += Date.now() - dbQueryStartedAt;
    const babySpaces = [];
    const tempUrlStartedAt = Date.now();
    const avatarUrls = await getTempFileUrls(uniqueCloudFileIds(Object.values(babySpaceById).map((babySpace) => babySpace && babySpace.avatarFileId)));
    timing.tempUrlMs += Date.now() - tempUrlStartedAt;

    const formatStartedAt = Date.now();
    for (const member of members) {
      const babySpace = babySpaceById[member.babySpaceId];
      if (babySpace) {
        const avatarFileId = babySpace.avatarFileId || "";
        babySpaces.push({
          id: babySpace._id,
          name: babySpace.babyName,
          birthday: babySpace.birthday,
          gender: babySpace.gender || "unknown",
          gestationalAgeDays: displayGestationalAgeDays(babySpace),
          avatarFileId,
          avatarUrl: displayImageUrl(avatarFileId, avatarUrls),
          memberRole: member.role,
          memberRelation: member.relation || "",
          joinedAt: member.joinedAt || null
        });
      }
    }
    timing.formatMs += Date.now() - formatStartedAt;

    return babySpaces;
  }

  async function getBabySpacesByIds(babySpaceIds) {
    if (babySpaceIds.length === 0) {
      return {};
    }

    if (db.command && typeof db.command.in === "function") {
      const _ = db.command;
      const result = await db.collection("babySpaces").where({ _id: _.in(babySpaceIds), deletedAt: null }).get();
      return (result.data || []).reduce((map, babySpace) => {
        if (babySpace && babySpace._id) {
          map[babySpace._id] = babySpace;
        }
        return map;
      }, {});
    }

    const pairs = await Promise.all(
      babySpaceIds.map(async (babySpaceId) => {
        const babyResult = await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).limit(1).get();
        const babySpace = babyResult.data && babyResult.data[0];
        return [babySpaceId, babySpace || null];
      })
    );

    return pairs.reduce((map, [babySpaceId, babySpace]) => {
      if (babySpace) {
        map[babySpaceId] = babySpace;
      }
      return map;
    }, {});
  }

  async function assertAdmin(userId, babySpaceId) {
    const result = await db.collection("members").where({ userId, babySpaceId, role: "admin", status: "active" }).limit(1).get();
    if (!result.data || !result.data[0]) {
      throw new Error("ADMIN_REQUIRED");
    }

    return result.data[0];
  }

  async function updateBabySpace(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    await assertAdmin(currentUser._id, babySpaceId);
    const timestamp = now();
    const normalizedPatch = normalizeUpdateInput(input.patch || input);
    const patch = {
      ...normalizedPatch,
      updatedBy: currentUser._id,
      updatedAt: timestamp
    };
    if (Object.prototype.hasOwnProperty.call(normalizedPatch, "gestationalAgeDays")) {
      const existingResult = await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).limit(1).get();
      const existingBabySpace = existingResult.data && existingResult.data[0];
      if (!existingBabySpace) {
        throw new Error("BABY_SPACE_NOT_FOUND");
      }
      if (displayGestationalAgeDays(existingBabySpace) !== normalizedPatch.gestationalAgeDays) {
        patch.gestationalAgeUpdatedAt = timestamp;
        patch.gestationalAgeUpdatedBy = currentUser._id;
      }
    }

    const updateResult = await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).update({ data: patch });
    const updatedCount = Number(updateResult && updateResult.stats && updateResult.stats.updated !== undefined
      ? updateResult.stats.updated
      : updateResult && updateResult.updated);
    if (updatedCount !== 1) {
      const currentResult = await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).limit(1).get();
      if (!currentResult.data || !currentResult.data[0]) {
        throw new Error("BABY_SPACE_NOT_FOUND");
      }
      throw new Error("BABY_SPACE_UPDATE_NOT_APPLIED");
    }

    const savedResult = await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).limit(1).get();
    const savedBabySpace = savedResult.data && savedResult.data[0];
    if (!savedBabySpace) {
      throw new Error("BABY_SPACE_NOT_FOUND");
    }

    for (const [field, expectedValue] of Object.entries(normalizedPatch)) {
      const actualValue = field === "gestationalAgeDays"
        ? displayGestationalAgeDays(savedBabySpace)
        : savedBabySpace[field];
      if (actualValue !== expectedValue) {
        log.error("babySpace.update.not_persisted", "babySpace update write-after-read mismatch", {
          babySpaceId,
          field
        });
        throw new Error("BABY_SPACE_UPDATE_NOT_PERSISTED");
      }
    }

    return {
      id: babySpaceId,
      ...savedBabySpace,
      gestationalAgeDays: displayGestationalAgeDays(savedBabySpace),
      avatarFileId: savedBabySpace.avatarFileId || ""
    };
  }

  async function deleteBabySpace(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    await assertAdmin(currentUser._id, babySpaceId);
    const timestamp = now();
    const patch = {
      deletedAt: timestamp,
      updatedBy: currentUser._id,
      updatedAt: timestamp
    };
    await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).update({ data: patch });
    await db.collection("members").where({ babySpaceId, status: "active" }).update({
      data: {
        status: "removed",
        removedAt: timestamp
      }
    });

    return {
      id: babySpaceId,
      ...patch
    };
  }

  async function recordLegalConsent(input) {
    await db.collection("auditLogs").add({
      data: {
        type: "legalConsent",
        action: input.action,
        userId: input.userId,
        babySpaceId: input.babySpaceId,
        agreementVersion: input.agreementVersion,
        privacyPolicyVersion: input.privacyPolicyVersion,
        acceptedAt: input.acceptedAt,
        createdAt: input.acceptedAt
      }
    });
  }

  return async function main(event = {}) {
    const action = event.action || "ping";
    const startedAt = Date.now();
    const coldStart = coldStartPending;
    coldStartPending = false;
    try {
      if (action === "ping") {
        log.info("babySpace.ping", "babySpace ping", { durationMs: Date.now() - startedAt });
        return success({ functionName: "babySpace", action });
      }

      log.info(`babySpace.${action}.start`, "babySpace action start", { action, input: event.input || event.data || {} });
      if (action === "list") {
        const userResolveStartedAt = Date.now();
        const currentUser = await resolveCurrentUser();
        const userResolveMs = Date.now() - userResolveStartedAt;
        const timing = { memberCheckMs: 0, dbQueryMs: 0, formatMs: 0, tempUrlMs: 0 };
        const babySpaces = await listBabySpaces(currentUser, timing);
        const { memberCheckMs, dbQueryMs, formatMs, tempUrlMs } = timing;
        log.info("babySpace.list.ok", "babySpace list ok", {
          userId: currentUser._id,
          count: babySpaces.length,
          coldStart,
          userResolveMs,
          memberCheckMs,
          dbQueryMs,
          formatMs,
          tempUrlMs,
          durationMs: Date.now() - startedAt
        });
        return success({ babySpaces });
      }

      const currentUser = await resolveCurrentUser();
      const rawInput = event.input || event.data || {};

      if (action === "update") {
        const babySpace = await updateBabySpace(rawInput, currentUser);
        log.info("babySpace.update.ok", "babySpace update ok", { userId: currentUser._id, babySpaceId: rawInput.babySpaceId, durationMs: Date.now() - startedAt });
        return success({ babySpace });
      }

      if (action === "delete") {
        const babySpace = await deleteBabySpace(rawInput, currentUser);
        log.warn("babySpace.delete.ok", "babySpace delete ok", { userId: currentUser._id, babySpaceId: rawInput.babySpaceId, durationMs: Date.now() - startedAt });
        return success({ babySpace });
      }

      if (action !== "create") {
        log.warn("babySpace.unknown", "unknown babySpace action", { action, durationMs: Date.now() - startedAt });
        return failure("UNKNOWN_ACTION", `Unsupported babySpace action: ${action}`);
      }

      const legalConsent = normalizeLegalConsent(rawInput);
      const input = normalizeCreateInput(rawInput);
      const timestamp = now();
      const babySpace = {
        babyName: input.babyName,
        birthday: input.birthday,
        gender: input.gender,
        gestationalAgeDays: input.gestationalAgeDays,
        avatarFileId: input.avatarFileId,
        createdBy: currentUser._id,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null
      };
      const createdSpace = await db.collection("babySpaces").add({ data: babySpace });
      const babySpaceId = createdSpace._id;
      const member = {
        babySpaceId,
        userId: currentUser._id,
        displayName: profileName(currentUser) || "我",
        avatarUrl: profileAvatar(currentUser),
        relation: input.creatorRelation,
        role: "admin",
        status: "active",
        requestedAt: null,
        joinedAt: timestamp,
        approvedBy: null,
        approvedAt: null,
        rejectedAt: null,
        removedAt: null
      };
      const createdMember = await db.collection("members").add({ data: member });
      await recordLegalConsent({
        action: "babySpace.create",
        userId: currentUser._id,
        babySpaceId,
        agreementVersion: legalConsent.agreementVersion,
        privacyPolicyVersion: legalConsent.privacyPolicyVersion,
        acceptedAt: timestamp
      });

      const response = success({
        babySpace: {
          id: babySpaceId,
          ...babySpace
        },
        member: {
          id: createdMember._id,
          ...member
        }
      });
      log.info("babySpace.create.ok", "babySpace create ok", { userId: currentUser._id, babySpaceId, memberId: createdMember._id, durationMs: Date.now() - startedAt });
      return response;
    } catch (error) {
      log.error(`babySpace.${action}.failed`, "babySpace action failed", { action, durationMs: Date.now() - startedAt, error });
      return failure(error.message || "INTERNAL_ERROR", "babySpace.create failed");
    }
  };
}


module.exports = { createMain };
