const { callCloudFunction } = require("./cloud");
const { entries, getCached, getCachedEntry, invalidateCacheByPrefix } = require("./dataCache");
const { createLogger } = require("./logger");
const { createLegalConsentPayload } = require("./legalConsent");

const BABY_SPACE_LIST_CACHE_TTL_MS = 60000;
const log = createLogger("babySpaceService");

type CacheOptions<T = unknown> = {
  forceRefresh?: boolean;
  staleWhileRevalidateMs?: number;
  onRevalidated?: (value: T) => void | Promise<void>;
  onRevalidateError?: (error: unknown) => void | Promise<void>;
};

type CreateBabySpaceInput = {
  babyName: string;
  birthday: string;
  gender: "male" | "female" | "unknown";
  gestationalAgeDays: number;
  creatorRelation: "father" | "mother" | "grandpa" | "grandma" | "maternalGrandma" | "maternalGrandpa" | "nanny";
  avatarFileId?: string;
  legalConsentAccepted?: boolean;
};

type CreatedBabySpace = {
  babySpace: {
    id: string;
    babyName: string;
    birthday: string;
    gender: string;
    gestationalAgeDays: number;
    avatarFileId: string;
  };
  member: {
    id: string;
    babySpaceId: string;
    userId: string;
    relation: string;
    role: "admin";
    status: "active";
  };
};

type BabySpaceListItem = {
  id: string;
  name: string;
  birthday: string;
  gender: string;
  gestationalAgeDays: number | null;
  avatarFileId: string;
  avatarUrl?: string;
  memberRole: "admin" | "member";
  memberRelation: string;
  joinedAt: string | null;
};

type UpdatedBabySpace = Omit<BabySpaceListItem, "name"> & {
  name?: string;
  babyName?: string;
  _id?: string;
};

type BabySpaceUpdatePatch = Partial<Pick<CreateBabySpaceInput, "babyName" | "birthday" | "gender" | "gestationalAgeDays" | "avatarFileId">>;

function unconfirmedBabySpaceUpdate(message = "BABY_SPACE_UPDATE_UNCONFIRMED"): Error & { code: string } {
  const error = new Error(message) as Error & { code: string };
  error.code = "BABY_SPACE_UPDATE_UNCONFIRMED";
  return error;
}

function confirmedBabySpaceField(babySpace: UpdatedBabySpace, field: keyof BabySpaceUpdatePatch): unknown {
  if (field === "babyName") return babySpace.babyName === undefined ? babySpace.name : babySpace.babyName;
  return (babySpace as unknown as Record<string, unknown>)[field];
}

function assertConfirmedBabySpaceUpdate(result: { babySpace?: UpdatedBabySpace }, babySpaceId: string, patch: BabySpaceUpdatePatch): UpdatedBabySpace {
  const babySpace = result && result.babySpace;
  if (!babySpace) throw unconfirmedBabySpaceUpdate();
  const returnedId = babySpace.id || babySpace._id;
  if (returnedId !== babySpaceId) throw unconfirmedBabySpaceUpdate();
  for (const field of Object.keys(patch) as Array<keyof BabySpaceUpdatePatch>) {
    if (confirmedBabySpaceField(babySpace, field) !== patch[field]) throw unconfirmedBabySpaceUpdate();
  }
  return babySpace;
}

function invalidateBabySpaceCache(babySpaceId?: string) {
  log.info("babySpace.cache.invalidate", "baby space related cache invalidated", { babySpaceId });
  invalidateCacheByPrefix("babySpace:list");
  invalidateCacheByPrefix("member:");
  invalidateCacheByPrefix(babySpaceId ? `summary:getHome:${babySpaceId}:` : "summary:getHome:");
  invalidateCacheByPrefix(babySpaceId ? `records:listByDate:${babySpaceId}:` : "records:listByDate:");
}

