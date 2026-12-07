"""Train and evaluate WaterInsight's summer soil model.

Start at run() for the complete workflow. The model uses summer 2024 to
predict 48-hour changes in DWD's estimate of available water under grass.
The 2025 simulation combines those predictions with a weather-based ranking.
There are no direct measurements of tree stress in the training data.
"""

import csv
import json
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
from typing import NamedTuple

import numpy as np

ROOT = Path(__file__).resolve().parent
ONE = timedelta(days=1)
TRAIN_YEAR = 2024
REPLAY_YEAR = 2025
HISTORY_DAYS = 14
RIDGE_PENALTY = 10
WEATHER_PERCENTILES = [90, 75, 50]
SOIL_THRESHOLDS = [30.0, 50.0]

# A smaller tier number means an earlier visit.
LABELS = ["Check today", "Within 24h", "Monitor", "Low priority"]
FEATURES = [
    "latest soil %",
    "3-day soil change",
    "3-day tree-site rain",
    "3-day reference ET",
    "48-hour forecast rain",
    "48-hour forecast reference ET",
    "rain x soil",
    "ET x soil",
    "sqrt forecast rain",
]


class CellInputs(NamedTuple):
    """Weather is available even when the cell has no soil history."""

    rain_mm: float
    deficit_mm: float
    latest_soil: float | None
    features: list[float] | None


class DailyEstimate(NamedTuple):
    """Seven values stored in each daily row of the browser's simulation."""

    rain_mm: float
    deficit_mm: float
    latest_soil: float | None
    predicted_soil: float | None
    priority: int
    weather_tier: int
    soil_tier: int | None


class ForecastCheck(NamedTuple):
    """Compare the forecast and the last known value with the later DWD estimate."""

    date: str
    cell: str
    persistence_pct: float
    predicted_pct: float
    later_dwd_model_pct: float


# --- Data loading -----------------------------------------------------------


def load(name: str) -> list[dict[str, str]]:
    """Read a CSV from the data folder next to this script."""
    with (ROOT / "data" / name).open(encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source))


def dates(year: int) -> list[date]:
    """Return every day from 1 June through 31 August, inclusive."""
    first = date(year, 6, 1)
    end = date(year, 9, 1)
    return [first + offset * ONE for offset in range((end - first).days)]


def rounded(value: float | None, digits: int = 1) -> float | None:
    """Keep missing readings distinct from zero when rounding for the dashboard."""
    return None if value is None else round(float(value), digits)


def as_number(text: str) -> float | None:
    return float(text) if text else None


def read():
    """Index trees by cell, regional weather by date and daily readings by both."""
    sites = defaultdict(list)
    for tree in load("tree_sites.csv"):
        assert 2021 <= int(tree["planting_year"]) <= 2024
        sites[tree["cell"]].append(tree)

    weather = {}
    for row in load("weather.csv"):
        day = date.fromisoformat(row["date"])
        weather[day] = {
            field: as_number(value) for field, value in row.items() if field != "date"
        }

    history = defaultdict(dict)
    for row in load("cells_daily.csv"):
        day = date.fromisoformat(row["date"])
        rainfall = as_number(row["radar_mm"])
        soil = as_number(row["soil_grass_pct"])
        history[row["cell"]][day] = (rainfall, soil)

    assert len(sites) == 188 and sites.keys() == history.keys()
    return sites, weather, history


# --- Feature engineering ----------------------------------------------------


def past_weather(weather, day: date) -> dict:
    """Build the regional context available at the start of a replay day.

    Measured history ends yesterday. Today's row supplies only archived
    forecasts. The short keys are part of the dashboard's data format.
    """
    yesterday = weather[day - ONE]
    outlook = weather[day]
    past_et = sum(
        weather[day - offset * ONE]["et0_mm"] for offset in range(1, HISTORY_DAYS + 1)
    )
    rain_day_1 = outlook["fc_rain_d1_mm"]
    rain_day_2 = outlook["fc_rain_d2_mm"]
    et_day_1 = outlook["fc_et0_d1_mm"]
    et_day_2 = outlook["fc_et0_d2_mm"]

    return {
        "date": day.isoformat(),
        "temp": yesterday["max_temp_c"],
        "rh": yesterday["mean_humidity_pct"],
        "wind": yesterday["mean_wind_ms"],
        "sun": yesterday["sun_mj_m2"],
        "gauge": yesterday["gauge_mm"],
        "gaugeH": int(yesterday["rain_hours"]),
        "et14": rounded(past_et, 2),
        "p48": rounded(rain_day_1 + rain_day_2, 2),
        "e48": rounded(et_day_1 + et_day_2, 2),
        "p1": rain_day_1,
        "p2": rain_day_2,
        "e1": et_day_1,
        "e2": et_day_2,
    }


