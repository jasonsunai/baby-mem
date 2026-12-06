const crypto = require("crypto");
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

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createToken() {
  return crypto.randomBytes(12).toString("base64url");
}

function addHours(isoTime, hours) {
  return new Date(new Date(isoTime).getTime() + hours * 3600000).toISOString();
}

function isExpired(invite, nowIso) {
  return Boolean(invite.expiresAt && invite.expiresAt <= nowIso);
}

function isInviteUsable(invite, nowIso) {
  return invite && invite.status === "active" && !isExpired(invite, nowIso) && Number(invite.usedCount || 0) < Number(invite.maxUses || 1);
}

function unavailableStatus(invite, nowIso) {
  if (!invite) {
    return "notFound";
  }
  if (invite.status === "revoked") {
    return "revoked";
  }
  if (isExpired(invite, nowIso)) {
    return "expired";
  }
  if (Number(invite.usedCount || 0) >= Number(invite.maxUses || 1)) {
    return "usedUp";
  }
  return invite.status || "invalid";
}

function profileName(user) {
  return user ? user.nickname || user.nickName || "" : "";
}

function profileAvatar(user) {
  return user ? user.avatarUrl || user.avatar || "" : "";
}

function hasProfile(user) {
  return Boolean(profileName(user));
}

const LEGAL_AGREEMENT_VERSION = "2026-11-28";
const PREVIOUS_LEGAL_AGREEMENT_VERSION = "2026-07-03";
const PRIVACY_POLICY_VERSION = "2026-11-28";
const PREVIOUS_PRIVACY_POLICY_VERSION = "2026-07-03";

function normalizeLegalConsent(input) {
  const consent = input.legalConsent || {};
  if (consent.accepted !== true) {
    throw new Error("LEGAL_CONSENT_REQUIRED");
  }

  return {
    agreementVersion: consent.agreementVersion === LEGAL_AGREEMENT_VERSION
      ? LEGAL_AGREEMENT_VERSION
      : PREVIOUS_LEGAL_AGREEMENT_VERSION,
    privacyPolicyVersion: consent.privacyPolicyVersion === PRIVACY_POLICY_VERSION
      ? PRIVACY_POLICY_VERSION
      : PREVIOUS_PRIVACY_POLICY_VERSION
  };
}

