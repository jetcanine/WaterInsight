# Summer 2025 model source

Open [model.py](model.py) to inspect the Python code. The model learns to estimate the two-day change in a DWD measure of plant-available water under grass. It uses historical data for 93 grid cells with soil coverage. The other 95 simulation cells use weather alone. Actual tree stress and tree-level water demand are unknown.

The web app reads [replay-data.js](../public/replay-data.js), which already contains the predictions. No Python process runs when someone visits the website. Live mode uses a separate [weather balance](../public/conditions.js) and [roadworks tie-breaker](../public/proximity.js). The live forecasts use a different soil measure, so the simulation coefficients cannot be applied to them directly.

## Run from the WaterInsight folder

Use Python 3.10 or later in a virtual environment. All input files are included. The commands below assume that `python` runs the chosen interpreter.

```sh
python -m pip install -r ml/requirements.txt
python ml/build_replay.py --check
python ml/verify.py
```

The first check refits the model, compares every forecast and priority with the dashboard, and leaves results untouched. The second checks the input hashes and the original model's expected behavior, including missing values and the separation of past and future inputs.

## Rebuild after changing the model

Run this command when you want to replace the simulation results and reports.

```sh
python ml/build_replay.py
```

It regenerates `public/replay-data.js`, `ml/evaluation.json`, `ml/soil_forecast_check.csv` and `ml/priorities_2025.csv`. Restart the Node process after the rebuild. For a Docker deployment, rebuild the image. For a static website, upload the updated file from the public folder. Keep the training directory outside the web root.

Running `python ml/model.py` alone regenerates the reports and leaves the browser data unchanged. The independent `verify.py` test pins the original metrics. If your experiment intentionally changes them, compare your results with those reference values.

## How to read the Python code

Start with `run()` near the end of [model.py](model.py). It shows the complete workflow in a few lines. Follow the functions below when you want to inspect a specific calculation.

| Question | Functions to open |
|---|---|
| Where does each input come from? | `read()` loads trees, regional weather and daily measurements by cell. |
| What does the model see on a given day? | `past_weather()` and `inputs()` separate earlier observations from archived forecasts and build the nine features. |
| Where does the model learn? | `fit()` uses summer 2024 data to standardise features, solve the ridge regression and derive the weather cutoffs. |
| What does it predict? | `predict()` adds a predicted two-day change to the latest available soil estimate. |
| How is an inspection tier assigned? | `estimate_day()` and `grade()` combine the weather deficit and the soil forecast when one is available. |
| How does the map get its data? | `simulate()` builds a timeline per cell and `rank_visits()` orders visits. [build_replay.py](build_replay.py) writes the results to the browser module. |
| How is performance measured? | `evaluate()` compares the forecast with carrying the previous soil value forward. `write_reports()` saves the metrics and CSVs. |

### Follow one prediction

For a visit on 21 July 2025, the latest available soil estimate is from 20 July. The model combines it with recent rainfall, reference evapotranspiration and the archived weather outlook for 21 and 22 July. The DWD estimate from 22 July enters the evaluation after the prediction has been made.

The Python names `CellInputs`, `DailyEstimate` and `ForecastCheck` describe the values that pass between steps. Each row in a browser cell's `v` array follows the field order of `DailyEstimate`. The function `state()` in [dashboard.js](../public/dashboard.js) reads that row.

The regional weather inputs are in `data/weather.csv`. The tree locations and daily cell histories are in `data/tree_sites.csv` and `data/cells_daily.csv`. See [sources.json](sources.json) for the source locations and input checksums. The prepared extracts let you reproduce the model without downloading national weather grids.

## Spatial and time conventions

The fixed cohort covers planting years 2021–24. A later municipal snapshot identifies trees that were planted before the replay year and still appear in the register. Trees planted in 2025 lack a reliable planting month. This choice excludes those 543 records, plus every 2026 planting. Trees removed before the snapshot can be absent. The map does not reconstruct the full 2025 urban forest.

The municipal layer uses ETRS89 UTM zone 32N. Points were transformed to the DWD soil grid in Gauss-Krüger zone 3. Cell columns x and rows y use the upper-left origin (3459415, 5904501) in metres. Easting = 3459415 + 1000x + east_offset_m. Northing = 5904501 − 1000y − south_offset_m. Offsets are rounded down to metres. Cell IDs are internal. A cross-boundary square uses the most frequent district among its trees.

Local rain comes from hourly DWD RADOLAN RW data. Each tree was placed in the corresponding polar stereographic radar pixel using its unrounded location. We used DWD's spherical radius 6,370,040 m, 60° standard parallel, 10° central meridian and the ASCII file's declared lower-left corner. Values in tenths of a millimetre were converted to mm. Each cell's value is the mean over its tree locations, so areas with more registered trees contribute more. All 24 hourly readings were available in every sampled pixel for the May–August extracts of both years. The rainfall estimates come from gauge-adjusted radar.

