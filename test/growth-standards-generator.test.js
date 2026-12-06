const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const pythonCandidates = [
  process.env.GROWTH_STANDARDS_PYTHON,
  path.join(root, ".venv", "bin", "python3"),
  path.join(root, "venv", "bin", "python3"),
  "python3",
  path.join(os.homedir(), ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "python", "bin", "python3")
].filter(Boolean);

function resolvePython() {
  for (const candidate of pythonCandidates) {
    if (candidate.includes(path.sep) && !fs.existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["-c", "import openpyxl, pypdf"], { cwd: root, encoding: "utf8" });
    if (probe.status === 0) return candidate;
  }
  throw new Error("未找到可运行成长标准生成器的 Python；请设置 GROWTH_STANDARDS_PYTHON，或安装 scripts/requirements-growth.txt 到项目虚拟环境。");
}

const python = resolvePython();

function runPython(source) {
  return spawnSync(python, ["-c", source], { cwd: root, encoding: "utf8" });
}

function expectsValidationError(name, body, message) {
  test(name, () => {
    const result = runPython(`
import sys
sys.path.insert(0, "scripts")
from generate_growth_standards import ${body.importName}
${body.code}
`);
    assert.notEqual(result.status, 0, result.stdout || result.stderr);
    assert.match(`${result.stdout}\n${result.stderr}`, message);
  });
}

expectsValidationError(
  "WHO source validation rejects a missing weekly row",
  {
    importName: "validate_who_weekly_rows",
    code: "validate_who_weekly_rows([[0] + [1] * 10, [2] + [1] * 10], 'weekly')"
  },
  /weekly.*expected weeks/i
);

expectsValidationError(
  "WHO source validation rejects duplicate monthly rows",
  {
    importName: "validate_who_monthly_rows",
    code: "validate_who_monthly_rows([[0] + [1] * 10, [0] + [1] * 10], 'monthly', range(61))"
  },
  /monthly.*duplicate|monthly.*expected months/i
);

expectsValidationError(
  "WHO source validation rejects an invalid 24-month standing row",
  {
    importName: "validate_who_transition_rows",
    code: "validate_who_transition_rows([[24] + [1] * 10], [[24] + [1] * 10], 'transition')"
  },
  /transition.*24-month/i
);
