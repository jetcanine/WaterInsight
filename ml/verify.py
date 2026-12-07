"""Run the simulation checks with python ml/verify.py from the project root."""

import hashlib
import json
from datetime import date

from model import (
    HISTORY_DAYS,
    ROOT,
    DailyEstimate,
    fit,
    grade,
    inputs,
    past_weather,
    read,
    run,
)


def verify_input_files() -> None:
    """Make sure all three data extracts match the original source snapshot."""
    metadata = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    for name, expected_hash in metadata["compact_input_sha256"].items():
        contents = (ROOT / "data" / name).read_bytes()
        actual_hash = hashlib.sha256(contents).hexdigest()
        assert actual_hash == expected_hash, f"Changed dataset: {name}"


def verify_coverage(cells, weather) -> None:
    """Check the summer dates, tree counts and availability of soil data."""
    assert len(cells) == 188
    assert len({cell["id"] for cell in cells}) == 188
    assert sum(cell["n"] for cell in cells) == 2_059
    assert sum(cell["s"] for cell in cells) == 93

    assert len(weather) == 92
    assert weather[0]["date"] == "2025-06-01"
    assert weather[-1]["date"] == "2025-08-31"


def verify_cell(cell, model) -> int:
    """Validate daily estimates for one cell and count the available forecasts."""
    assert len(cell["v"]) == 92
    assert len(cell["pts"]) == cell["n"] == sum(cell["years"])
    assert len(cell["rain"]) == 105
    assert len(cell["soil"]) == (105 if cell["s"] else 0)

    forecast_count = 0
    for index, values in enumerate(cell["v"]):
        estimate = DailyEstimate(*values)
        window_end = index + HISTORY_DAYS
        rain_total = sum(cell["rain"][index:window_end])

        # Daily and 14-day totals are rounded separately in the dashboard.
        assert estimate.rain_mm >= 0
        assert abs(estimate.rain_mm - rain_total) <= 0.125
        expected = grade(estimate.deficit_mm, estimate.predicted_soil, model)
        assert (
            estimate.priority,
            estimate.weather_tier,
            estimate.soil_tier,
        ) == expected

        if cell["s"]:
            assert estimate.latest_soil == cell["soil"][window_end - 1]
            assert estimate.predicted_soil is not None
            assert estimate.soil_tier is not None
            forecast_count += 1
        else:
            assert estimate.priority == estimate.weather_tier
            assert estimate.latest_soil is None
            assert estimate.predicted_soil is None
            assert estimate.soil_tier is None

    return forecast_count


def verify_no_future_observations(model) -> None:
    """Changing later observations must leave today's inputs and training unchanged."""
    sites, weather, history = read()
    day = date(2025, 7, 21)
    series = history["N-24"]
    context = past_weather(weather, day)
    original_inputs = inputs(series, weather, day, context)

    # Replace later readings in memory. Keep archived forecasts available.
    for reading_day in series:
        if reading_day >= day:
            series[reading_day] = (9999, 9999)

    for reading_day, readings in weather.items():
        if reading_day >= day:
            for field in readings:
                if not field.startswith("fc_"):
                    readings[field] = 9999

    assert past_weather(weather, day) == context
    assert inputs(series, weather, day, context) == original_inputs
    assert fit(sites, weather, history) == model


def verify_reference_results(cells, weather, results) -> None:
    """Catch unintended changes to the published metrics and visit tiers."""
    assert results["test_rows"] == 8_556
    assert results["model_mae_pp"] == 3.081
    assert results["persist_mae_pp"] == 3.596

    # Count dates on which every grid cell received the highest priority.
    urgent_days = 0
    for day_index in range(len(weather)):
        if all(cell["v"][day_index][4] == 0 for cell in cells):
            urgent_days += 1
    assert urgent_days == 18


def main() -> None:
    if not __debug__:
        raise SystemExit("Run without -O so Python can execute the assertions.")

    verify_input_files()
    cells, weather, report = run(write=False)
    verify_coverage(cells, weather)

    model = report["model"]
    total_forecasts = sum(verify_cell(cell, model) for cell in cells)
    assert total_forecasts == 8_556

    verify_no_future_observations(model)
    verify_reference_results(cells, weather, report["results"])
    print(
        "Passed input, date, coverage, missingness, ranking, time direction "
        "and forecast regression checks."
    )


if __name__ == "__main__":
    main()
