const LEGAL_AGREEMENT_VERSION = "2026-11-28";
const PRIVACY_POLICY_VERSION = "2026-11-28";

type LegalDocumentType = "agreement" | "privacy";

function createLegalConsentPayload(accepted?: boolean) {
  return {
    accepted: accepted === true,
    agreementVersion: LEGAL_AGREEMENT_VERSION,
    privacyPolicyVersion: PRIVACY_POLICY_VERSION
  };
}

function navigateToLegalDocument(type: LegalDocumentType) {
  wx.navigateTo({ url: `/pages/legal/index?type=${type}` });
}

module.exports = {
  createLegalConsentPayload,
  navigateToLegalDocument,
  LEGAL_AGREEMENT_VERSION,
  PRIVACY_POLICY_VERSION
};
