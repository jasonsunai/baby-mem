const ACTIVE_STATUS = "active";
const ADMIN_ROLE = "admin";

function isActiveMember(member) {
  return Boolean(member && member.status === ACTIVE_STATUS);
}

function isAdmin(member) {
  return isActiveMember(member) && member.role === ADMIN_ROLE;
}

function canReadSpace(member) {
  return isActiveMember(member);
}

function canCreateRecord(member) {
  return isActiveMember(member);
}

function canEditRecord(member, record, userId) {
  if (!isActiveMember(member) || !record || record.deletedAt) {
    return false;
  }

  return isAdmin(member) || record.createdBy === userId;
}

module.exports = {
  canCreateRecord,
  canEditRecord,
  canReadSpace,
  isActiveMember,
  isAdmin
};
