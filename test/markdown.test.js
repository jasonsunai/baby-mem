const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { parseInline, parseMarkdown } = require("../src/miniprogram/utils/markdown.ts");

const rootDir = path.resolve(__dirname, "..");
const userAgreementPath = path.join(rootDir, "docs", "USER_AGREEMENT.md");
const privacyPolicyPath = path.join(rootDir, "docs", "PRIVACY_POLICY.md");

test("parseInline splits text and code runs and preserves order", () => {
  const runs = parseInline("微信标识 `openid` 和 `unionid` 是关键");
  assert.deepEqual(runs, [
    { type: "text", value: "微信标识 " },
    { type: "code", value: "openid" },
    { type: "text", value: " 和 " },
    { type: "code", value: "unionid" },
    { type: "text", value: " 是关键" }
  ]);
});

test("parseInline returns single text run when there is no code", () => {
  const runs = parseInline("纯文本段落");
  assert.deepEqual(runs, [{ type: "text", value: "纯文本段落" }]);
});

test("parseInline handles code at start and end", () => {
  assert.deepEqual(parseInline("`a` 中间"), [
    { type: "code", value: "a" },
    { type: "text", value: " 中间" }
  ]);
  assert.deepEqual(parseInline("结尾 `b`"), [
    { type: "text", value: "结尾 " },
    { type: "code", value: "b" }
  ]);
});

test("parseMarkdown classifies H1 H2 H3 blockquote ul and paragraph", () => {
  const md = [
    "# 一级标题",
    "## 二级标题",
    "### 三级标题",
    "> 引用 A",
    "> 引用 B",
    "- 列表 1",
    "- 列表 2 `code`",
    "普通段落第一行",
    "普通段落第二行"
  ].join("\n");
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 6);
  assert.deepEqual(blocks[0], { type: "h1", runs: [{ type: "text", value: "一级标题" }] });
  assert.deepEqual(blocks[1], { type: "h2", runs: [{ type: "text", value: "二级标题" }] });
  assert.deepEqual(blocks[2], { type: "h3", runs: [{ type: "text", value: "三级标题" }] });
  assert.equal(blocks[3].type, "blockquote");
  assert.equal(blocks[3].runs.length, 1);
  assert.equal(blocks[3].runs[0].value, "引用 A 引用 B");
  assert.equal(blocks[4].type, "ul");
  assert.equal(blocks[4].items.length, 2);
  assert.deepEqual(blocks[4].items[0], [{ type: "text", value: "列表 1" }]);
  assert.deepEqual(blocks[4].items[1][0], { type: "text", value: "列表 2 " });
  assert.deepEqual(blocks[4].items[1][1], { type: "code", value: "code" });
  assert.equal(blocks[5].type, "p");
  assert.equal(blocks[5].runs[0].value, "普通段落第一行 普通段落第二行");
});

test("parseMarkdown treats # without space as a paragraph and ## with space as h2", () => {
  const md = "\n\n#hashtag 不是标题\n\n## 也不是\n";
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, "p");
  assert.equal(blocks[0].runs[0].value, "#hashtag 不是标题");
  assert.equal(blocks[1].type, "h2");
  assert.equal(blocks[1].runs[0].value, "也不是");
});

test("parseMarkdown returns empty array for empty or whitespace-only input", () => {
  assert.deepEqual(parseMarkdown(""), []);
  assert.deepEqual(parseMarkdown("   \n\n  \n"), []);
});

test("parseMarkdown stops paragraph at heading quote or list marker", () => {
  const md = "段落首行\n段落续行\n## 下一节\n- 列表项";
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, "p");
  assert.equal(blocks[0].runs[0].value, "段落首行 段落续行");
  assert.equal(blocks[1].type, "h2");
  assert.equal(blocks[2].type, "ul");
});

test("parseMarkdown keeps consecutive list items in one ul block", () => {
  const md = "- a\n- b\n- c\n\nx";
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, "ul");
  assert.equal(blocks[0].items.length, 3);
  assert.equal(blocks[1].type, "p");
});

test("parseMarkdown parses the real user agreement document", () => {
  const userAgreement = fs.readFileSync(userAgreementPath, "utf8");
  const ua = parseMarkdown(userAgreement);

  assert.equal(ua[0].type, "h1");
  assert.equal(ua[0].runs[0].value, "奇宝记小程序用户协议");
  assert.equal(ua[1].type, "blockquote");
  assert.ok(ua[1].runs[0].value.includes("最近更新日期"));
  assert.ok(ua.some((b) => b.type === "h2"));
  assert.ok(ua.some((b) => b.type === "h3"));
  assert.ok(ua.some((b) => b.type === "ul"));
  assert.ok(ua.some((b) => b.type === "p"));
});

test("parseMarkdown parses the real privacy policy document with inline code", () => {
  const privacyPolicy = fs.readFileSync(privacyPolicyPath, "utf8");
  const pp = parseMarkdown(privacyPolicy);

  assert.equal(pp[0].type, "h1");
  assert.equal(pp[0].runs[0].value, "奇宝记小程序隐私政策");
  assert.equal(pp[1].type, "blockquote");
  assert.ok(pp[1].runs[0].value.includes("最近更新日期"));
  assert.ok(pp.some((b) => b.type === "h2"));
  assert.ok(pp.some((b) => b.type === "h3"));
  assert.ok(pp.some((b) => b.type === "ul"));

  // 隐私政策里出现 `openid` 行内代码，必须被解析成 code run
  const codeRun = pp
    .flatMap((b) => (b.type === "ul" ? b.items.flat() : b.runs || []))
    .find((r) => r.type === "code" && r.value === "openid");
  assert.ok(codeRun, "privacy policy should contain an openid inline code run");
});

test("legalDocuments.ts content matches the latest markdown source files", () => {
  const userAgreement = fs.readFileSync(userAgreementPath, "utf8");
  const privacyPolicy = fs.readFileSync(privacyPolicyPath, "utf8");
  const { legalDocuments } = require("../src/miniprogram/content/legalDocuments.ts");
  // 重新解析内嵌文本，结构必须与源 md 解析结果一致
  assert.deepEqual(parseMarkdown(legalDocuments.agreement.content), parseMarkdown(userAgreement));
  assert.deepEqual(parseMarkdown(legalDocuments.privacy.content), parseMarkdown(privacyPolicy));
});
