const { bootstrap } = require("./authService");
const { preloadBabySpaces } = require("./babySpaceService");
const { resolveAccessibleBabySpace } = require("./currentBabySpace");
const { createLogger } = require("./logger");
const log = createLogger("sessionBootstrap");

type AppInstance = {
  globalData: Record<string, unknown>;
};

type LaunchOptions = {
  path?: string;
};

type Session = {
  defaultBabySpaceId: string | null;
  nickname?: string;
  avatarUrl?: string;
  avatarFileId?: string;
  avatarDisplayUrl?: string;
  updatedAt?: string;
  babySpaces?: unknown[];
};

function profileAvatarFields(session: Session): Pick<Session, "avatarFileId" | "avatarUrl" | "avatarDisplayUrl"> {
  const avatarFileId = session.avatarFileId || session.avatarUrl || "";
  return {
    avatarFileId,
    avatarUrl: session.avatarUrl || avatarFileId,
    avatarDisplayUrl: session.avatarDisplayUrl || ""
  };
}

function profileTimestamp(session?: Session): number {
  const timestamp = new Date(session?.updatedAt || "").getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function mergeSession(current: Session | undefined, incoming: Session): Session {
  if (!current || profileTimestamp(incoming) >= profileTimestamp(current)) {
    return { ...(current || {}), ...incoming, ...profileAvatarFields(incoming) };
  }

  return {
    ...incoming,
    nickname: current.nickname,
    ...profileAvatarFields(current),
    updatedAt: current.updatedAt
  };
}

function publishSessionSeed(app: AppInstance, session: Session): Session {
  const current = app.globalData.session as Session | undefined;
  const mergedSession = mergeSession(current, session);
  app.globalData.session = mergedSession;
  app.globalData.defaultBabySpaceId = "";
  if (mergedSession.babySpaces && mergedSession.babySpaces.length > 0) {
    preloadBabySpaces(mergedSession.babySpaces);
  }
  log.info("session.seed.published", "session baby seed published", {
    durationMs: 0,
    hasBabySeed: Boolean(mergedSession.babySpaces?.length),
    babySeedCount: mergedSession.babySpaces?.length || 0
  });
  return mergedSession;
}

async function completeSessionAccess(app: AppInstance, session: Session, mergedSession: Session) {
  const access = await resolveAccessibleBabySpace(app, { sessionDefaultBabySpaceId: session.defaultBabySpaceId });
  const latestSession = app.globalData.session as Session | undefined;
  const latestIsNewer = profileTimestamp(latestSession) > profileTimestamp(mergedSession);
  log.info("session.apply", "session applied", {
    sessionDefaultBabySpaceId: mergedSession.defaultBabySpaceId,
    finalDefaultBabySpaceId: access.babySpaceId,
    preloadedBabySpaces: Boolean(mergedSession.babySpaces),
    keptNewerProfile: latestIsNewer
  });
  return latestIsNewer ? latestSession : mergedSession;
}

function startAuthBootstrap(app: AppInstance): Promise<Session | null> {
  app.globalData.authDeferredForInvite = false;
  app.globalData.authReadyDone = false;
  app.globalData.authLoadState = "loading";
  delete app.globalData.authErrorCode;
  const startedAt = Date.now();
  log.info("session.bootstrap.start", "auth bootstrap start");
  const bootstrapResult = bootstrap().then((session: Session) => {
    log.info("session.bootstrap.returned", "auth bootstrap returned", { durationMs: Date.now() - startedAt, hasBabySeed: Boolean(session.babySpaces?.length) });
    return session;
  });
  const publishedSeed = bootstrapResult.then((session) => ({ session, mergedSession: publishSessionSeed(app, session) }));
  const sessionSeedReady = publishedSeed
    .then(({ mergedSession }) => mergedSession)
    .catch((error: unknown) => {
      app.globalData.authLoadState = "error";
      app.globalData.authErrorCode = error instanceof Error && error.message ? error.message : "AUTH_BOOTSTRAP_FAILED";
      log.error("session.seed.failed", "session seed publish failed", { durationMs: Date.now() - startedAt, error });
      return null;
    });
  app.globalData.sessionSeedReady = sessionSeedReady;

  const authReady = publishedSeed
    .then(({ session, mergedSession }) => completeSessionAccess(app, session, mergedSession))
    .catch((error: unknown) => {
      console.error("auth.bootstrap failed", error);
      app.globalData.authLoadState = "error";
      app.globalData.authErrorCode = error instanceof Error && error.message ? error.message : "AUTH_BOOTSTRAP_FAILED";
      log.error("session.bootstrap.failed", "auth bootstrap failed", { durationMs: Date.now() - startedAt, error });
      return null;
    })
    .finally(() => {
      app.globalData.authReadyDone = true;
      if (app.globalData.authLoadState !== "error") {
        app.globalData.authLoadState = "ready";
      }
      log.info("session.bootstrap.done", "auth bootstrap done", {
        durationMs: Date.now() - startedAt,
        hasDefaultBabySpaceId: Boolean(app.globalData.defaultBabySpaceId)
      });
    });

  app.globalData.authReady = authReady;
  return authReady;
}

function completeAuthWithoutBootstrap(app: AppInstance) {
  app.globalData.authDeferredForInvite = true;
  app.globalData.sessionSeedReady = Promise.resolve(null);
  app.globalData.authReady = Promise.resolve(null);
  app.globalData.authReadyDone = true;
  app.globalData.authLoadState = "deferred";
  delete app.globalData.authErrorCode;
  log.info("session.bootstrap.deferred", "auth bootstrap deferred for invite launch");
}

function isInviteLaunch(options?: LaunchOptions): boolean {
  const launchPath = String(options?.path || "").replace(/^\/+/, "").split("?")[0];
  return launchPath === "pages/invite/index";
}

module.exports = {
  completeAuthWithoutBootstrap,
  isInviteLaunch,
  mergeSession,
  startAuthBootstrap
};