Dates are UTC. For replay date D the past window comprises D−14 through D−1. Radar days contain hourly totals ending 00:50 through 23:50 UTC. Hour-ending precipitation and ET₀ from Open-Meteo use 01:00 through 00:00 the next day. The shared regional 48-hour outlook uses values at a 24-hour lead for D and a 48-hour lead for D+1. These time series combine forecast runs. Their nominal origins are at or before D 00:00. Later observed rainfall never stands in for the forecast. Archived inputs can include retrospective corrections or publication delays. Availability at the time of each forecast was not independently verified.

The separate panel for station 00691 uses past-day DWD air temperature, humidity, wind and gauge observations. Incomplete summaries stay blank. Wind is in m/s. Solar energy and reference evapotranspiration come from Open-Meteo at a Bremen location. Reference ET describes well-watered grass. Weather is regional except for rain history. On 91 summer 2025 days with complete gauge records, mean absolute daily difference between station and corresponding radar pixel was 0.358 mm. The products can share gauges, so this checks alignment only.

## How priority is computed

The weather shortfall is the previous 14 days of ET₀ minus local rainfall, plus forecast ET₀ minus forecast rainfall for the next two days. A negative result means a surplus. This is a weather balance, with no tree-specific infiltration, storage, runoff or watering model. Reference cutoffs are the rounded 90th, 75th and 50th percentiles of the same calculation across the fixed sites in summer 2024. The reference contains only one prior season.

| Visit priority | Weather shortfall |
|---|---|
| Check today | At least 36.1 mm |
| Within 24h | 23.0 to below 36.1 mm |
| Monitor | 7.9 to below 23.0 mm |
| Low priority | Below 7.9 mm |

The DWD 0–60 cm model estimates water available to plants under grass as a percentage of usable field capacity. NetCDF samples use a 0.1 scale and −9999 for no value. Values above 100% can occur. There are 93 cells with this proxy and 95 without it, covering 754 and 1,305 trees respectively. The modelled forecast can raise urgency to Check today below 30%, or at least Monitor from 30% to below 50%. These prototype rules borrow indicative cutoffs from the [UFZ topsoil legend](https://www.ufz.de/index.php?de=37937), which uses 0–25 cm. Neither depth nor land cover represents the actual environment around every street tree. The initial ranking rules were adjusted during exploration. Their effectiveness has not been validated.

The more urgent signal sets the tier. Weather-only cells keep the weather tier, so a missing soil value is never interpreted as dry or wet. Only covered cells can receive an extra soil flag, which can influence comparisons. Within a tier, sort by descending tree count, descending weather shortfall, then cell ID. On 18 of 92 dates the top tier includes all 188 cells. Review this sensitivity before planning any operational visits. Each record's rank is a planning heuristic, not a probability.

## Training and evaluation

A ridge regression with standardised predictors and a fixed penalty of 10 predicts the two-day change in the DWD grass proxy. Predictors include latest soil (D−1), three-day change, three-day radar rain and ET₀, archived 48-hour rain and ET₀, two interactions with soil and the square root of forecast rain. Add predicted change to the latest soil estimate and floor at zero. The target is DWD soil on D+1. Raw-unit coefficients are in evaluation.json. The UI shows a dashed line between the latest value and the 48-hour prediction. The intermediate point is not a separate prediction.

Training used June–August 2024. The later-season check uses June–August 2025. Each season has 93 cells × 92 days, with serial and spatial dependence. The same locations occur in both years. This tests time transfer for the DWD proxy. It cannot establish accuracy at uncovered sites or for individual trees. Mean absolute error in percentage points was calculated from the one-decimal displayed predictions.

| Period | Regression | Carry last value forward |
|---|---:|---:|
| June 2025 | 3.017 | 3.704 |
| July 2025 | 4.749 | 3.936 |
| August 2025 | 1.474 | 3.151 |
| Summer 2025 | 3.081 | 3.596 |

The model reduced average error by 14.32% overall and performed worse than persistence in July. The percentage refers to prediction error. Water savings have not been measured. Actual irrigation logs and field moisture measurements would be needed to assess recommendations and savings.

## Attribution and reuse

- Tree locations and attributes © [Umweltbetrieb Bremen](https://gris2.umweltbetrieb-bremen.de/arcgis/rest/services/Baumkataster/WMS_Baumkataster_UBB_offen/MapServer/layers), main street layer. The public catalogue and ArcGIS service show different rights notices. Confirm reuse terms before publishing the tree extract or app.
- Weather and grids © [Deutscher Wetterdienst, Climate Data Center](https://opendata.dwd.de/climate_environment/CDC/). Processed RADOLAN RW, station 00691 data and daily [soil moisture under grass, version 1.0](https://opendata.dwd.de/climate_environment/CDC/grids_germany/daily/soil_moisture/grass/). Data were cropped, reprojected, aggregated or used as regression targets.
- [Open-Meteo weather history](https://open-meteo.com/en/docs/historical-weather-api) and [Previous Runs](https://open-meteo.com/en/docs/previous-runs-api) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Regional data were aggregated and used to derive model features.
- Map, district boundaries and geographic context © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL, via [Geofabrik](https://download.geofabrik.de/europe/germany/bremen.html). Underlying map and tree sites are later snapshots.
- Open Sans font subsets © Google Corporation, distributed under Apache 2.0. See the public directory for the licence and notices.
