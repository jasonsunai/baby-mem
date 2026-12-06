from __future__ import annotations

import json
import math
import re
from pathlib import Path

from openpyxl import load_workbook
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
WHO_DIR = ROOT / "docs" / "who2006"
NHC_DIR = ROOT / "docs" / "nhc2025"
OUTPUT = ROOT / "src" / "miniprogram" / "data" / "growthReferenceStandards.js"
WEEK_TO_MONTH = 7 / 30.4375
CURVES = [
    {"key": "p001", "label": "P0.1", "z": -3, "color": "#F45B69"},
    {"key": "p023", "label": "P2.3", "z": -2, "color": "#F2B93E"},
    {"key": "p159", "label": "P15.9", "z": -1, "color": "#55BD88"},
    {"key": "p500", "label": "P50", "z": 0, "color": "#F59A3D"},
    {"key": "p841", "label": "P84.1", "z": 1, "color": "#55BD88"},
    {"key": "p977", "label": "P97.7", "z": 2, "color": "#F2B93E"},
    {"key": "p999", "label": "P99.9", "z": 3, "color": "#F45B69"},
]

WHO_FILES = {
    "weight": {
        "male": ("wfa_boys_0-to-13-weeks_zscores.xlsx", "wfa_boys_0-to-5-years_zscores.xlsx"),
        "female": ("wfa_girls_0-to-13-weeks_zscores.xlsx", "wfa_girls_0-to-5-years_zscores.xlsx"),
    },
    "height": {
        "male": (
            "lhfa_boys_0-to-13-weeks_zscores.xlsx",
            "lhfa_boys_0-to-2-years_zscores.xlsx",
            "lhfa_boys_2-to-5-years_zscores.xlsx",
        ),
        "female": (
            "lhfa_girls_0-to-13-weeks_zscores.xlsx",
            "lhfa_girls_0-to-2-years_zscores.xlsx",
            "lhfa_girls_2-to-5-years_zscores.xlsx",
        ),
    },
    "head": {
        "male": ("hcfa-boys-0-13-zscores.xlsx", "hcfa-boys-0-5-zscores.xlsx"),
        "female": ("hcfa-girls-0-13-zscores.xlsx", "hcfa-girls-0-5-zscores.xlsx"),
    },
    "bmi": {
        "male": (
            "bmi_boys_0-to-13-weeks_zscores.xlsx",
            "bmi_boys_0-to-2-years_zcores.xlsx",
            "bmi_boys_2-to-5-years_zscores.xlsx",
        ),
        "female": (
            "bmi_girls_0-to-13-weeks_zscores.xlsx",
            "bmi_girls_0-to-2-years_zscores.xlsx",
            "bmi_girls_2-to-5-years_zscores.xlsx",
        ),
    },
}

NHC_2025_FILES = {
    "weight": "3岁以下婴幼儿年龄别体重标准差数值表.pdf",
    "height": "3岁以下婴幼儿年龄别身长（身高）标准差数值表.pdf",
    "bmi": "3岁以下婴幼儿年龄别体质指数（BMI）标准差数值表.pdf",
}

NHC_2025_TITLES = {
    "weight": "3岁以下婴幼儿年龄别体重标准差数值表",
    "height": "3岁以下婴幼儿年龄别身长（身高）标准差数值表",
    "bmi": "3岁以下婴幼儿年龄别体质指数（BMI）标准差数值表",
}

NHC_2022_HEAD_FILE = "卫健委2022年-7岁以下儿童生长标准.pdf"
NUMBER = re.compile(r"-?\d+(?:\.\d+)?")
WHO_24_STANDING_P50 = {
    ("height", "male"): 87.1,
    ("height", "female"): 85.7,
    ("bmi", "male"): 16.0,
    ("bmi", "female"): 15.7,
}


