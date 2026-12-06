const PREFERRED_BABY_SPACE_ID_KEY = "baby-mem:preferredBabySpaceId";
const { createLogger } = require("./logger");
const log = createLogger("currentBabyPreference");

function readPreferredBabySpaceId(): string {
  try {
    const babySpaceId = String(wx.getStorageSync(PREFERRED_BABY_SPACE_ID_KEY) || "");
    log.info("preference.read", "read preferred baby space id", { babySpaceId, hasValue: Boolean(babySpaceId) });
    return babySpaceId;
  } catch (error) {
    log.warn("preference.read.failed", "read preferred baby space id failed", { error });
    return "";
  }
}

function savePreferredBabySpaceId(babySpaceId: string) {
  try {
    wx.setStorageSync(PREFERRED_BABY_SPACE_ID_KEY, babySpaceId);
    log.info("preference.save", "saved preferred baby space id", { babySpaceId });
  } catch (error) {
    // Storage can be unavailable in some dev-tool states; in-memory globalData still works.
    log.warn("preference.save.failed", "save preferred baby space id failed", { babySpaceId, error });
  }
}

function clearPreferredBabySpaceId() {
  try {
    wx.removeStorageSync(PREFERRED_BABY_SPACE_ID_KEY);
    log.info("preference.clear", "cleared preferred baby space id");
  } catch (error) {
    // Ignore storage cleanup failures; stale ids are validated against the server list on reload.
    log.warn("preference.clear.failed", "clear preferred baby space id failed", { error });
  }
}

module.exports = {
  PREFERRED_BABY_SPACE_ID_KEY,
  readPreferredBabySpaceId,
  savePreferredBabySpaceId,
  clearPreferredBabySpaceId
};
