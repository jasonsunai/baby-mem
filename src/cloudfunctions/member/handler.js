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

const MEMBER_RELATIONS = ["father", "mother", "grandpa", "grandma", "maternalGrandma", "maternalGrandpa", "nanny"];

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
  const log = createCloudLogger("cloud.member", Boolean(deps.enableLogs));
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

  async function getActiveMember(userId, babySpaceId) {
    const result = await db.collection("members").where({ userId, babySpaceId, status: "active" }).limit(1).get();
    return result.data && result.data[0] ? result.data[0] : null;
  }

  async function assertActiveMember(userId, babySpaceId) {
    const member = await getActiveMember(userId, babySpaceId);
    if (!member) {
      throw new Error("PERMISSION_DENIED");
    }

    return member;
  }

  async function assertAdmin(userId, babySpaceId) {
    const member = await assertActiveMember(userId, babySpaceId);
    if (member.role !== "admin") {
      throw new Error("ADMIN_REQUIRED");
    }

    return member;
  }

  async function getUsersByIds(userIds) {
    const uniqueIds = Array.from(new Set((userIds || []).filter(Boolean)));
    if (uniqueIds.length === 0) {
      return {};
    }

    if (db.command && typeof db.command.in === "function") {
      const _ = db.command;
      const result = await db.collection("users").where({ _id: _.in(uniqueIds) }).get();
      return (result.data || []).reduce((map, user) => {
        if (user && user._id) {
          map[user._id] = user;
        }
        return map;
      }, {});
    }

    const users = await Promise.all(
      uniqueIds.map(async (userId) => {
        const result = await db.collection("users").where({ _id: userId }).limit(1).get();
        return result.data && result.data[0] ? result.data[0] : null;
      })
    );

    return users.reduce((map, user) => {
      if (user && user._id) {
        map[user._id] = user;
      }
      return map;
    }, {});
  }

  async function enrichAndApplyAvatars(members, creatorUserId, timing) {
    const usersQueryStartedAt = Date.now();
    const userById = await getUsersByIds((members || []).map((member) => member.userId));
    if (timing) timing.dbQueryMs += Date.now() - usersQueryStartedAt;
    const formatStartedAt = Date.now();
    const enriched = (members || []).map((member) => {
      const user = userById[member.userId];
      const storedDisplayName = member.displayName && member.displayName !== member.userId ? member.displayName : "";
      const avatarFileId = profileAvatar(user) || member.avatarUrl || "";
      return {
        ...member,
        relation: member.relation || (member.userId === creatorUserId ? "father" : ""),
        displayName: profileName(user) || storedDisplayName || "",
        avatarFileId: isCloudFileId(avatarFileId) ? avatarFileId : "",
        avatarUrl: avatarFileId
      };
    });
    if (timing) timing.formatMs += Date.now() - formatStartedAt;

    const avatarFileIds = uniqueCloudFileIds(enriched.map((member) => member.avatarUrl || member.avatarFileId || ""));
    const tempUrlStartedAt = Date.now();
    const urls = avatarFileIds.length ? await getTempFileUrls(avatarFileIds) : {};
    if (timing) timing.tempUrlMs += Date.now() - tempUrlStartedAt;
    const finalFormatStartedAt = Date.now();
    const result = enriched.map((member) => {
      const avatarSource = member.avatarUrl || member.avatarFileId || "";
      return {
        ...member,
        avatarFileId: isCloudFileId(avatarSource) ? avatarSource : member.avatarFileId || "",
        avatarUrl: displayImageUrl(avatarSource, urls)
      };
    });
    if (timing) timing.formatMs += Date.now() - finalFormatStartedAt;
    return result;
  }

  async function listMembers(babySpaceId) {
    const [result, babyResult] = await Promise.all([
      db.collection("members").where({ babySpaceId }).get(),
      db.collection("babySpaces").where({ _id: babySpaceId }).limit(1).get()
    ]);
    const babySpace = babyResult.data && babyResult.data[0];
    const creatorUserId = babySpace ? babySpace.createdBy : "";
    const visibleMembers = (result.data || []).filter((member) => member.status === "active");

    return enrichAndApplyAvatars(visibleMembers, creatorUserId);
  }

  async function getMember(memberId, babySpaceId) {
    const result = await db.collection("members").where({ _id: memberId, babySpaceId }).limit(1).get();
    const member = result.data && result.data[0];
    if (!member) {
      throw new Error("MEMBER_NOT_FOUND");
    }

    return member;
  }

  async function countActiveAdmins(babySpaceId) {
    const result = await db.collection("members").where({ babySpaceId, status: "active", role: "admin" }).get();
    return (result.data || []).length;
  }

  async function updateMember(memberId, patch) {
    await db.collection("members").where({ _id: memberId }).update({ data: patch });
    return patch;
  }

  async function resolveAvatarUrls(input, currentUser) {
    const fileIds = Array.from(new Set((input.fileIds || []).filter(isCloudFileId)));
    await assertActiveMember(currentUser._id, input.babySpaceId);
    if (fileIds.length === 0) {
      return {};
    }

    return getTempFileUrls(fileIds);
  }

  return async function main(event = {}) {
    const action = event.action || "ping";
    const startedAt = Date.now();
    const coldStart = coldStartPending;
    coldStartPending = false;
    try {
      if (action === "ping") {
        log.info("member.ping", "member ping", { durationMs: Date.now() - startedAt });
        return success({ functionName: "member", action });
      }

      log.info(`member.${action}.start`, "member action start", { action, input: event.input || event.data || {} });
      const userResolveStartedAt = Date.now();
      const currentUser = await resolveCurrentUser();
      const userResolveMs = Date.now() - userResolveStartedAt;
      const input = event.input || event.data || {};
      const babySpaceId = input.babySpaceId;
      if (!babySpaceId) {
        throw new Error("BABY_SPACE_ID_REQUIRED");
      }

      if (action === "list") {
        const [activeMember, members] = await Promise.all([
          assertActiveMember(currentUser._id, babySpaceId),
          listMembers(babySpaceId)
        ]);
        log.info("member.list.ok", "member list ok", { userId: currentUser._id, babySpaceId, role: activeMember.role, count: members.length, durationMs: Date.now() - startedAt });
        return success({ members });
      }

      if (action === "listJoinRequests") {
        const [adminMember, result] = await Promise.all([
          assertAdmin(currentUser._id, babySpaceId),
          db.collection("members").where({ babySpaceId, status: "pending" }).get()
        ]);
        const members = await enrichAndApplyAvatars(result.data || [], "");
        log.info("member.listJoinRequests.ok", "member join requests list ok", { userId: currentUser._id, babySpaceId, role: adminMember.role, count: members.length, durationMs: Date.now() - startedAt });
        return success({ members });
      }

      if (action === "overview") {
        const timing = { memberCheckMs: 0, dbQueryMs: 0, formatMs: 0, tempUrlMs: 0 };
        const memberCheckStartedAt = Date.now();
        const activeMember = await assertActiveMember(currentUser._id, babySpaceId);
        timing.memberCheckMs = Date.now() - memberCheckStartedAt;
        const isAdmin = activeMember.role === "admin";

        const dbQueryStartedAt = Date.now();
        const [membersResult, pendingResult, babyResult] = await Promise.all([
          db.collection("members").where({ babySpaceId }).get(),
          isAdmin
            ? db.collection("members").where({ babySpaceId, status: "pending" }).get()
            : Promise.resolve({ data: [] }),
          db.collection("babySpaces").where({ _id: babySpaceId }).limit(1).get()
        ]);
        timing.dbQueryMs += Date.now() - dbQueryStartedAt;

        const formatStartedAt = Date.now();
        const babySpace = babyResult.data && babyResult.data[0];
        const creatorUserId = babySpace ? babySpace.createdBy : "";
        const activeMembers = (membersResult.data || []).filter((member) => member.status === "active");
        const pendingMembers = (pendingResult.data || []).filter((member) => member.status === "pending");
        timing.formatMs += Date.now() - formatStartedAt;

        const allEnriched = await enrichAndApplyAvatars([...activeMembers, ...pendingMembers], creatorUserId, timing);
        const activeCount = activeMembers.length;
        const finalMembers = allEnriched.slice(0, activeCount);
        const finalRequests = allEnriched.slice(activeCount);
        const { memberCheckMs, dbQueryMs, formatMs, tempUrlMs } = timing;

        log.info("member.overview.ok", "member overview ok", {
          userId: currentUser._id,
          babySpaceId,
          role: activeMember.role,
          memberCount: finalMembers.length,
          requestCount: finalRequests.length,
          coldStart,
          userResolveMs,
          memberCheckMs,
          dbQueryMs,
          formatMs,
          tempUrlMs,
          durationMs: Date.now() - startedAt
        });
        return success({ members: finalMembers, joinRequests: finalRequests });
      }

      if (action === "resolveAvatarUrls") {
        const urls = await resolveAvatarUrls(input, currentUser);
        log.info("member.resolveAvatarUrls.ok", "member avatar urls resolved", { userId: currentUser._id, babySpaceId, count: Object.keys(urls).length, durationMs: Date.now() - startedAt });
        return success({ urls });
      }

      if (action === "approveJoinRequest") {
        await assertAdmin(currentUser._id, babySpaceId);
        const member = await getMember(input.memberId, babySpaceId);
        if (member.status !== "pending") {
          throw new Error("JOIN_REQUEST_NOT_PENDING");
        }

        const timestamp = now();
        const patch = {
          status: "active",
          role: "member",
          joinedAt: timestamp,
          approvedBy: currentUser._id,
          approvedAt: timestamp,
          rejectedAt: null
        };
        await updateMember(member._id, patch);
        log.info("member.approveJoinRequest.ok", "member approve join request ok", { userId: currentUser._id, babySpaceId, memberId: member._id, durationMs: Date.now() - startedAt });
        return success({ member: { ...member, ...patch } });
      }

      if (action === "rejectJoinRequest") {
        await assertAdmin(currentUser._id, babySpaceId);
        const member = await getMember(input.memberId, babySpaceId);
        if (member.status !== "pending") {
          throw new Error("JOIN_REQUEST_NOT_PENDING");
        }

        const patch = {
          status: "rejected",
          rejectedAt: now()
        };
        await updateMember(member._id, patch);
        log.info("member.rejectJoinRequest.ok", "member reject join request ok", { userId: currentUser._id, babySpaceId, memberId: member._id, durationMs: Date.now() - startedAt });
        return success({ member: { ...member, ...patch } });
      }

      if (action === "updateRole") {
        await assertAdmin(currentUser._id, babySpaceId);
        const role = input.role;
        if (!["admin", "member"].includes(role)) {
          throw new Error("INVALID_ROLE");
        }

        const member = await getMember(input.memberId, babySpaceId);
        if (member.status !== "active") {
          throw new Error("MEMBER_NOT_ACTIVE");
        }

        if (member.role === "admin" && role === "member" && (await countActiveAdmins(babySpaceId)) <= 1) {
          throw new Error("LAST_ADMIN_REQUIRED");
        }

        await updateMember(member._id, { role });
        log.info("member.updateRole.ok", "member update role ok", { userId: currentUser._id, babySpaceId, memberId: member._id, role, durationMs: Date.now() - startedAt });
        return success({ member: { ...member, role } });
      }

      if (action === "updateRelation") {
        await assertAdmin(currentUser._id, babySpaceId);
        const relation = input.relation;
        if (!MEMBER_RELATIONS.includes(relation)) {
          throw new Error("INVALID_RELATION");
        }

        const member = await getMember(input.memberId, babySpaceId);
        if (member.status !== "active") {
          throw new Error("MEMBER_NOT_ACTIVE");
        }

        await updateMember(member._id, { relation });
        log.info("member.updateRelation.ok", "member update relation ok", { userId: currentUser._id, babySpaceId, memberId: member._id, relation, durationMs: Date.now() - startedAt });
        return success({ member: { ...member, relation } });
      }

      if (action === "remove") {
        await assertAdmin(currentUser._id, babySpaceId);
        const member = await getMember(input.memberId, babySpaceId);
        if (member.status !== "active") {
          throw new Error("MEMBER_NOT_ACTIVE");
        }

        if (member.role === "admin" && (await countActiveAdmins(babySpaceId)) <= 1) {
          throw new Error("LAST_ADMIN_REQUIRED");
        }

        const patch = {
          status: "removed",
          removedAt: now()
        };
        await updateMember(member._id, patch);
        log.warn("member.remove.ok", "member remove ok", { userId: currentUser._id, babySpaceId, memberId: member._id, durationMs: Date.now() - startedAt });
        return success({ member: { ...member, ...patch } });
      }

      log.warn("member.unknown", "unknown member action", { action, durationMs: Date.now() - startedAt });
      return failure("UNKNOWN_ACTION", `Unsupported member action: ${action}`);
    } catch (error) {
      log.error(`member.${action}.failed`, "member action failed", { action, durationMs: Date.now() - startedAt, error });
      return failure(error.message || "INTERNAL_ERROR", "member action failed");
    }
  };
}


module.exports = { createMain };