def validate_rows(rows: list[list[float]], name: str, max_month: float) -> None:
    if not rows or rows[0][0] != 0 or rows[-1][0] != max_month:
        raise ValueError(f"{name}: unexpected age range")
    for index, row in enumerate(rows):
        if len(row) != 11:
            raise ValueError(f"{name}: row {index} must contain age, LMS and seven curves")
        if index and row[0] <= rows[index - 1][0]:
            raise ValueError(f"{name}: ages must increase")
        values = row[4:]
        if any(values[item] > values[item + 1] for item in range(6)):
            raise ValueError(f"{name}: curve values must increase")


def _validate_expected_ages(rows: list[list[float]], expected_ages, name: str, kind: str) -> None:
    ages = [row[0] for row in rows]
    expected = list(expected_ages)
    if len(ages) != len(set(ages)):
        raise ValueError(f"{name}: duplicate {kind}")
    if len(ages) != len(expected) or any(abs(actual - wanted) > 1e-9 for actual, wanted in zip(ages, expected)):
        raise ValueError(f"{name}: expected {kind} {expected}")


def validate_who_weekly_rows(rows: list[list[float]], name: str) -> None:
    _validate_expected_ages(rows, (week * WEEK_TO_MONTH for week in range(14)), name, "weeks 0..13")


def validate_who_monthly_rows(rows: list[list[float]], name: str, expected_months) -> None:
    _validate_expected_ages(rows, expected_months, name, "months")


def validate_who_transition_rows(lower: list[list[float]], standing: list[list[float]], name: str, expected_p50: float | None = None) -> None:
    lower_24 = next((row for row in lower if row[0] == 24), None)
    standing_24 = next((row for row in standing if row[0] == 24), None)
    if lower_24 is None or standing_24 is None or lower_24[4:] == standing_24[4:]:
        raise ValueError(f"{name}: invalid 24-month lying/standing transition")
    if expected_p50 is not None and standing_24[7] != expected_p50:
        raise ValueError(f"{name}: invalid 24-month standing representative value")


def write_module(payload: dict) -> None:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUTPUT.write_text(
        "/* 由 scripts/generate_growth_standards.py 生成，请勿手工编辑。 */\n"
        f"const payload = {body};\n"
        "module.exports = payload;\n",
        encoding="utf-8",
    )


def _as_float(value: object, context: str) -> float:
    if value is None:
        raise ValueError(f"{context}: missing numeric value")
    try:
        return float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{context}: invalid numeric value {value!r}") from error


def read_who_xlsx(path: Path, age_kind: str) -> list[list[float]]:
    """Read WHO's first worksheet with header names, retaining supplied SD columns."""
    workbook = load_workbook(path, read_only=True, data_only=True)
    worksheet = workbook.worksheets[0]
    values = worksheet.iter_rows(values_only=True)
    header_row = next(values, None)
    if header_row is None:
        raise ValueError(f"{path.name}: missing header")
    headers = {str(value).strip(): index for index, value in enumerate(header_row) if value is not None}
    age_header = "Week" if age_kind == "week" else "Month"
    required = [age_header, "L", "M", "S", "SD3neg", "SD2neg", "SD1neg", "SD0", "SD1", "SD2", "SD3"]
    missing = [name for name in required if name not in headers]
    if missing:
        raise ValueError(f"{path.name}: missing columns {', '.join(missing)}")

    rows: list[list[float]] = []
    for row_index, source_row in enumerate(values, 2):
        age = _as_float(source_row[headers[age_header]], f"{path.name} row {row_index}")
        if age_kind == "week":
            age *= WEEK_TO_MONTH
        row = [age]
        row.extend(_as_float(source_row[headers[name]], f"{path.name} row {row_index}") for name in required[1:])
        rows.append(row)
    return rows


