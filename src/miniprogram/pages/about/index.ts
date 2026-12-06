const { navigateToLegalDocument } = require("../../services/legalConsent");

Page({
  openUserAgreement() {
    navigateToLegalDocument("agreement");
  },

  openPrivacyPolicy() {
    navigateToLegalDocument("privacy");
  }
});
