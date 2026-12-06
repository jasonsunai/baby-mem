const { legalDocuments } = require("../../content/legalDocuments");
const { parseMarkdown } = require("../../utils/markdown");

type LegalDocumentType = "agreement" | "privacy";

Page({
  data: {
    documentTitle: "协议与政策",
    blocks: [] as Array<Record<string, unknown>>
  },

  onLoad(options: { type?: LegalDocumentType }) {
    const type = options.type === "privacy" ? "privacy" : "agreement";
    const document = legalDocuments[type];
    this.setData({
      documentTitle: document.title,
      blocks: parseMarkdown(document.content)
    });
    wx.setNavigationBarTitle({ title: document.title });
  }
});