function patchSessionBabySpace(babySpaceId: string, patch: Partial<CreateBabySpaceInput>) {
  try {
    const app = getApp();
    const session = app.globalData.session as { babySpaces?: BabySpaceListItem[] } | undefined;
    if (!session?.babySpaces) return;
    const babySpaces = session.babySpaces.map((baby) => baby.id === babySpaceId ? {
      ...baby,
      ...patch,
      name: patch.babyName === undefined ? baby.name : patch.babyName
    } : baby);
    app.globalData.session = { ...session, babySpaces };
  } catch (error) {
    log.warn("babySpace.session.patch_failed", "session baby patch failed", { babySpaceId, error });
  }
}

function createBabySpace(input: CreateBabySpaceInput): Promise<CreatedBabySpace> {
  log.info("babySpace.create.start", "create baby space requested", {
    hasBabyName: Boolean(input.babyName),
    birthday: input.birthday,
    gender: input.gender,
    creatorRelation: input.creatorRelation,
    hasAvatarFileId: Boolean(input.avatarFileId)
  });
  return callCloudFunction<CreatedBabySpace>("babySpace", "create", {
    ...input,
    legalConsent: createLegalConsentPayload(input.legalConsentAccepted)
  }).then((result) => {
    invalidateBabySpaceCache(result.babySpace.id);
    log.info("babySpace.create.ok", "baby space created", { babySpaceId: result.babySpace.id });
    return result;
  });
}

function listBabySpaces(options: CacheOptions<{ babySpaces: BabySpaceListItem[] }> = {}): Promise<{ babySpaces: BabySpaceListItem[] }> {
  log.info("babySpace.list.start", "list baby spaces requested", { forceRefresh: Boolean(options.forceRefresh) });
  return getCached<{ babySpaces: BabySpaceListItem[] }>(
    "babySpace:list",
    BABY_SPACE_LIST_CACHE_TTL_MS,
    () =>
      callCloudFunction<{ babySpaces: BabySpaceListItem[] }>("babySpace", "list").then((result) => {
        log.info("babySpace.list.ok", "list baby spaces ok", { count: result.babySpaces.length });
        return result;
      }),
    options
  );
}

function updateBabySpace(
  babySpaceId: string,
  patch: BabySpaceUpdatePatch
): Promise<{ babySpace: UpdatedBabySpace }> {
  log.info("babySpace.update.start", "update baby space requested", {
    babySpaceId,
    fields: Object.keys(patch || {})
  });
  return callCloudFunction<{ babySpace: UpdatedBabySpace }>("babySpace", "update", { babySpaceId, patch }).then((result) => {
    const confirmedBabySpace = assertConfirmedBabySpaceUpdate(result, babySpaceId, patch);
    patchSessionBabySpace(babySpaceId, {
      ...patch,
      babyName: confirmedBabySpace.babyName === undefined ? confirmedBabySpace.name : confirmedBabySpace.babyName
    });
    invalidateBabySpaceCache(babySpaceId);
    log.info("babySpace.update.ok", "baby space updated", { babySpaceId });
    return { ...result, babySpace: confirmedBabySpace };
  });
}

function deleteBabySpace(babySpaceId: string): Promise<{ babySpace: { id: string; deletedAt: string } }> {
  log.warn("babySpace.delete.start", "delete baby space requested", { babySpaceId });
  return callCloudFunction<{ babySpace: { id: string; deletedAt: string } }>("babySpace", "delete", { babySpaceId }).then((result) => {
    invalidateBabySpaceCache(babySpaceId);
    log.warn("babySpace.delete.ok", "baby space deleted", { babySpaceId, deletedAt: result.babySpace.deletedAt });
    return result;
  });
}

function preloadBabySpaces(babySpaces) {
  log.info("babySpace.preload", "preload baby spaces from bootstrap", { count: babySpaces.length });
  const entry = getCachedEntry("babySpace:list");
  if (entry) {
    entry.hasValue = true;
    entry.value = { babySpaces };
    entry.expiresAt = Date.now() + BABY_SPACE_LIST_CACHE_TTL_MS;
  } else {
    entries["babySpace:list"] = {
      hasValue: true,
      value: { babySpaces },
      expiresAt: Date.now() + BABY_SPACE_LIST_CACHE_TTL_MS
    };
  }
}

module.exports = {
  createBabySpace,
  deleteBabySpace,
  invalidateBabySpaceCache,
  preloadBabySpaces,
  updateBabySpace,
  listBabySpaces
};
