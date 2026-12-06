const { callCloudFunction } = require("./cloud");
const { getCached, invalidateCacheByPrefix } = require("./dataCache");
const { createLogger } = require("./logger");

const MEMBER_CACHE_TTL_MS = 60000;
const log = createLogger("memberService");

type CacheOptions<T = unknown> = {
  forceRefresh?: boolean;
  staleWhileRevalidateMs?: number;
  onRevalidated?: (value: T) => void | Promise<void>;
  onRevalidateError?: (error: unknown) => void | Promise<void>;
};

type Member = {
  _id: string;
  babySpaceId: string;
  userId: string;
  displayName: string;
  avatarFileId?: string;
  avatarUrl?: string;
  relation?: string;
  role: "admin" | "member";
  status: "pending" | "active" | "removed" | "rejected";
  requestedAt?: string;
};

type MemberRelation = "father" | "mother" | "grandpa" | "grandma" | "maternalGrandma" | "maternalGrandpa" | "nanny";

function invalidateMemberCache(babySpaceId?: string) {
  log.info("member.cache.invalidate", "member related cache invalidated", { babySpaceId });
  if (babySpaceId) {
    invalidateCacheByPrefix(`member:${babySpaceId}:`);
    invalidateCacheByPrefix(`summary:getHome:${babySpaceId}:`);
    invalidateCacheByPrefix(`records:listByDate:${babySpaceId}:`);
    return;
  }

  invalidateCacheByPrefix("member:");
  invalidateCacheByPrefix("summary:getHome:");
  invalidateCacheByPrefix("records:listByDate:");
}

function listMembers(babySpaceId: string, options: CacheOptions<{ members: Member[] }> = {}): Promise<{ members: Member[] }> {
  log.info("member.list.start", "list members requested", { babySpaceId, forceRefresh: Boolean(options.forceRefresh) });
  return getCached<{ members: Member[] }>(
    `member:${babySpaceId}:list`,
    MEMBER_CACHE_TTL_MS,
    () =>
      callCloudFunction<{ members: Member[] }>("member", "list", { babySpaceId }).then((result) => {
        log.info("member.list.ok", "list members ok", { babySpaceId, count: result.members.length });
        return result;
      }),
    options
  );
}

function listJoinRequests(babySpaceId: string, options: CacheOptions<{ members: Member[] }> = {}): Promise<{ members: Member[] }> {
  log.info("member.joinRequests.start", "list join requests requested", { babySpaceId, forceRefresh: Boolean(options.forceRefresh) });
  return getCached<{ members: Member[] }>(
    `member:${babySpaceId}:joinRequests`,
    MEMBER_CACHE_TTL_MS,
    () =>
      callCloudFunction<{ members: Member[] }>("member", "listJoinRequests", { babySpaceId }).then((result) => {
        log.info("member.joinRequests.ok", "list join requests ok", { babySpaceId, count: result.members.length });
        return result;
      }),
    options
  );
}

type FamilyOverview = {
  members: Member[];
  joinRequests: Member[];
};

function getFamilyOverview(babySpaceId: string, options: CacheOptions<FamilyOverview> = {}): Promise<FamilyOverview> {
  log.info("member.overview.start", "get family overview requested", { babySpaceId, forceRefresh: Boolean(options.forceRefresh) });
  return getCached<FamilyOverview>(
    `member:${babySpaceId}:overview`,
    MEMBER_CACHE_TTL_MS,
    () =>
      callCloudFunction<FamilyOverview>("member", "overview", { babySpaceId }).then((result) => {
        log.info("member.overview.ok", "get family overview ok", {
          babySpaceId,
          memberCount: result.members.length,
          requestCount: result.joinRequests.length
        });
        return result;
      }),
    options
  );
}

function resolveMemberAvatarUrls(babySpaceId: string, fileIds: string[]): Promise<{ urls: Record<string, string> }> {
  log.info("member.avatarUrls.start", "resolve member avatar urls requested", { babySpaceId, count: fileIds.length });
  return callCloudFunction<{ urls: Record<string, string> }>("member", "resolveAvatarUrls", { babySpaceId, fileIds }).then((result) => {
    log.info("member.avatarUrls.ok", "member avatar urls resolved", { babySpaceId, count: Object.keys(result.urls || {}).length });
    return result;
  });
}

function approveJoinRequest(babySpaceId: string, memberId: string): Promise<{ member: Member }> {
  log.info("member.approve.start", "approve join request requested", { babySpaceId, memberId });
  return callCloudFunction<{ member: Member }>("member", "approveJoinRequest", { babySpaceId, memberId }).then((result) => {
    invalidateMemberCache(babySpaceId);
    log.info("member.approve.ok", "join request approved", { babySpaceId, memberId });
    return result;
  });
}

function rejectJoinRequest(babySpaceId: string, memberId: string): Promise<{ member: Member }> {
  log.info("member.reject.start", "reject join request requested", { babySpaceId, memberId });
  return callCloudFunction<{ member: Member }>("member", "rejectJoinRequest", { babySpaceId, memberId }).then((result) => {
    invalidateMemberCache(babySpaceId);
    log.info("member.reject.ok", "join request rejected", { babySpaceId, memberId });
    return result;
  });
}

function updateRole(babySpaceId: string, memberId: string, role: "admin" | "member"): Promise<{ member: Member }> {
  log.info("member.updateRole.start", "update member role requested", { babySpaceId, memberId, role });
  return callCloudFunction<{ member: Member }>("member", "updateRole", { babySpaceId, memberId, role }).then((result) => {
    invalidateMemberCache(babySpaceId);
    log.info("member.updateRole.ok", "member role updated", { babySpaceId, memberId, role });
    return result;
  });
}

function updateRelation(babySpaceId: string, memberId: string, relation: MemberRelation): Promise<{ member: Member }> {
  log.info("member.updateRelation.start", "update member relation requested", { babySpaceId, memberId, relation });
  return callCloudFunction<{ member: Member }>("member", "updateRelation", { babySpaceId, memberId, relation }).then((result) => {
    invalidateMemberCache(babySpaceId);
    log.info("member.updateRelation.ok", "member relation updated", { babySpaceId, memberId, relation });
    return result;
  });
}

function removeMember(babySpaceId: string, memberId: string): Promise<{ member: Member }> {
  log.warn("member.remove.start", "remove member requested", { babySpaceId, memberId });
  return callCloudFunction<{ member: Member }>("member", "remove", { babySpaceId, memberId }).then((result) => {
    invalidateMemberCache(babySpaceId);
    log.warn("member.remove.ok", "member removed", { babySpaceId, memberId });
    return result;
  });
}

module.exports = {
  approveJoinRequest,
  getFamilyOverview,
  invalidateMemberCache,
  listJoinRequests,
  listMembers,
  rejectJoinRequest,
  removeMember,
  resolveMemberAvatarUrls,
  updateRelation,
  updateRole
};
