#!/usr/bin/env python3
"""Validate Fenton 2025 source JSON and generate deterministic runtime data."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT / "docs/preterm_infant_growth_fenton2025/qibaoji_fenton2025_v1/qibaoji_fenton2025_v1.json"
DEFAULT_OUTPUT = ROOT / "src/miniprogram/data/fenton2025GrowthReference.js"
SEXES = ("male", "female")
METRICS = ("weight", "length", "head_circumference")
UNITS = {"weight": "kg", "length": "cm", "head_circumference": "cm"}
PERCENTILES = ("P3", "P10", "P50", "P90", "P97")
PMA_WEEKS = tuple(range(24, 51))


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def validate_source(data: dict) -> None:
    require(data.get("dataset_id") == "qibaoji_fenton2025_v1", "unexpected dataset_id")
    require(data.get("version") == "1.0.0", "unexpected version")

    standard = data.get("standard") or {}
    require(standard.get("name") == "Fenton Third-generation Growth Charts", "unexpected standard name")
    require(standard.get("year") == 2025, "unexpected standard year")
    require(standard.get("age_axis") == "PMA", "age axis must be PMA")
    require(standard.get("sex_specific") is True, "standard must be sex-specific")
    require(standard.get("age_range_weeks") == {"min": 24, "max": 50, "step": 1}, "unexpected PMA range")

    metric_metadata = data.get("metrics") or {}
    require(set(metric_metadata) == set(METRICS), "unexpected metric set")
    for metric in METRICS:
        require(metric_metadata[metric].get("unit") == UNITS[metric], f"unexpected unit for {metric}")

    percentile_metadata = data.get("percentiles") or []
    require([item.get("id") for item in percentile_metadata] == list(PERCENTILES), "unexpected percentile order")
    for item in percentile_metadata:
        require(math.isfinite(float(item.get("target_z"))), f"invalid target_z for {item.get('id')}")

    curves = data.get("curves") or {}
    require(set(curves) == set(SEXES), "unexpected sex set")
    measurement_points = 0
    for sex in SEXES:
        require(set(curves[sex]) == set(METRICS), f"unexpected metric set for {sex}")
        for metric in METRICS:
            metric_curves = curves[sex][metric]
            require(set(metric_curves) == set(PERCENTILES), f"unexpected percentiles for {sex}/{metric}")
            by_percentile = {}
            for percentile in PERCENTILES:
                rows = metric_curves[percentile]
                require(len(rows) == len(PMA_WEEKS), f"unexpected row count for {sex}/{metric}/{percentile}")
                weeks = [row.get("pma_weeks") for row in rows]
                require(weeks == list(PMA_WEEKS), f"non-contiguous PMA rows for {sex}/{metric}/{percentile}")
                values = [row.get("value") for row in rows]
                require(all(isinstance(value, (int, float)) and math.isfinite(value) for value in values), f"invalid value for {sex}/{metric}/{percentile}")
                by_percentile[percentile] = values
                measurement_points += len(values)

            for index, week in enumerate(PMA_WEEKS):
                values = [by_percentile[percentile][index] for percentile in PERCENTILES]
                require(all(left < right for left, right in zip(values, values[1:])), f"percentiles not increasing for {sex}/{metric}/{week}")

    row_count = len(SEXES) * len(PERCENTILES) * len(PMA_WEEKS)
    require(row_count == 270, "unexpected logical row count")
    require(measurement_points == 810, "unexpected measurement point count")
    validation = data.get("validation") or {}
    require(validation.get("total_rows") == 270, "unexpected declared logical row count")
    require(validation.get("total_measurement_points") == 810, "unexpected declared measurement point count")


def reproducible_build_time() -> str | None:
    raw = os.environ.get("SOURCE_DATE_EPOCH")
    if not raw:
        return None
    timestamp = int(raw)
    return datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def runtime_payload(data: dict, source_hash: str, source: Path) -> dict:
    payload = {
        "metadata": {
            "datasetId": data["dataset_id"],
            "version": data["version"],
            "standard": data["standard"]["name"],
            "year": data["standard"]["year"],
            "sourcePath": str(source.resolve().relative_to(ROOT)),
            "sourceSha256": source_hash,
            "pmaWeeks": {"min": 24, "max": 50, "step": 1},
            "logicalRows": 270,
            "measurementPoints": 810,
        },
        "percentiles": [
            {
                "id": item["id"],
                "percentile": item["percentile"],
                "targetZ": item["target_z"],
            }
            for item in data["percentiles"]
        ],
        "metrics": {metric: {"unit": UNITS[metric]} for metric in METRICS},
        "curves": {},
    }
    build_time = reproducible_build_time()
    if build_time:
        payload["metadata"]["buildTime"] = build_time

    for sex in SEXES:
        payload["curves"][sex] = {}
        for metric in METRICS:
            payload["curves"][sex][metric] = {}
            for percentile in PERCENTILES:
                payload["curves"][sex][metric][percentile] = [
                    [row["pma_weeks"], row["value"]]
                    for row in data["curves"][sex][metric][percentile]
                ]
    return payload


def render(source: Path) -> str:
    raw = source.read_bytes()
    data = json.loads(raw)
    validate_source(data)
    payload = runtime_payload(data, hashlib.sha256(raw).hexdigest(), source)
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=False)
    return "// Generated by scripts/generate_fenton_growth_standards.py. Do not edit.\nmodule.exports = " + encoded + ";\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    if not args.source.is_file():
        parser.error("Fenton source JSON is required locally. See THIRD_PARTY.md for setup.")

    output = render(args.source)
    if args.check:
        if not args.output.exists() or args.output.read_text(encoding="utf-8") != output:
            raise SystemExit(f"stale generated file: {args.output}")
        print(f"ok: {args.output.relative_to(ROOT)}")
        return 0

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(output, encoding="utf-8")
    print(f"generated: {args.output.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