def inputs(series, weather, day: date, context: dict) -> CellInputs:
    """Compute a cell's water deficit and its nine model features.

    Reference evapotranspiration (ET) represents estimated water loss.
    A positive deficit means estimated losses exceed rainfall.
    """
    recent_rain = [
        series[day - offset * ONE][0] for offset in range(1, HISTORY_DAYS + 1)
    ]
    rain_14d = sum(recent_rain)
    forecast_rain = context["p48"]
    forecast_et = context["e48"]
    deficit = context["et14"] - rain_14d + forecast_et - forecast_rain

    latest_soil = series[day - ONE][1]
    if latest_soil is None:
        return CellInputs(rain_14d, deficit, None, None)

    # Compare D-1 with D-4. Both observations predate the forecast.
    soil_change = latest_soil - series[day - 4 * ONE][1]
    recent_et = sum(weather[day - offset * ONE]["et0_mm"] for offset in (1, 2, 3))

    # Keep this order aligned with FEATURES and the saved model coefficients.
    features = [
        latest_soil,
        soil_change,
        sum(recent_rain[:3]),
        recent_et,
        forecast_rain,
        forecast_et,
        forecast_rain * latest_soil / 100,
        forecast_et * latest_soil / 100,
        forecast_rain**0.5,
    ]
    return CellInputs(rain_14d, deficit, latest_soil, features)


# --- Model training and prediction -----------------------------------------


def fit(sites, weather, history) -> dict:
    """Fit ridge regression on 2024 data and derive the weather tier cutoffs."""
    feature_rows = []
    target_changes = []
    deficits = []

    for day in dates(TRAIN_YEAR):
        context = past_weather(weather, day)
        for cell_id in sites:
            series = history[cell_id]
            sample = inputs(series, weather, day, context)

            # Every cell contributes to the weather distribution.
            deficits.append(sample.deficit_mm)
            if sample.features is None:
                continue

            # The 48-hour training target is the change from D-1 to D+1.
            later_soil = series[day + ONE][1]
            if later_soil is None:
                continue
            feature_rows.append(sample.features)
            target_changes.append(later_soil - sample.latest_soil)

    # Standardising each column lets one penalty work across different units.
    features = np.asarray(feature_rows)
    targets = np.asarray(target_changes)
    means = features.mean(axis=0)
    scales = features.std(axis=0)
    standardized = (features - means) / scales
    centered_targets = targets - targets.mean()

    # Solve the ridge normal equations without explicitly inverting a matrix.
    gram = standardized.T @ standardized
    penalty = RIDGE_PENALTY * np.eye(standardized.shape[1])
    response = standardized.T @ centered_targets
    weights = np.linalg.solve(gram + penalty, response)

    # Store coefficients in the original units for use by predict().
    slopes = weights / scales
    intercept = targets.mean() - means @ slopes
    cutoffs = np.percentile(deficits, WEATHER_PERCENTILES)

    return {
        "intercept": float(intercept),
        "coefficients": dict(zip(FEATURES, map(float, slopes), strict=True)),
        "rows": len(targets),
        "weather": [rounded(value) for value in cutoffs],
        "soil": SOIL_THRESHOLDS.copy(),
    }


def predict(model: dict, features: list[float] | None) -> float | None:
    """Add the predicted change to the latest soil value and floor it at zero."""
    if features is None:
        return None

    latest_soil = features[0]
    coefficients = model["coefficients"]
    change = sum(
        value * coefficients[name]
        for name, value in zip(FEATURES, features, strict=True)
    )
    return max(0.0, latest_soil + model["intercept"] + change)


