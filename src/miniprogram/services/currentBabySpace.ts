const { listBabySpaces, invalidateBabySpaceCache } = require("./babySpaceService");
const { clearPreferredBabySpaceId, readPreferredBabySpaceId, savePreferredBabySpaceId } = require("./currentBabyPreference");
const { invalidateMemberCache } = require("./memberService");
const { invalidateRecordsCache } = require("./recordService");
const { invalidateHomeCache } = require("./summaryService");
const { createLogger } = require("./logger");

const log = createLogger("currentBabySpace");

type AppInstance = {
  globalData: Record<string, unknown>;
};

type BabySpaceListItem = {
  id: string;
  name: string;
  birthday: string;
  gender: "male" | "female" | "unknown";
  gestationalAgeDays: number | null;
  avatarFileId: string;
  avatarUrl?: string;
};

type ResolveOptions = {
  sessionDefaultBabySpaceId?: string | null;
  forceRefresh?: boolean;
};

type AccessError = Error & {
  code?: string;
};

type BabySpaceCandidate = {
  babySpaceId: string;
  source: "global" | "preferred" | "none";
};

function accessDeniedMessage(): string {
  return "当前宝宝空间已不可访问，请联系管理员";
}

function noAccessibleBabyMessage(): string {
  return "暂无可访问的宝宝空间";
}

function readBabySpaceCandidate(app: AppInstance): BabySpaceCandidate {
  const globalBabySpaceId = String(app.globalData.defaultBabySpaceId || "");
  if (globalBabySpaceId) {
    return { babySpaceId: globalBabySpaceId, source: "global" };
  }

  const preferredBabySpaceId = readPreferredBabySpaceId();
  if (preferredBabySpaceId) {
    return { babySpaceId: preferredBabySpaceId, source: "preferred" };
  }

  return { babySpaceId: "", source: "none" };
}

function clearCurrentBabySpace(app?: AppInstance) {
  if (app) {
    app.globalData.defaultBabySpaceId = "";
  }
  clearPreferredBabySpaceId();
  invalidateHomeCache();
  invalidateRecordsCache();
  invalidateMemberCache();
  invalidateBabySpaceCache();
  log.warn("currentBaby.clear", "current baby space cleared after access check");
}

function pickAccessibleBabySpaceId(babySpaces: BabySpaceListItem[], candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const babySpaceId = String(candidate || "");
    if (babySpaceId && babySpaces.some((space) => space.id === babySpaceId)) {
      return babySpaceId;
    }
  }

  return babySpaces[0]?.id || "";
}

function resolveAccessibleBabySpace(app: AppInstance, options: ResolveOptions = {}): Promise<{ babySpaceId: string; babySpaces: BabySpaceListItem[]; accessDenied: boolean }> {
  const preferredBabySpaceId = readPreferredBabySpaceId();
  const globalBabySpaceId = String(app.globalData.defaultBabySpaceId || "");
  const session = app.globalData.session as { defaultBabySpaceId?: string | null } | undefined;
  const sessionDefaultBabySpaceId = options.sessionDefaultBabySpaceId || session?.defaultBabySpaceId || "";
  const candidates = [
    preferredBabySpaceId,
    globalBabySpaceId,
    sessionDefaultBabySpaceId
  ];

  log.info("currentBaby.resolve.start", "resolve accessible baby space", {
    preferredBabySpaceId,
    globalBabySpaceId,
    sessionDefaultBabySpaceId
  });

  const shouldForceRefresh = Boolean(options.forceRefresh || (!preferredBabySpaceId && !globalBabySpaceId && !sessionDefaultBabySpaceId));
  return listBabySpaces({ forceRefresh: shouldForceRefresh }).then((result: { babySpaces: BabySpaceListItem[] }) => {
    const babySpaceId = pickAccessibleBabySpaceId(result.babySpaces, candidates);

    if (!babySpaceId) {
      clearCurrentBabySpace(app);
      log.warn("currentBaby.resolve.none", "no accessible baby space found");
      return {
        babySpaceId: "",
        babySpaces: result.babySpaces,
        accessDenied: candidates.some((candidate) => Boolean(candidate))
      };
    }

    app.globalData.defaultBabySpaceId = babySpaceId;
    savePreferredBabySpaceId(babySpaceId);
    log.info("currentBaby.resolve.ok", "accessible baby space resolved", { babySpaceId });
    return {
      babySpaceId,
      babySpaces: result.babySpaces,
      accessDenied: false
    };
  });
}

function isAccessDeniedError(error: unknown): boolean {
  const accessError = error as AccessError | undefined;
  const code = accessError?.code || "";
  const message = accessError?.message || "";
  return (
    code === "PERMISSION_DENIED" ||
    code === "BABY_SPACE_NOT_FOUND" ||
    code === "MEMBER_REMOVED" ||
    message.includes("PERMISSION_DENIED") ||
    message.includes("BABY_SPACE_NOT_FOUND") ||
    message.includes("MEMBER_REMOVED")
  );
}

function handleAccessDenied(app: AppInstance, error?: unknown): boolean {
  if (error && !isAccessDeniedError(error)) {
    return false;
  }

  clearCurrentBabySpace(app);
  log.warn("currentBaby.access_denied", "current baby access denied and cleared", { error });
  return true;
}

module.exports = {
  accessDeniedMessage,
  clearCurrentBabySpace,
  handleAccessDenied,
  isAccessDeniedError,
  noAccessibleBabyMessage,
  readBabySpaceCandidate,
  resolveAccessibleBabySpace
};
