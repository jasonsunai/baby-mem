// 轻量 markdown 解析器，覆盖协议/政策文档用到的语法子集：
// - H1 / H2 / H3
// - 引用块（连续 "> " 行合并为一个块）
// - 无序列表（连续 "- " 行合并为一个块）
// - 普通段落
// - 行内代码：反引号包裹的 `code` 片段
// 输出结构化 blocks 数组，交给 WXML 按 type 渲染。
// 写法保持纯 JS（与 utils/displayTime.ts 一致），方便 node --test 直接加载。

function parseInline(input) {
  const runs = [];
  let rest = input;
  while (rest.length > 0) {
    const match = rest.match(/`([^`]+)`/);
    if (!match || match.index === undefined) {
      runs.push({ type: "text", value: rest });
      break;
    }
    if (match.index > 0) {
      runs.push({ type: "text", value: rest.slice(0, match.index) });
    }
    runs.push({ type: "code", value: match[1] });
    rest = rest.slice(match.index + match[0].length);
  }
  return runs;
}

function trimRight(line) {
  return line.replace(/\s+$/, "");
}

function isSpecialLine(line) {
  return line.startsWith("# ") || line.startsWith("## ") || line.startsWith("### ") || line.startsWith("> ") || line.startsWith("- ");
}

function parseMarkdown(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = trimRight(lines[i]);
    if (trimmed.length === 0) {
      i += 1;
      continue;
    }
    if (trimmed.startsWith("### ")) {
      blocks.push({ type: "h3", runs: parseInline(trimmed.slice(4)) });
      i += 1;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      blocks.push({ type: "h2", runs: parseInline(trimmed.slice(3)) });
      i += 1;
      continue;
    }
    if (trimmed.startsWith("# ")) {
      blocks.push({ type: "h1", runs: parseInline(trimmed.slice(2)) });
      i += 1;
      continue;
    }
    if (trimmed.startsWith("> ")) {
      const collected = [];
      while (i < lines.length) {
        const t = trimRight(lines[i]);
        if (!t.startsWith("> ")) break;
        collected.push(t.slice(2));
        i += 1;
      }
      blocks.push({ type: "blockquote", runs: parseInline(collected.join(" ")) });
      continue;
    }
    if (trimmed.startsWith("- ")) {
      const items = [];
      while (i < lines.length) {
        const t = trimRight(lines[i]);
        if (!t.startsWith("- ")) break;
        items.push(parseInline(t.slice(2)));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }
    // 段落：收集连续的非空、非特殊行
    const para = [];
    while (i < lines.length) {
      const t = trimRight(lines[i]);
      if (t.length === 0) break;
      if (isSpecialLine(t)) break;
      para.push(t);
      i += 1;
    }
    blocks.push({ type: "p", runs: parseInline(para.join(" ")) });
  }
  return blocks;
}

module.exports = { parseMarkdown, parseInline };