def grade(pressure: float, soil: float | None, model: dict):
    """Return the combined visit tier and its weather and soil components."""
    weather_tier = sum(pressure < cutoff for cutoff in model["weather"])
    if soil is None:
        return weather_tier, weather_tier, None

    urgent, monitor = model["soil"]
    if soil < urgent:
        soil_tier = 0  # Check today
    elif soil < monitor:
        soil_tier = 2  # Monitor
    else:
        soil_tier = 3  # Low priority

    priority = min(weather_tier, soil_tier)
    return priority, weather_tier, soil_tier


# --- Summer simulation and visit ranking -----------------------------------


def cell_record(cell_id: str, trees: list, series, days: list[date]) -> dict:
    """Prepare one map cell, its tree positions and the history for its charts."""
    first = trees[0]
    years = [int(tree["planting_year"]) for tree in trees]
    has_soil = series[days[0] - ONE][1] is not None

    # The chart begins two weeks before the first visit and ends on 30 August.
    offsets = range(-HISTORY_DAYS, len(days) - 1)
    readings = [series[days[0] + offset * ONE] for offset in offsets]
    positions = [
        [int(tree["east_offset_m"]), int(tree["south_offset_m"])] for tree in trees
    ]
    return {
        "id": cell_id,
        "x": int(first["x"]),
        "y": int(first["y"]),
        "name": first["area"],
        "n": len(trees),
        "s": int(has_soil),
        "new": sum(year >= 2023 for year in years),
        "years": [years.count(year) for year in range(2021, 2025)],
        "pts": positions,
        "rain": [rounded(rain, 2) for rain, _ in readings],
        "soil": [soil for _, soil in readings] if has_soil else [],
        "v": [],  # One DailyEstimate per simulation day, in chronological order.
    }


def estimate_day(model: dict, sample: CellInputs) -> DailyEstimate:
    """Use the same rounded values for the displayed forecast and priority."""
    deficit = rounded(sample.deficit_mm)
    forecast = rounded(predict(model, sample.features))
    priority, weather_tier, soil_tier = grade(deficit, forecast, model)
    return DailyEstimate(
        rain_mm=rounded(sample.rain_mm),
        deficit_mm=deficit,
        latest_soil=sample.latest_soil,
        predicted_soil=forecast,
        priority=priority,
        weather_tier=weather_tier,
        soil_tier=soil_tier,
    )


def visit_record(cell: dict, context: dict, estimate: DailyEstimate) -> dict:
    """Name each field before sorting and exporting the daily visit list."""
    soil_tier = estimate.soil_tier
    return {
        "cell": cell["id"],
        "area": cell["name"],
        "trees": cell["n"],
        "planted_2023_24": cell["new"],
        "rain14_mm": estimate.rain_mm,
        "et0_14_mm": rounded(context["et14"]),
        "fc_rain48_mm": rounded(context["p48"]),
        "fc_et0_48_mm": rounded(context["e48"]),
        "balance_deficit_mm": estimate.deficit_mm,
        "dwd_soil_previous_pct": estimate.latest_soil,
        "predicted_grass_soil_48h_pct": estimate.predicted_soil,
        "evidence": "Weather + soil" if cell["s"] else "Weather only",
        "weather_tier": LABELS[estimate.weather_tier],
        "soil_tier": LABELS[soil_tier] if soil_tier is not None else "",
        "visit_priority": LABELS[estimate.priority],
    }


def rank_visits(visits_by_day: dict) -> list[dict]:
    """Break ties by tree count, water deficit and finally the cell ID."""

    def sort_key(visit):
        return (
            LABELS.index(visit["visit_priority"]),
            -visit["trees"],
            -visit["balance_deficit_mm"],
            visit["cell"],
        )

    ranked = []
    for day, visits in sorted(visits_by_day.items()):
        ordered = sorted(visits, key=sort_key)
        for rank, visit in enumerate(ordered, start=1):
            ranked.append({"date": day.isoformat(), "rank": rank, **visit})
    return ranked


