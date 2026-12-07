"""Build or verify the Summer 2025 dashboard data from the three local CSVs."""

import argparse
import json
import math
import textwrap
from pathlib import Path
from tempfile import NamedTemporaryFile

from model import ROOT, run

OUTPUT = ROOT.parent / "public" / "replay-data.js"
EXPORT_NAMES = ("data", "weather", "report")


def pack(value, depth: int = 0) -> str:
    """Indent JSON while keeping one forecast or coordinate pair on each line."""
    indent = "  " * depth
    child_indent = indent + "  "

    if isinstance(value, dict) and value:
        fields = [
            f"{child_indent}{json.dumps(key)}: {pack(item, depth + 1)}"
            for key, item in value.items()
        ]
        return "{\n" + ",\n".join(fields) + "\n" + indent + "}"

    if isinstance(value, list) and value:
        if all(item is None or isinstance(item, (float, int)) for item in value):
            # Wrap long rainfall and soil histories only between complete numbers.
            numbers = json.dumps(value, allow_nan=False)
            if len(numbers) <= 70:
                return numbers

            lines = textwrap.wrap(numbers[1:-1], width=74, break_long_words=False)
            rows = "\n".join(child_indent + line for line in lines)
            return "[\n" + rows + "\n" + indent + "]"

        items = [child_indent + pack(item, depth + 1) for item in value]
        return "[\n" + ",\n".join(items) + "\n" + indent + "]"

    return json.dumps(value, ensure_ascii=False, allow_nan=False).replace(
        "<", "\\u003c"
    )


def read_replay(path: Path) -> list:
    """Parse the exported JSON values without executing the JavaScript file."""
    remaining = path.read_text(encoding="utf-8").strip()
    decoder = json.JSONDecoder()
    values = []

    for name in EXPORT_NAMES:
        # Earlier releases declared all three exports in one comma-separated line.
        declaration, separator, payload = remaining.partition("=")
        if not separator or declaration.strip() not in (f"export const {name}", name):
            raise ValueError(f"Expected the {name} export in {path.name}")

        payload = payload.lstrip()
        value, end = decoder.raw_decode(payload)
        values.append(value)

        suffix = payload[end:].lstrip()
        if not suffix.startswith((",", ";")):
            raise ValueError(f"Missing separator after {name} in {path.name}")
        remaining = suffix[1:].lstrip()

    if remaining:
        raise ValueError("Unexpected content at the end of the simulation module")
    return values


def check_model(actual: dict, expected: dict) -> None:
    """Check thresholds exactly and allow tiny platform-dependent rounding errors."""
    for field in ("weather", "soil", "rows"):
        if actual[field] != expected[field]:
            raise SystemExit(f"Different fitted model field: {field}")

    fitted = {**actual["coefficients"], "intercept": actual["intercept"]}
    saved = {**expected["coefficients"], "intercept": expected["intercept"]}
    if fitted.keys() != saved.keys():
        raise SystemExit("The fitted and saved models use different features.")

    for name, value in fitted.items():
        if not math.isclose(value, saved[name], abs_tol=1e-10, rel_tol=1e-9):
            raise SystemExit(f"The fitted coefficient changed for {name}.")


def check(values) -> None:
    """Compare a fresh training run with the packaged dashboard results."""
    cells, weather, report = values
    saved_cells, saved_weather, saved_report = read_replay(OUTPUT)

    if cells != saved_cells:
        raise SystemExit("The saved cell histories, forecasts or priorities differ.")
    if weather != saved_weather:
        raise SystemExit("The saved regional weather series differs.")
    if report["results"] != saved_report["results"]:
        raise SystemExit("The saved evaluation metrics differ.")
    check_model(report["model"], saved_report["model"])

    forecasts = report["results"]["test_rows"]
    print(
        f"Match: {len(cells)} cells, {len(weather)} days, {forecasts:,} soil forecasts."
    )


def write_replay(values) -> None:
    """Replace the browser module only after the entire new file has been written."""
    exports = [
        f"export const {name} = {pack(value)};"
        for name, value in zip(EXPORT_NAMES, values, strict=True)
    ]

    with NamedTemporaryFile(
        "w", encoding="utf-8", newline="\n", dir=OUTPUT.parent, delete=False
    ) as file:
        temporary = Path(file.name)
        file.write("\n\n".join(exports) + "\n")

    try:
        temporary.chmod(0o644)
        temporary.replace(OUTPUT)
    finally:
        temporary.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Compare the saved results with a fresh run without rewriting files.",
    )
    args = parser.parse_args()

    values = run(write=not args.check)
    if args.check:
        check(values)
        return

    write_replay(values)
    print("Updated public/replay-data.js, ml/evaluation.json and both CSV reports.")
    print(
        "Restart the Node server or rebuild the container to serve the new simulation."
    )


if __name__ == "__main__":
    main()