def merge_who_weekly_and_monthly(
    weekly: list[list[float]], monthly: list[list[float]], standing_from_24: bool = False
) -> list[list[float]]:
    """Keep weekly values through 13 weeks, then append monthly values without overlap."""
    if not weekly:
        raise ValueError("WHO weekly source is empty")
    weekly_end = weekly[-1][0]
    merged = list(weekly)
    seen_ages = {row[0] for row in weekly}
    for row in monthly:
        if row[0] <= weekly_end:
            continue
        if row[0] in seen_ages:
            raise ValueError("WHO monthly sources contain duplicate ages")
        if standing_from_24 and row[0] == 24 and row[4] <= 0:
            raise ValueError("WHO standing-height source at 24 months is invalid")
        merged.append(row)
        seen_ages.add(row[0])
    return sorted(merged, key=lambda row: row[0])


def _page_texts(path: Path) -> list[str]:
    return [(page.extract_text() or "") for page in PdfReader(path).pages]


def _parse_nhc_2025_gender(text: str, name: str) -> tuple[list[list[float]], list[list[float]] | None]:
    rows_by_age: dict[int, list[list[float]]] = {}
    lying_24_rows: list[list[float]] = []
    age_marker = ""
    has_24_variants = bool(re.search(r"(?m)^\s*2\s*$\n\s*[ab]\s*$", text))
    for original_line in text.splitlines():
        line = original_line.strip()
        compact = re.sub(r"\s+", "", line)
        if compact == "2":
            age_marker = "2"
            continue
        if age_marker == "2" and compact in {"a", "b"}:
            age_marker += compact
            continue
        if compact in {"2a", "2b"}:
            age_marker = compact
            continue
        numbers = [float(value) for value in NUMBER.findall(line)]
        if len(numbers) < 8:
            continue
        age = int(numbers[-8])
        values = numbers[-7:]
        if not (0 <= age <= 36) or any(not math.isfinite(value) for value in values):
            continue
        row: list[float] = [float(age), None, None, None, *values]  # type: ignore[list-item]
        if age == 24:
            if age_marker == "2a":
                lying_24_rows.append(row)
                age_marker = ""
                continue
            if has_24_variants and age_marker != "2b":
                raise ValueError(f"{name}: 24-month row must identify 2b standing-height data")
        existing = rows_by_age.setdefault(age, [])
        existing.append(row)
        age_marker = ""

    rows: list[list[float]] = []
    for age in range(37):
        candidates = rows_by_age.get(age, [])
        if len(candidates) != 1:
            raise ValueError(f"{name}: expected exactly one row for month {age}, got {len(candidates)}")
        rows.append(candidates[0])
    if not has_24_variants:
        return rows, None
    if len(lying_24_rows) != 1:
        raise ValueError(f"{name}: expected exactly one 24-month 2a lying-height row")
    return rows, [*rows[:24], lying_24_rows[0]]


def read_nhc_2025_table(path: Path) -> dict[str, dict[str, list[list[float]] | None]]:
    """Read one 2025 SD table, retaining 2a before and 2b at the 24-month boundary."""
    metric = next((key for key, filename in NHC_2025_FILES.items() if filename == path.name), None)
    if metric is None:
        raise ValueError(f"{path.name}: unsupported NHC 2025 table")
    pages = _page_texts(path)
    all_text = "\n".join(pages)
    if NHC_2025_TITLES[metric] not in all_text:
        raise ValueError(f"{path.name}: target table title not found")
    male_pages = [page for page in pages if "男童" in page]
    female_pages = [page for page in pages if "女童" in page]
    if len(male_pages) != 1 or len(female_pages) != 1:
        raise ValueError(f"{path.name}: expected one male and one female table")
    male_rows, male_pre24_rows = _parse_nhc_2025_gender(male_pages[0], f"{path.name} male")
    female_rows, female_pre24_rows = _parse_nhc_2025_gender(female_pages[0], f"{path.name} female")
    return {
        "male": {"rows": male_rows, "pre24Rows": male_pre24_rows},
        "female": {"rows": female_rows, "pre24Rows": female_pre24_rows},
    }


