const { callCloudFunction } = require("./cloud");
const { createLogger } = require("./logger");
const { createLegalConsentPayload } = require("./legalConsent");
const log = createLogger("inviteService");

type InviteInfo = {
  id: string;
  token: string;
  expiresAt: string;
  maxUses: number;
};

type MemberRelation = "father" | "mother" | "grandpa" | "grandma" | "maternalGrandma" | "maternalGrandpa" | "nanny";

type ResolvedInvite = {
  valid: boolean;
  status: string;
  babySpaceId: string | null;
  memberStatus: "none" | "pending" | "active" | "removed" | "rejected";
  inviterUserId: string;
  requiresApproval: boolean;
  profileRequired: boolean;
};

function createInvite(babySpaceId: string): Promise<{ invite: InviteInfo }> {
  log.info("invite.create.start", "create invite requested", { babySpaceId });
  return callCloudFunction<{ invite: InviteInfo }>("invite", "create", { babySpaceId }).then((result) => {
    log.info("invite.create.ok", "invite created", { babySpaceId, inviteId: result.invite.id, expiresAt: result.invite.expiresAt, maxUses: result.invite.maxUses });
    return result;
  });
}

function resolveInvite(token: string): Promise<{ invite: ResolvedInvite }> {
  log.info("invite.resolve.start", "resolve invite requested", { hasToken: Boolean(token) });
  return callCloudFunction<{ invite: ResolvedInvite }>("invite", "resolve", { token }).then((result) => {
    log.info("invite.resolve.ok", "invite resolved", {
      valid: result.invite.valid,
      status: result.invite.status,
      memberStatus: result.invite.memberStatus,
      babySpaceId: result.invite.babySpaceId
    });
    return result;
  });
}

function acceptInvite(token: string, relation?: MemberRelation, legalConsentAccepted?: boolean) {
  log.info("invite.accept.start", "accept invite requested", { hasToken: Boolean(token), relation });
  return callCloudFunction("invite", "accept", {
    token,
    relation,
    legalConsent: createLegalConsentPayload(legalConsentAccepted)
  }).then((result) => {
    log.info("invite.accept.ok", "invite accepted or request submitted", { relation });
    return result;
  });
}

function revokeInvite(inviteId?: string, token?: string): Promise<{ invite: { id: string; status: string; revokedAt: string } }> {
  log.warn("invite.revoke.start", "revoke invite requested", { inviteId, hasToken: Boolean(token) });
  return callCloudFunction<{ invite: { id: string; status: string; revokedAt: string } }>("invite", "revoke", { inviteId, token }).then((result) => {
    log.warn("invite.revoke.ok", "invite revoked", { inviteId: result.invite.id, status: result.invite.status, revokedAt: result.invite.revokedAt });
    return result;
  });
}

type StoredInvite = {
  token: string;
  id: string;
  expiresAt: string;
};

function inviteStorageKey(babySpaceId: string): string {
  return "invite:" + babySpaceId;
}

function saveInvite(babySpaceId: string, invite: StoredInvite): void {
  try {
    wx.setStorageSync(inviteStorageKey(babySpaceId), invite);
  } catch (error) {
    log.warn("invite.save.failed", "failed to persist invite to local storage", { babySpaceId, error });
  }
}

function readInvite(babySpaceId: string): StoredInvite | null {
  try {
    const stored = wx.getStorageSync(inviteStorageKey(babySpaceId));
    if (stored && stored.token) {
      return stored as StoredInvite;
    }
  } catch (error) {
    log.warn("invite.read.failed", "failed to read invite from local storage", { babySpaceId, error });
  }
  return null;
}

function clearInvite(babySpaceId: string): void {
  try {
    wx.removeStorageSync(inviteStorageKey(babySpaceId));
  } catch (error) {
    log.warn("invite.clear.failed", "failed to clear invite from local storage", { babySpaceId, error });
  }
}

module.exports = {
  acceptInvite,
  createInvite,
  revokeInvite,
  resolveInvite,
  saveInvite,
  readInvite,
  clearInvite
};
