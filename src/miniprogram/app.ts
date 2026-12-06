const { getCloudEnvId, getRuntimeEnv } = require("./config/env");
const { createLogger } = require("./services/logger");
const { completeAuthWithoutBootstrap, isInviteLaunch, startAuthBootstrap } = require("./services/sessionBootstrap");

const appEnv = getRuntimeEnv();
const cloudEnvId = getCloudEnvId(appEnv);
const log = createLogger("app");

App({
  globalData: {
    appEnv,
    cloudEnvId,
    sessionSeedReady: Promise.resolve(null),
    authReady: Promise.resolve(null),
    authReadyDone: false,
    authDeferredForInvite: false,
    authLoadState: "idle",
    authErrorCode: ""
  },

  onLaunch(options?: { path?: string }) {
    log.info("app.launch.start", "app launch", {
      path: options?.path || "",
      appEnv,
      hasCloudEnvId: Boolean(cloudEnvId)
    });

    if (!wx.cloud) {
      console.error("请使用支持云开发的微信基础库版本。");
      log.error("app.cloud.unavailable", "wx.cloud unavailable");
      this.globalData.sessionSeedReady = Promise.resolve(null);
      this.globalData.authLoadState = "error";
      this.globalData.authErrorCode = "CLOUD_UNAVAILABLE";
      this.globalData.authReadyDone = true;
      return;
    }

    if (!cloudEnvId) {
      console.error("未配置云开发环境，无法启动用户认证。请配置 src/miniprogram/config/env.ts 中的真实环境 ID。");
      log.error("app.cloud.env_missing", "cloud env missing, auth bootstrap blocked", { appEnv });
      this.globalData.sessionSeedReady = Promise.resolve(null);
      this.globalData.authLoadState = "error";
      this.globalData.authErrorCode = "CLOUD_ENV_MISSING";
      this.globalData.authReadyDone = true;
      return;
    }

    wx.cloud.init({
      env: cloudEnvId,
      traceUser: true
    });

    if (isInviteLaunch(options)) {
      log.info("app.launch.invite", "invite launch, defer auth bootstrap", { path: options?.path || "" });
      completeAuthWithoutBootstrap(this);
      return;
    }

    log.info("app.auth.bootstrap.start", "start auth bootstrap from app launch");
    startAuthBootstrap(this);
  }
});
