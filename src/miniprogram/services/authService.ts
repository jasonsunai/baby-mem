const { callCloudFunction } = require("./cloud");
const { createLogger } = require("./logger");
const log = createLogger("authService");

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

type Session = {
  userId: string;
  openid: string;
  unionid: string;
  nickname?: string;
  avatarUrl?: string;
  avatarFileId?: string;
  avatarDisplayUrl?: string;
  updatedAt?: string;
  defaultBabySpaceId: string | null;
  babySpaces?: BabySpaceListItem[];
};

type ProfilePatch = {
  nickname?: string;
  avatarFileId?: string;
  avatarUrl?: string;
};

type ProfileUpdateResponse = {
  confirmed: boolean;
  memberMirrorSynced?: boolean;
  user: Omit<Session, "defaultBabySpaceId"> & {
    avatarUrl: string;
    avatarFileId: string;
    avatarDisplayUrl: string;
    nickname: string;
    updatedAt: string;
  };
};

function profileSaveUnconfirmed(message = "PROFILE_SAVE_UNCONFIRMED"): Error & { code: string } {
  const error = new Error(message) as Error & { code: string };
  error.code = "PROFILE_SAVE_UNCONFIRMED";
  return error;
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function assertConfirmedProfileResponse(result: ProfileUpdateResponse, profile: ProfilePatch): ProfileUpdateResponse {
  const user = result && result.user;
  const requiredUserFields = ["userId", "nickname", "avatarUrl", "avatarFileId", "avatarDisplayUrl", "updatedAt"];
  if (!result || result.confirmed !== true || !user || requiredUserFields.some((field) => !hasOwn(user, field))) {
    throw profileSaveUnconfirmed();
  }

  if (hasOwn(profile, "nickname") && user.nickname !== String(profile.nickname || "").trim()) {
    throw profileSaveUnconfirmed();
  }

  const requestedAvatarFileId = hasOwn(profile, "avatarFileId") ? profile.avatarFileId : profile.avatarUrl;
  if (requestedAvatarFileId !== undefined && user.avatarFileId !== String(requestedAvatarFileId || "").trim()) {
    throw profileSaveUnconfirmed();
  }

  return result;
}

function bootstrap(): Promise<Session> {
  log.info("auth.bootstrap.start", "bootstrap requested");
  return callCloudFunction<Session>("auth", "bootstrap");
}

async function updateProfile(profile: ProfilePatch): Promise<ProfileUpdateResponse> {
  log.info("auth.updateProfile.start", "update profile requested", {
    hasNickname: Boolean(profile.nickname),
    hasAvatarFileId: Boolean(profile.avatarFileId || profile.avatarUrl)
  });
  const request = { ...profile };
  if (!hasOwn(request, "avatarFileId") && hasOwn(request, "avatarUrl")) {
    request.avatarUrl = String(request.avatarUrl || "").trim();
  }
  const result = await callCloudFunction<ProfileUpdateResponse>("auth", "updateProfile", request);
  return assertConfirmedProfileResponse(result, request);
}

module.exports = {
  bootstrap,
  updateProfile
};