def _parse_nhc_2022_head_section(text: str, name: str) -> list[list[float]]:
    rows_by_age: dict[int, list[float]] = {}
    for original_line in text.splitlines():
        line = original_line.strip()
        match = re.match(r"^(?:(\d+)\s*岁)?\s*(?:(\d+)\s*月)?\s+", line)
        if not match or (match.group(1) is None and match.group(2) is None):
            continue
        year = int(match.group(1) or 0)
        month = int(match.group(2) or 0)
        age = year * 12 + month
        values = [float(value) for value in NUMBER.findall(line[match.end() :])]
        if len(values) != 7 or age > 36:
            continue
        if age <= 24 or age in {27, 30, 33, 36}:
            if age in rows_by_age:
                raise ValueError(f"{name}: duplicate month {age}")
            rows_by_age[age] = [float(age), None, None, None, *values]  # type: ignore[list-item]
    expected = list(range(25)) + [27, 30, 33, 36]
    if sorted(rows_by_age) != expected:
        raise ValueError(f"{name}: unexpected age rows {sorted(rows_by_age)}")
    return [rows_by_age[age] for age in expected]


def read_nhc_2022_head(path: Path) -> dict[str, list[list[float]]]:
    """Read only 2022 B.11/B.12 age-for-head-circumference SD tables."""
    all_text = "\n".join(_page_texts(path))
    male_match = re.search(r"表\s*B\.11\s*0[～~]3\s*岁男童", all_text)
    female_match = re.search(r"表\s*B\.12\s*0[～~]3\s*岁女童", all_text)
    if not male_match or not female_match:
        raise ValueError(f"{path.name}: B.11/B.12 table titles not found")
    if male_match.start() >= female_match.start():
        raise ValueError(f"{path.name}: B.11/B.12 title order is invalid")
    return {
        "male": _parse_nhc_2022_head_section(all_text[male_match.start() : female_match.start()], "B.11 male"),
        "female": _parse_nhc_2022_head_section(all_text[female_match.start() :], "B.12 female"),
    }


def gender_reference(rows, max_month, calculation, pre24_rows=None):
    reference = {"maxMonth": max_month, "calculation": calculation, "rows": rows}
    if pre24_rows is not None:
        reference["pre24Rows"] = pre24_rows
    return reference


def metric_reference(source_label, male_rows, female_rows, max_month, calculation, male_pre24_rows=None, female_pre24_rows=None):
    return {
        "sourceLabel": source_label,
        "male": gender_reference(male_rows, max_month, calculation, male_pre24_rows),
        "female": gender_reference(female_rows, max_month, calculation, female_pre24_rows),
    }


def _who_rows(metric: str, gender: str) -> tuple[list[list[float]], list[list[float]] | None]:
    filenames = WHO_FILES[metric][gender]
    weekly = read_who_xlsx(WHO_DIR / filenames[0], "week")
    validate_who_weekly_rows(weekly, f"WHO {metric} {gender} weekly")
    if metric in {"height", "bmi"}:
        lower = read_who_xlsx(WHO_DIR / filenames[1], "month")
        standing = read_who_xlsx(WHO_DIR / filenames[2], "month")
        validate_who_monthly_rows(lower, f"WHO {metric} {gender} lying", range(25))
        validate_who_monthly_rows(standing, f"WHO {metric} {gender} standing", range(24, 61))
        validate_who_transition_rows(lower, standing, f"WHO {metric} {gender}", WHO_24_STANDING_P50[(metric, gender)])
        monthly = [row for row in lower if row[0] < 24] + [row for row in standing if row[0] >= 24]
        merged = merge_who_weekly_and_monthly(weekly, monthly, standing_from_24=True)
        pre24_rows = merge_who_weekly_and_monthly(weekly, lower)
        validate_rows(pre24_rows, f"WHO {metric} {gender} pre24", 24)
        _validate_expected_ages(merged, [*(week * WEEK_TO_MONTH for week in range(14)), *range(3, 61)], f"WHO {metric} {gender} merged", "merged ages")
        return merged, pre24_rows
    monthly = read_who_xlsx(WHO_DIR / filenames[1], "month")
    validate_who_monthly_rows(monthly, f"WHO {metric} {gender} monthly", range(61))
    merged = merge_who_weekly_and_monthly(weekly, monthly)
    _validate_expected_ages(merged, [*(week * WEEK_TO_MONTH for week in range(14)), *range(3, 61)], f"WHO {metric} {gender} merged", "merged ages")
    return merged, None


