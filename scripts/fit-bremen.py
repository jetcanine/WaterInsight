"""Reproduce the local map projection used in public/roadwork-feed.js.

Requires NumPy and the gdaltransform command from GDAL. Run this optional
check from the project root with python scripts/fit-bremen.py.
"""

import json
import subprocess

import numpy as np

# WGS 84 coordinates are ordered as longitude, latitude.
SOUTH_WEST = (8.3, 52.8)
NORTH_EAST = (9.3, 53.4)
CENTRE = (8.8, 53.1)
GRID_ORIGIN_METRES = (3_459_415, 5_904_501)
MAX_ERROR_METRES = 0.25


def proj(coordinates: np.ndarray) -> np.ndarray:
    """Transform GPS coordinates to local map offsets in metres using GDAL."""
    command = [
        "gdaltransform",
        "-s_srs",
        "EPSG:4326",
        "-t_srs",
        "EPSG:31467",
    ]
    points = "".join(
        f"{longitude:.10f} {latitude:.10f}\n" for longitude, latitude in coordinates
    )
    result = subprocess.run(
        command,
        input=points,
        text=True,
        capture_output=True,
        check=True,
    )

    # GDAL returns easting, northing and height. The map's y-axis points south.
    rows = result.stdout.splitlines()
    projected = np.array([[float(value) for value in row.split()[:2]] for row in rows])
    return (projected - GRID_ORIGIN_METRES) * [1, -1]


def monomials(coordinates: np.ndarray) -> np.ndarray:
    """Build the fourth-degree polynomial terms in the browser's exact order."""
    x, y = (coordinates - CENTRE).T
    terms = [
        np.ones_like(x),
        x,
        y,
        x * x,
        x * y,
        y * y,
        x**3,
        x * x * y,
        x * y * y,
        y**3,
        x**4,
        x**3 * y,
        x * x * y * y,
        x * y**3,
        y**4,
    ]
    return np.array(terms).T


def fit_projection() -> np.ndarray:
    """Fit both map axes on a regular grid across the Bremen bounding box."""
    longitudes = np.linspace(SOUTH_WEST[0], NORTH_EAST[0], 61)
    latitudes = np.linspace(SOUTH_WEST[1], NORTH_EAST[1], 48)
    grid = np.array([(lon, lat) for lon in longitudes for lat in latitudes])

    design = monomials(grid)
    reference = proj(grid)
    coefficients, _, _, _ = np.linalg.lstsq(design, reference, rcond=None)
    return coefficients


def main() -> None:
    coefficients = fit_projection()

    # Compare the approximation with GDAL at 2,000 independent test points.
    generator = np.random.default_rng(1)
    test_points = generator.uniform(SOUTH_WEST, NORTH_EAST, size=(2_000, 2))
    estimated = monomials(test_points) @ coefficients
    reference = proj(test_points)
    errors = np.linalg.norm(estimated - reference, axis=1)

    print("GDAL projected error maximum", errors.max(), "average", errors.mean())
    print("coeff", coefficients[0])
    assert errors.max() < MAX_ERROR_METRES
    print(json.dumps(coefficients.round(6).tolist(), separators=(",", ":")))


if __name__ == "__main__":
    main()
