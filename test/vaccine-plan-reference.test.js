const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const { compileFunction } = require("node:vm");

const filename = path.resolve(__dirname, "../src/miniprogram/utils/vaccinePlan.ts");
const source = fs.readFileSync(filename, "utf8").replace(/^export \{\};$/m, "");
const vaccineModule = { exports: {} };
compileFunction(stripTypeScriptTypes(source), ["module"], { filename })(vaccineModule);
const { emptyState, paidItems, planItems } = vaccineModule.exports;

test("内置疫苗模板可用于接种计划和自费项目选择", () => {
  const birthday = "2026-01-01";
  const state = emptyState();
  const free = planItems(birthday, "female", state);
  const paid = paidItems(birthday, state);
  const items = [...free, ...paid];

  assert.equal(items.length, 64);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  assert.ok(free.every((item) => !item.paid));
  assert.ok(paid.every((item) => item.paid && !item.added));
  for (const item of items) {
    assert.ok(item.name && item.id, "每项需要名称和 ID");
    assert.ok(Number.isInteger(item.dose) && item.dose >= 1 && item.dose <= item.totalDoses, item.id);
    assert.ok(Number.isInteger(item.totalDoses) && Number.isFinite(item.ageMonths) && item.ageMonths >= 0, item.id);
    assert.match(item.date, /^\d{4}-\d{2}-\d{2}$/, item.id);
  }

  assert.equal(free.find((item) => item.id === "hepb-1").date, birthday);
  assert.deepEqual(free.filter((item) => item.id.startsWith("hpv-")).map((item) => item.dose), [1, 2]);
  assert.ok(planItems(birthday, "male", state).every((item) => !item.id.startsWith("hpv-")));
  assert.ok(planItems(birthday, "female", { ...state, paidIds: ["rota-1"] })
    .some((item) => item.id === "rota-1" && item.paid));
});