def _with_audit(metric: dict, files: list[str], tables: list[str]) -> dict:
    metric["source"] = {"files": files, "tables": tables, "ageRangeMonths": [0, metric["male"]["maxMonth"]]}
    return metric


def build_payload() -> dict:
    who_metrics = {}
    for metric in ("weight", "height", "head", "bmi"):
        male_rows, male_pre24_rows = _who_rows(metric, "male")
        female_rows, female_pre24_rows = _who_rows(metric, "female")
        validate_rows(male_rows, f"WHO {metric} male", 60)
        validate_rows(female_rows, f"WHO {metric} female", 60)
        files = [f"docs/who2006/{filename}" for gender in ("male", "female") for filename in WHO_FILES[metric][gender]]
        who_metrics[metric] = _with_audit(
            metric_reference("世卫组织2006年儿童生长标准", male_rows, female_rows, 60, "lms", male_pre24_rows, female_pre24_rows), files, ["WHO 2006 z-score worksheets"]
        )

    nhc_2025 = {metric: read_nhc_2025_table(NHC_DIR / filename) for metric, filename in NHC_2025_FILES.items()}
    nhc_head = read_nhc_2022_head(NHC_DIR / NHC_2022_HEAD_FILE)
    nhc_metrics = {}
    for metric in ("weight", "height", "bmi"):
        values = nhc_2025[metric]
        male_rows = values["male"]["rows"]
        female_rows = values["female"]["rows"]
        male_pre24_rows = values["male"]["pre24Rows"]
        female_pre24_rows = values["female"]["pre24Rows"]
        validate_rows(male_rows, f"NHC 2025 {metric} male", 36)
        validate_rows(female_rows, f"NHC 2025 {metric} female", 36)
        if metric in {"height", "bmi"}:
            validate_rows(male_pre24_rows, f"NHC 2025 {metric} male pre24", 24)
            validate_rows(female_pre24_rows, f"NHC 2025 {metric} female pre24", 24)
        nhc_metrics[metric] = _with_audit(
            metric_reference("卫健委2025年喂养评估指南", male_rows, female_rows, 36, "sdInterpolation", male_pre24_rows, female_pre24_rows),
            [f"docs/nhc2025/{NHC_2025_FILES[metric]}"], [NHC_2025_TITLES[metric]],
        )
    validate_rows(nhc_head["male"], "NHC 2022 head male", 36)
    validate_rows(nhc_head["female"], "NHC 2022 head female", 36)
    nhc_metrics["head"] = _with_audit(
        metric_reference("卫健委2022年儿童生长标准", nhc_head["male"], nhc_head["female"], 36, "sdInterpolation"),
        [f"docs/nhc2025/{NHC_2022_HEAD_FILE}"], ["B.11", "B.12"],
    )

    return {
        "curveDefinitions": CURVES,
        "standards": {
            "who2006": {"defaultLabel": "世卫组织2006年儿童生长标准", "metrics": who_metrics},
            "nhc": {"defaultLabel": "卫健委2025年喂养评估指南", "metrics": nhc_metrics},
        },
    }


def main() -> None:
    payload = build_payload()
    write_module(payload)


if __name__ == "__main__":
    main()