function createMain(deps) {
  const db = deps.db;
  const getWXContext = deps.getWXContext;
  const now = deps.now || (() => new Date().toISOString());
  const generateToken = deps.generateToken || createToken;
  const log = createCloudLogger("cloud.invite", Boolean(deps.enableLogs));

  async function resolveCurrentUser() {
    const wxContext = getWXContext();
    const openid = wxContext.OPENID;
    if (!openid) {
      throw new Error("OPENID_NOT_FOUND");
    }

    const result = await db.collection("users").where({ openid }).limit(1).get();
    if (!result.data || !result.data[0]) {
      const timestamp = now();
      const user = {
        openid,
        unionid: wxContext.UNIONID || "",
        nickname: "",
        avatarUrl: "",
        createdAt: timestamp,
        updatedAt: timestamp
      };
      const created = await db.collection("users").add({ data: user });
      return {
        _id: created._id,
        ...user
      };
    }

    return result.data[0];
  }

  async function assertAdmin(userId, babySpaceId) {
    const result = await db
      .collection("members")
      .where({ userId, babySpaceId, status: "active", role: "admin" })
      .limit(1)
      .get();

    if (!result.data || !result.data[0]) {
      throw new Error("ADMIN_REQUIRED");
    }

    return result.data[0];
  }

  async function findInviteByToken(token) {
    if (!token) {
      throw new Error("INVITE_TOKEN_REQUIRED");
    }

    const result = await db.collection("invites").where({ tokenHash: hashToken(token) }).limit(1).get();
    const invite = result.data && result.data[0];
    if (!invite) {
      throw new Error("INVITE_NOT_FOUND");
    }

    return invite;
  }

  async function createInvite(input, currentUser) {
    const babySpaceId = input.babySpaceId;
    if (!babySpaceId) {
      throw new Error("BABY_SPACE_ID_REQUIRED");
    }

    await assertAdmin(currentUser._id, babySpaceId);

    const timestamp = now();
    const token = generateToken();
    const invite = {
      babySpaceId,
      tokenHash: hashToken(token),
      createdBy: currentUser._id,
      expiresAt: input.expiresAt || addHours(timestamp, 24),
      maxUses: Number(input.maxUses || 10),
      usedCount: 0,
      status: "active",
      revokedAt: null,
      createdAt: timestamp
    };
    const created = await db.collection("invites").add({ data: invite });

    return {
      id: created._id,
      token,
      expiresAt: invite.expiresAt,
      maxUses: invite.maxUses
    };
  }

  async function revokeInvite(input, currentUser) {
    const invite = input.inviteId
      ? (await db.collection("invites").where({ _id: input.inviteId }).limit(1).get()).data[0]
      : await findInviteByToken(input.token);
    if (!invite) {
      throw new Error("INVITE_NOT_FOUND");
    }

    await assertAdmin(currentUser._id, invite.babySpaceId);
    const patch = {
      status: "revoked",
      revokedAt: now(),
      revokedBy: currentUser._id
    };
    await db.collection("invites").where({ _id: invite._id }).update({ data: patch });
    return {
      id: invite._id,
      ...invite,
      ...patch
    };
  }

  async function resolveInvite(input, currentUser) {
    const invite = await findInviteByToken(input.token);
    const timestamp = now();
    const usable = isInviteUsable(invite, timestamp);
    const memberResult = await db
      .collection("members")
      .where({ babySpaceId: invite.babySpaceId, userId: currentUser._id })
      .limit(1)
      .get();
    const member = memberResult.data && memberResult.data[0];

    return {
      valid: usable,
      status: usable ? "active" : unavailableStatus(invite, timestamp),
      babySpaceId: member && member.status === "active" ? invite.babySpaceId : null,
      memberStatus: member ? member.status : "none",
      inviterUserId: invite.createdBy,
      requiresApproval: true,
      profileRequired: !hasProfile(currentUser)
    };
  }

  async function recordLegalConsent(input) {
    await db.collection("auditLogs").add({
      data: {
        type: "legalConsent",
        action: input.action,
        userId: input.userId,
        babySpaceId: input.babySpaceId,
        memberId: input.memberId,
        inviteId: input.inviteId,
        agreementVersion: input.agreementVersion,
        privacyPolicyVersion: input.privacyPolicyVersion,
        acceptedAt: input.acceptedAt,
        createdAt: input.acceptedAt
      }
    });
  }

  async function acceptInvite(input, currentUser) {
    const invite = await findInviteByToken(input.token);
    const timestamp = now();
    if (!isInviteUsable(invite, timestamp)) {
      throw new Error("INVITE_UNAVAILABLE");
    }
    const legalConsent = normalizeLegalConsent(input);
    const relation = input.relation || "";
    if (relation && !["father", "mother", "grandpa", "grandma", "maternalGrandma", "maternalGrandpa", "nanny"].includes(relation)) {
      throw new Error("INVALID_RELATION");
    }

    const existingResult = await db
      .collection("members")
      .where({ babySpaceId: invite.babySpaceId, userId: currentUser._id })
      .limit(1)
      .get();
    const existing = existingResult.data && existingResult.data[0];

    if (existing) {
      if (existing.status === "active") {
        return existing;
      }

      const storedDisplayName = existing.displayName && existing.displayName !== existing.userId ? existing.displayName : "";
      const patch = {
        status: "pending",
        displayName: profileName(currentUser) || storedDisplayName || "",
        avatarUrl: profileAvatar(currentUser) || existing.avatarUrl || "",
        relation,
        requestedAt: timestamp,
        rejectedAt: null,
        removedAt: null
      };
      await db.collection("members").where({ _id: existing._id }).update({ data: patch });
      await recordLegalConsent({
        action: "invite.accept",
        userId: currentUser._id,
        babySpaceId: invite.babySpaceId,
        memberId: existing._id,
        inviteId: invite._id,
        agreementVersion: legalConsent.agreementVersion,
        privacyPolicyVersion: legalConsent.privacyPolicyVersion,
        acceptedAt: timestamp
      });
      return {
        ...existing,
        ...patch
      };
    }

    const member = {
      babySpaceId: invite.babySpaceId,
      userId: currentUser._id,
      displayName: profileName(currentUser),
      avatarUrl: profileAvatar(currentUser),
      relation,
      role: "member",
      status: "pending",
      requestedAt: timestamp,
      joinedAt: null,
      approvedBy: null,
      approvedAt: null,
      rejectedAt: null,
      removedAt: null
    };
    const created = await db.collection("members").add({ data: member });
    await db.collection("invites").where({ _id: invite._id }).update({ data: { usedCount: Number(invite.usedCount || 0) + 1 } });
    await recordLegalConsent({
      action: "invite.accept",
      userId: currentUser._id,
      babySpaceId: invite.babySpaceId,
      memberId: created._id,
      inviteId: invite._id,
      agreementVersion: legalConsent.agreementVersion,
      privacyPolicyVersion: legalConsent.privacyPolicyVersion,
      acceptedAt: timestamp
    });

    return {
      _id: created._id,
      ...member
    };
  }

  return async function main(event = {}) {
    const action = event.action || "ping";
    const startedAt = Date.now();
    try {
      if (action === "ping") {
        log.info("invite.ping", "invite ping", { durationMs: Date.now() - startedAt });
        return success({ functionName: "invite", action });
      }

      log.info(`invite.${action}.start`, "invite action start", { action, input: event.input || event.data || {} });
      const currentUser = await resolveCurrentUser();
      const input = event.input || event.data || {};

      if (action === "create") {
        const invite = await createInvite(input, currentUser);
        log.info("invite.create.ok", "invite create ok", { userId: currentUser._id, babySpaceId: input.babySpaceId, inviteId: invite.id, durationMs: Date.now() - startedAt });
        return success({ invite });
      }

      if (action === "resolve") {
        const invite = await resolveInvite(input, currentUser);
        log.info("invite.resolve.ok", "invite resolve ok", { userId: currentUser._id, valid: invite.valid, status: invite.status, memberStatus: invite.memberStatus, babySpaceId: invite.babySpaceId, durationMs: Date.now() - startedAt });
        return success({ invite });
      }

      if (action === "accept") {
        const member = await acceptInvite(input, currentUser);
        log.info("invite.accept.ok", "invite accept ok", { userId: currentUser._id, babySpaceId: member.babySpaceId, memberId: member._id, status: member.status, durationMs: Date.now() - startedAt });
        return success({ member });
      }

      if (action === "revoke") {
        const invite = await revokeInvite(input, currentUser);
        log.warn("invite.revoke.ok", "invite revoke ok", { userId: currentUser._id, babySpaceId: invite.babySpaceId, inviteId: invite.id || invite._id, durationMs: Date.now() - startedAt });
        return success({ invite });
      }

      log.warn("invite.unknown", "unknown invite action", { action, durationMs: Date.now() - startedAt });
      return failure("UNKNOWN_ACTION", `Unsupported invite action: ${action}`);
    } catch (error) {
      log.error(`invite.${action}.failed`, "invite action failed", { action, durationMs: Date.now() - startedAt, error });
      return failure(error.message || "INTERNAL_ERROR", "invite action failed");
    }
  };
}


module.exports = { createMain, hashToken };
