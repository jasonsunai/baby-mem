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

function normalizeProfileInput(input) {
  const profile = {};
  const source = input && typeof input === "object" ? input : {};
  if (Object.prototype.hasOwnProperty.call(source, "nickname") || Object.prototype.hasOwnProperty.call(source, "nickName")) {
    profile.nickname = String(source.nickname ?? source.nickName ?? "").trim();
  }
  const hasAvatarFileId = Object.prototype.hasOwnProperty.call(source, "avatarFileId");
  const hasLegacyAvatar = Object.prototype.hasOwnProperty.call(source, "avatarUrl") || Object.prototype.hasOwnProperty.call(source, "avatar");
  if (hasAvatarFileId && hasLegacyAvatar) {
    const avatarFileId = String(source.avatarFileId ?? "").trim();
    const legacyAvatar = String(source.avatarUrl ?? source.avatar ?? "").trim();
    if (avatarFileId !== legacyAvatar) {
      throw new Error("PROFILE_AVATAR_CONFLICT");
    }
  }
  if (hasAvatarFileId || hasLegacyAvatar) {
    profile.avatarFileId = String(source.avatarFileId ?? source.avatarUrl ?? source.avatar ?? "").trim();
  }
  return profile;
}

function isCloudFileId(value) {
  return /^cloud:\/\/.+/.test(String(value || ""));
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function validateProfile(profile, currentUser) {
  if (!hasOwn(profile, "nickname") && !hasOwn(profile, "avatarFileId")) {
    throw new Error("PROFILE_PATCH_EMPTY");
  }

  if (hasOwn(profile, "nickname")) {
    if (!profile.nickname) {
      throw new Error("PROFILE_NICKNAME_EMPTY");
    }
    if (Array.from(profile.nickname).length > 32) {
      throw new Error("PROFILE_NICKNAME_TOO_LONG");
    }
  }

  if (hasOwn(profile, "avatarFileId")) {
    const avatarFileId = profile.avatarFileId;
    const isExistingLegacyValue = Boolean(avatarFileId && avatarFileId === currentUser.avatarUrl);
    if (!avatarFileId || (!isCloudFileId(avatarFileId) && !isExistingLegacyValue)) {
      throw new Error("PROFILE_AVATAR_INVALID");
    }
  }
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

function createMain(deps) {
  const db = deps.db;
  const getWXContext = deps.getWXContext;
  const now = deps.now || (() => new Date().toISOString());
  const getTempFileUrls = deps.getTempFileUrls || (async () => ({}));
  const log = createCloudLogger("cloud.auth", Boolean(deps.enableLogs));
  let coldStartPending = true;

  async function findOrCreateUser(wxContext) {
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

  async function getDefaultBabySpaceId(userId) {
    const result = await db
      .collection("members")
      .where({ userId, status: "active" })
      .limit(1)
      .get();

    return result.data && result.data[0] ? result.data[0].babySpaceId : null;
  }

  async function listBabySpacesForUser(currentUser, timing) {
    const memberCheckStartedAt = Date.now();
    const memberResult = await db.collection("members").where({ userId: currentUser._id, status: "active" }).get();
    timing.memberCheckMs += Date.now() - memberCheckStartedAt;
    const members = memberResult.data || [];
    const babySpaceIds = members.map((member) => member.babySpaceId).filter(Boolean);

    if (babySpaceIds.length === 0) {
      const avatarFileIds = uniqueCloudFileIds([currentUser.avatarUrl]);
      const avatarUrls = avatarFileIds.length ? await getTempFileUrls(avatarFileIds) : {};
      return {
        babySpaces: [],
        userAvatarDisplayUrl: displayImageUrl(currentUser.avatarUrl, avatarUrls || {})
      };
    }

    const dbQueryStartedAt = Date.now();
    const _ = db.command;
    const babyResult = db.command && typeof db.command.in === "function"
      ? await db.collection("babySpaces").where({ _id: _.in(babySpaceIds), deletedAt: null }).get()
      : await Promise.all(
          babySpaceIds.map(async (babySpaceId) => {
            const r = await db.collection("babySpaces").where({ _id: babySpaceId, deletedAt: null }).limit(1).get();
            return r.data && r.data[0];
          })
        ).then((results) => ({ data: results.filter(Boolean) }));
    timing.dbQueryMs += Date.now() - dbQueryStartedAt;

    const babySpaceById = {};
    for (const babySpace of (babyResult.data || [])) {
      if (babySpace && babySpace._id) {
        babySpaceById[babySpace._id] = babySpace;
      }
    }

    const avatarFileIds = uniqueCloudFileIds(Object.values(babySpaceById).map((babySpace) => babySpace && babySpace.avatarFileId));
    const allAvatarFileIds = uniqueCloudFileIds([currentUser.avatarUrl, ...avatarFileIds]);
    const tempUrlStartedAt = Date.now();
    const avatarUrls = await getTempFileUrls(allAvatarFileIds);
    timing.tempUrlMs += Date.now() - tempUrlStartedAt;
    const resolvedAvatarUrls = avatarUrls || {};

    const formatStartedAt = Date.now();
    const babySpaces = [];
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
          avatarUrl: displayImageUrl(avatarFileId, resolvedAvatarUrls),
          memberRole: member.role,
          memberRelation: member.relation || "",
          joinedAt: member.joinedAt || null
        });
      }
    }
    timing.formatMs += Date.now() - formatStartedAt;
    return {
      babySpaces,
      userAvatarDisplayUrl: displayImageUrl(currentUser.avatarUrl, resolvedAvatarUrls)
    };
  }

  async function resolveUserAvatarDisplayUrl(user, startedAt) {
    const avatarFileId = user && user.avatarUrl;
    if (!isCloudFileId(avatarFileId)) {
      return "";
    }

    try {
      const urls = await getTempFileUrls([avatarFileId]);
      return displayImageUrl(avatarFileId, urls || {});
    } catch (error) {
      log.warn("auth.profile_avatar.resolve_failed", "user avatar display URL resolution failed", {
        userId: user._id,
        durationMs: Date.now() - startedAt,
        error
      });
      return "";
    }
  }

  return async function main(event = {}) {
    const action = event.action || "ping";
    const startedAt = Date.now();
    const coldStart = coldStartPending;
    coldStartPending = false;
    const timing = { memberCheckMs: 0, dbQueryMs: 0, formatMs: 0, tempUrlMs: 0 };
    try {
      if (action === "ping") {
        log.info("auth.ping", "auth ping", { durationMs: Date.now() - startedAt });
        return success({ functionName: "auth", action });
      }

      if (action !== "bootstrap" && action !== "updateProfile") {
        log.warn("auth.unknown", "unknown auth action", { action, durationMs: Date.now() - startedAt });
        return failure("UNKNOWN_ACTION", `Unsupported auth action: ${action}`);
      }

      log.info(`auth.${action}.start`, "auth action start", { action, input: event.input || event.data || {} });
      const userResolveStartedAt = Date.now();
      const wxContext = getWXContext();
      const user = await findOrCreateUser(wxContext);
      const userResolveMs = Date.now() - userResolveStartedAt;
      if (action === "updateProfile") {
        const input = event.input || event.data || {};
        const profile = normalizeProfileInput(input);
        validateProfile(profile, user);
        const patch = {
          ...(hasOwn(profile, "nickname") ? { nickname: profile.nickname } : {}),
          ...(hasOwn(profile, "avatarFileId") ? { avatarUrl: profile.avatarFileId } : {}),
          updatedAt: now()
        };
        const memberPatch = {
          updatedAt: patch.updatedAt
        };
        if (hasOwn(profile, "nickname")) {
          memberPatch.displayName = profile.nickname;
        }
        if (hasOwn(profile, "avatarFileId")) {
          memberPatch.avatarUrl = profile.avatarFileId;
        }

        const updateResult = await db.collection("users").where({ _id: user._id }).update({ data: patch });
        if (!updateResult || !updateResult.stats || updateResult.stats.updated !== 1) {
          throw new Error("PROFILE_UPDATE_NOT_APPLIED");
        }

        const persistedResult = await db.collection("users").where({ _id: user._id }).limit(1).get();
        const persistedUser = persistedResult.data && persistedResult.data[0];
        if (!persistedUser) {
          throw new Error("PROFILE_UPDATE_UNCONFIRMED");
        }
        if (hasOwn(profile, "nickname") && persistedUser.nickname !== profile.nickname) {
          throw new Error("PROFILE_UPDATE_UNCONFIRMED");
        }
        if (hasOwn(profile, "avatarFileId") && persistedUser.avatarUrl !== profile.avatarFileId) {
          throw new Error("PROFILE_UPDATE_UNCONFIRMED");
        }

        let memberMirrorSynced = true;
        try {
          await db
            .collection("members")
            .where({ userId: user._id })
            .update({ data: memberPatch });
        } catch (mirrorError) {
          memberMirrorSynced = false;
          log.warn("auth.updateProfile.member_mirror_failed", "member profile mirror failed", {
            userId: user._id,
            error: mirrorError
          });
        }

        const profileAvatarResolveStartedAt = Date.now();
        const avatarDisplayUrl = await resolveUserAvatarDisplayUrl(persistedUser, profileAvatarResolveStartedAt);
        const response = success({
          confirmed: true,
          memberMirrorSynced,
          user: {
            userId: persistedUser._id,
            openid: persistedUser.openid,
            unionid: persistedUser.unionid || "",
            nickname: persistedUser.nickname || "",
            avatarUrl: persistedUser.avatarUrl || "",
            avatarFileId: persistedUser.avatarUrl || "",
            avatarDisplayUrl,
            updatedAt: persistedUser.updatedAt || ""
          }
        });
        log.info("auth.updateProfile.ok", "auth updateProfile ok", { userId: user._id, memberMirrorSynced, durationMs: Date.now() - startedAt });
        return response;
      }

      if (action === "bootstrap") {
        const defaultQueryStartedAt = Date.now();
        const defaultBabySpaceId = await getDefaultBabySpaceId(user._id);
        timing.dbQueryMs += Date.now() - defaultQueryStartedAt;
        let babySpaces = [];
        let avatarDisplayUrl = "";
        try {
          const result = await listBabySpacesForUser(user, timing);
          babySpaces = result.babySpaces;
          avatarDisplayUrl = result.userAvatarDisplayUrl;
        } catch (babySpacesError) {
          log.warn("auth.bootstrap.babySpaces_failed", "listBabySpacesForUser failed, continuing with empty list", { error: babySpacesError });
          const profileAvatarResolveStartedAt = Date.now();
          avatarDisplayUrl = await resolveUserAvatarDisplayUrl(user, profileAvatarResolveStartedAt);
        }

        const response = success({
          userId: user._id,
          openid: user.openid,
          unionid: user.unionid || "",
          nickname: user.nickname || "",
          avatarUrl: user.avatarUrl || "",
          avatarFileId: user.avatarUrl || "",
          avatarDisplayUrl,
          updatedAt: user.updatedAt || "",
          defaultBabySpaceId,
          babySpaces: babySpaces
        });
        const { memberCheckMs, dbQueryMs, formatMs, tempUrlMs } = timing;
        log.info("auth.bootstrap.ok", "auth bootstrap ok", {
          userId: user._id,
          defaultBabySpaceId,
          babySpacesCount: babySpaces.length,
          coldStart,
          userResolveMs,
          memberCheckMs,
          dbQueryMs,
          formatMs,
          tempUrlMs,
          durationMs: Date.now() - startedAt
        });
        return response;
      }
    } catch (error) {
      log.error(`auth.${action}.failed`, "auth action failed", { action, durationMs: Date.now() - startedAt, error });
      return failure(error.message || "INTERNAL_ERROR", "auth action failed");
    }
  };
}

module.exports = { createMain };