def simulate(sites, weather, history, model, days, contexts):
    """Generate each cell's timeline, daily visit lists and evaluation rows."""
    cells = []
    visits_by_day = defaultdict(list)
    checks = []

    for cell_id, trees in sorted(sites.items()):
        series = history[cell_id]
        cell = cell_record(cell_id, trees, series, days)

        for day, context in zip(days, contexts, strict=True):
            sample = inputs(series, weather, day, context)
            estimate = estimate_day(model, sample)
            assert bool(cell["s"]) == (estimate.predicted_soil is not None)

            # The dashboard reads this compact list by position, in DailyEstimate order.
            cell["v"].append(list(estimate))
            visits_by_day[day].append(visit_record(cell, context, estimate))

            # Only the evaluation has access to the later DWD value.
            if estimate.predicted_soil is not None:
                later_soil = series[day + ONE][1]
                assert later_soil is not None
                checks.append(
                    ForecastCheck(
                        day.isoformat(),
                        cell_id,
                        estimate.latest_soil,
                        estimate.predicted_soil,
                        later_soil,
                    )
                )

        cells.append(cell)

    return cells, rank_visits(visits_by_day), checks


# --- Evaluation and exports -------------------------------------------------


def evaluate(model, cells, days, weather, visits, checks) -> dict:
    """Compare forecasts with persistence, which carries yesterday's value forward."""
    previous = np.array([row.persistence_pct for row in checks])
    predicted = np.array([row.predicted_pct for row in checks])
    reference = np.array([row.later_dwd_model_pct for row in checks])
    model_errors = np.abs(reference - predicted)
    baseline_errors = np.abs(reference - previous)

    # Both errors are measured in percentage points of available soil water.
    model_mae = model_errors.mean()
    baseline_mae = baseline_errors.mean()
    months = np.array([date.fromisoformat(row.date).month for row in checks])
    monthly_mae = {}
    for month in (6, 7, 8):
        mask = months == month
        monthly_mae[str(month)] = [
            rounded(model_errors[mask].mean(), 3),
            rounded(baseline_errors[mask].mean(), 3),
        ]

    # Compare daily radar totals with the gauge only on days with gauge data.
    rain_pairs = np.array(
        [
            (weather[day]["gauge_mm"], weather[day]["radar_station_mm"])
            for day in days
            if weather[day]["gauge_mm"] is not None
        ]
    )
    gauge, radar = rain_pairs.T
    counts = Counter(visit["visit_priority"] for visit in visits)

    return {
        "train_rows": model["rows"],
        "test_rows": len(checks),
        "test_days": len(days),
        "sites": sum(cell["n"] for cell in cells),
        "cells": len(cells),
        "soil_cells": sum(cell["s"] for cell in cells),
        "soil_sites": sum(cell["n"] for cell in cells if cell["s"]),
        "model_mae_pp": rounded(model_mae, 3),
        "persist_mae_pp": rounded(baseline_mae, 3),
        "mae_reduction_pct": rounded((1 - model_mae / baseline_mae) * 100, 2),
        "monthly_mae_pp": monthly_mae,
        "gauge_days": len(rain_pairs),
        "radar_gauge_mae_mm": rounded(np.abs(gauge - radar).mean(), 3),
        "radar_gauge_daily_r": rounded(np.corrcoef(gauge, radar)[0, 1], 3),
        "priorities": dict(counts),
    }


def write_reports(visits, checks, report):
    """Write ranked visits, individual forecast checks and summary statistics."""
    with (ROOT / "priorities_2025.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(visits[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(visits)

    check_path = ROOT / "soil_forecast_check.csv"
    with check_path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(ForecastCheck._fields)
        writer.writerows(checks)

    summary = json.dumps(report, indent=2, ensure_ascii=False)
    (ROOT / "evaluation.json").write_text(summary, encoding="utf-8")


def run(write: bool = True):
    """Load the inputs, train on 2024, simulate 2025, then score the forecasts."""
    sites, weather, history = read()
    model = fit(sites, weather, history)

    days = dates(REPLAY_YEAR)
    contexts = [past_weather(weather, day) for day in days]
    cells, visits, checks = simulate(sites, weather, history, model, days, contexts)
    results = evaluate(model, cells, days, weather, visits, checks)
    report = {"results": results, "model": model}

    if write:
        write_reports(visits, checks, report)

    return cells, contexts, report


def main():
    """Rebuild the reports and show one example cell every fifth day."""
    cells, daily_weather, report = run()
    print(json.dumps(report, indent=2))

    print("Horn-Lehe examples")
    example = next(cell for cell in cells if cell["id"] == "N-24")
    for index in range(0, len(daily_weather), 5):
        priorities = Counter(cell["v"][index][4] for cell in cells)
        print(daily_weather[index]["date"], example["v"][index], priorities)


if __name__ == "__main__":
    main()
