# WaterInsight

**Urban Tree Irrigation Planner · Bremen, Germany**

WaterInsight helps field crews in Bremen decide which areas to visit first by showing where young street trees may need water and how many grow in each area. The goal is to save water by helping crews avoid unnecessary watering.

Each square on the map covers 1 km². Select a square to see its trees, recent rainfall, estimated water loss, and why it ranks high or low on the visit list. You can save the areas you plan to visit and download your list as a CSV file.

On 21 July 2025, a cell in Osterholz ranked first for inspection even though its weather deficit alone suggested a routine check. The soil forecast explains why. The [worked example](#worked-example) traces that decision from nine input values to the map.

## Index

1. [Quick start](#quick-start)
2. [Live map and summer simulation](#live-map-and-summer-simulation)
3. [System architecture](#system-architecture)
4. [Component guide](#component-guide)
5. [Water deficit and visit priority](#water-deficit-and-visit-priority)
6. [Machine learning mathematics](#machine-learning-mathematics) · [Target](#prediction-target) · [Features](#nine-input-features) · [Ridge regression](#ridge-regression) · [Prediction](#making-a-prediction)
7. [Worked example](#worked-example)
8. [Evaluation](#evaluation)
9. [Reproduce the model and run tests](#reproduce-the-model-and-run-tests)
10. [API and deployment](#api-and-deployment)
11. [Limitations and data credits](#limitations-and-data-credits)

## Quick start

Use **Node.js 22.13 or later**. From the directory containing [server.mjs](server.mjs), run

```sh
node server.mjs
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The app uses built-in Node modules, local assets and public feeds. It starts without an installation step, database or API key. Python is needed only to retrain the model or run the optional projection check.

**Try a three-minute tour**

1. Open **Live** and select a coloured cell. Use **View details** to inspect the water balance and the weather timestamps.
2. Select **Construction** and change the search radius from 25 m to 50 m. Check which trees are near scheduled works.
3. Switch to **Summer 2025 · Simulation** and choose **21 July**. Open **Visit list → By priority** and select **T-31 · Osterholz**.
4. Compare **1 July**, when all 188 cells reached the highest tier, with **6 July**, when none did. Use **Export list as CSV** to save the current list.

## Live map and summer simulation

The two views answer different questions. Live helps plan inspections under current conditions. The simulation lets you explore a dry spell even when recent rain has left the live map with no urgent cells.

| | Live | Summer 2025 simulation |
|---|---|---|
| Tree selection | 2,536 trees planted in 2022–2026 | 2,059 trees planted in 2021–2024 |
| Coverage | 211 occupied cells | 188 occupied cells over 92 days |
| Weather | DWD ICON at 24 representative locations, plus readings from Bremen station 00691 | Local radar rainfall, regional reference water loss and archived forecasts |
| Priority | Weather deficit with a roadworks tie-breaker | Weather deficit plus a ridge regression soil forecast where available |
| Soil | Modelled 9–27 cm volumetric moisture for context | Modelled plant-available water under grass at 0–60 cm for 93 cells |
| Updates | Refreshes while the page is visible | Fixed daily results from 1 June through 31 August 2025 |

**Where machine learning runs.** Python trains the regression and writes the simulation forecasts before deployment. The browser loads the saved results when you move the timeline. Live mode calculates priorities in JavaScript. Its soil feed measures a different quantity at a different depth, so the simulation coefficients cannot be applied directly.

Each square covers 1 km² and contains at least one tree from the selected inventory. A blank area can still contain other trees. The live inventory is a snapshot processed on 7 December 2026. The tree selection and positions stay fixed as the weather changes.

## System architecture

```mermaid
flowchart TD
    A["Live weather feeds"] --> B["14-day history and 48-hour outlook"]
    B --> C["Live weather tier"]
    D["Bremen roadworks and tree positions"] --> E["Nearby tree count"]
    C --> F["Live visit order"]
    E -->|Break ties| F
    G["Summer 2024 data"] --> H["Fit ridge regression"]
    H --> I["2025 soil forecasts"]
    J["Archived 2025 inputs"] --> I
    J --> K["2025 weather tier"]
    I -->|93 cells| L["Simulation visit order"]
    K -->|188 cells| L
    F --> M["Interactive map and CSV export"]
    L --> M
```

The Node server caches validated feeds. The browser calculates the live ranking and draws the map. The simulation reads a local JavaScript data file. Saved selections and the construction radius stay in browser storage, with separate visit lists for the two views.

## Component guide

### Browser and live data

| Files | Responsibility |
|---|---|
| [index.html](public/index.html) · [simulation.html](public/simulation.html) · [globals.css](public/globals.css) | Define the two views, timeline, dialogs, map controls and responsive layout. |
| [start.js](public/start.js) · [simulation-help.js](public/simulation-help.js) | Load the dashboard and handle the simulation explanation on hover, focus or tap. |
| [dashboard.js](public/dashboard.js) | Draw the grid, handle zoom and selection, build charts, rank visits and export CSV files. `state()` selects live calculations or stored daily estimates. |
| [sites.js](public/sites.js) · [bremen.webp](public/bremen.webp) | Store tree offsets, cell identifiers, weather-location assignments and the local basemap. |
| [conditions.js](public/conditions.js) | Validate station and forecast data, aggregate hourly values and calculate the live water deficit. |
| [roadwork-feed.js](public/roadwork-feed.js) · [fit-bremen.py](scripts/fit-bremen.py) | Convert roadwork geometry to the local metre grid. The optional Python script reproduces the projection coefficients with GDAL and NumPy. |
| [proximity.js](public/proximity.js) · [construction.js](public/construction.js) | Filter scheduled works, measure distances, count distinct nearby trees and display construction details. |
| [snapshot.js](public/snapshot.js) · [works-snapshot.js](public/works-snapshot.js) | Supply dated fallback data while live requests are pending or unavailable. |
| [server.mjs](server.mjs) · [feeds.json](lib/feeds.json) · [package.json](package.json) | Serve the public files, restrict requests to known feeds, share in-flight requests and expose start and test commands. |

### Machine learning and simulation

| Files | Responsibility |
|---|---|
| [tree_sites.csv](ml/data/tree_sites.csv) | Historical tree cohort, planting years, grid IDs and locations within each cell. |
| [cells_daily.csv](ml/data/cells_daily.csv) · [weather.csv](ml/data/weather.csv) | Daily cell rainfall and soil estimates, regional weather and archived two-day outlooks. |
| [model.py](ml/model.py) | Start at `run()`. It loads the data, fits the regression, simulates each date, ranks cells and evaluates the forecasts. |
| [evaluation.json](ml/evaluation.json) | Fitted intercept, nine coefficients, tier thresholds, coverage and error metrics. |
| [priorities_2025.csv](ml/priorities_2025.csv) · [soil_forecast_check.csv](ml/soil_forecast_check.csv) | All 17,296 ranked cell-days and 8,556 forecast comparisons against later DWD estimates. |
| [build_replay.py](ml/build_replay.py) · [replay-data.js](public/replay-data.js) | Generate or verify the browser data. Each cell's `v` array holds one row per date in the field order of `DailyEstimate`. |
| [verify.py](ml/verify.py) · [sources.json](ml/sources.json) | Check input hashes, coverage, date boundaries, missing soil data, future-data leakage and reference metrics. |
| [ML guide](ml/README.md) · [requirements.txt](ml/requirements.txt) | Explain the underlying datasets, coordinate system and Python dependency. |

[Back to index](#index)

## Water deficit and visit priority

### Weather balance

Let $P$ be precipitation and $E$ be reference evapotranspiration (ET₀), both in millimetres. ET₀ estimates how much water a well-watered reference grass surface would lose. WaterInsight adds the past 14 days of water loss minus rain to the same balance over the next 48 hours.

$$
G = (E_{14} - P_{14}) + (E_{48} - P_{48})
$$

A positive $G$ signals a weather deficit. A negative $G$ signals a surplus. In live mode, `processGroup()` uses 336 completed hours and the following 48 forecast hours. These windows do not overlap. Multiple cells can share a weather point.

The weather tier uses $G$ rounded to one decimal place. The three cutoffs are the rounded 90th, 75th and 50th percentiles of deficits over **all 188 simulation cells in summer 2024**. The live application uses the same fixed thresholds.

| Priority | Weather deficit | Soil forecast in the simulation |
|---|---|---|
| **Check today** | 36.1 mm or more | Below 30% |
| **Within 24h** | 23.0 to below 36.1 mm | No separate soil threshold |
| **Monitor** | 7.9 to below 23.0 mm | 30% to below 50% |
| **Low priority** | Below 7.9 mm | 50% or more |

The soil cutoffs are fixed screening rules. The simulation assigns the **more urgent** of the weather and soil tiers. In the code, tiers run from 0 for *Check today* to 3 for *Low priority*, so `grade()` takes the smaller tier number. The 95 cells without a soil estimate keep their weather tier. Missing soil values are never counted as zero.

### Roadworks and ordering

Live mode checks VMZ Bremen roadwork notices scheduled for the current date in `Europe/Berlin`. The default radius is **25 m**, with **50 m** and **100 m** options. For each tree, the app measures the shortest distance to a mapped road segment or, when only a pin exists, to that point. A tree near several projects counts once within its cell. The search also covers works across cell boundaries.

Within each tier, the visit list applies these rules in order.

1. More distinct trees near roadworks, only in live mode with a confirmed current schedule.
2. More trees in the cell.
3. Larger weather deficit.
4. Cell ID, alphabetically.

A construction notice can change the order of visits within a tier. It never raises the weather tier. Stale schedules and the historical simulation skip the construction tie-breaker.

## Machine learning mathematics

### Prediction target

The simulation asks **how much plant-available soil water will change in the next 48 hours**. Germany’s national weather service, Deutscher Wetterdienst (DWD), supplies a modelled soil value under grass at 0–60 cm depth, expressed as a percentage of usable field capacity. Denote this value on date $t$ by $S_t$. It is a proxy for local conditions. Tree roots may reach different depths.

At the start of planning day $t$, the latest available soil value is $S_{t-1}$. The forecast ends on $t+1$. The training label is the difference between those two values, in **percentage points**.

$$
y_t = S_{t+1} - S_{t-1}
$$

For 21 July, the starting value comes from 20 July and the target comes from 22 July. During evaluation, the later DWD value is read only after the prediction and tier have been calculated.

### Nine input features

[`inputs()` in model.py](ml/model.py) builds one feature vector per eligible cell and day. Let $s=S_{t-1}$. The three-day totals cover $t-3$ through $t-1$. The 48-hour totals use archived forecasts for $t$ and $t+1$.

| Feature | Value | What it describes |
|---|---|---|
| 1. Latest soil water | $s$ | Starting condition |
| 2. Three-day soil change | $s-S_{t-4}$ | Recent drying or recovery |
| 3. Recent rainfall | $P_3$ | Three days of radar rainfall at tree locations |
| 4. Recent ET₀ | $E_3$ | Three days of reference water loss |
| 5. Forecast rainfall | $P_{48}$ | Expected incoming water |
| 6. Forecast ET₀ | $E_{48}$ | Expected water loss |
| 7. Rain × soil | $P_{48}s/100$ | Allows the effect of rain to vary with starting moisture |
| 8. ET₀ × soil | $E_{48}s/100$ | Allows the effect of water loss to vary with starting moisture |
| 9. Square root of rain | $\sqrt{P_{48}}$ | Allows a curved response to forecast rainfall |

The 14-day deficit sets the weather tier separately. Tree count, construction proximity and station temperature are outside the regression feature vector.

### Ridge regression

The training period covers June through August 2024. **93 cells × 92 days = 8,556 rows**. The design matrix $X$ has nine columns. The model fits one set of coefficients across the 93 cells.

**Step 1. Standardise the features.** For column $j$, compute its mean $\mu_j$ and population standard deviation $\sigma_j$ from the training data. Subtract the target mean $\bar y$ from each training label.

$$
Z_{ij} = \frac{X_{ij}-\mu_j}{\sigma_j}
\qquad
y_{c,i} = y_i - \bar y
$$

This puts millimetres, percentages and interaction terms on comparable scales before regularisation.

**Step 2. Fit the weights.** Ridge regression trades off squared prediction error against a penalty on large coefficients. This helps when predictors overlap, as forecast rain and its square root do. The code fixes $\lambda=10$ and uses a sum of squared errors.

$$
\hat w = \arg\min_w \left(
\lVert y_c-Zw\rVert_2^2 + 10\lVert w\rVert_2^2
\right)
$$

Setting the derivative to zero gives a system of nine linear equations. [`fit()`](ml/model.py) solves it with `numpy.linalg.solve`.

$$
(Z^\top Z + 10I_9)\hat w = Z^\top y_c
$$

**Step 3. Convert back to the original units.** The intercept is separate from the penalty. The exported coefficients can be applied directly to the nine unstandardised inputs.

$$
\beta_j = \frac{\hat w_j}{\sigma_j}
\qquad
b = \bar y - \sum_{j=1}^{9}\mu_j\beta_j
$$

### Making a prediction

[`predict()`](ml/model.py) estimates the change, adds it to the latest soil value and applies a lower bound of zero.

$$
\widehat{\Delta S} = b + \sum_{j=1}^{9} \beta_j x_j
$$

$$
\widehat S_{t+1} = \max(0,\ s+\widehat{\Delta S})
$$

The model can return values above 100% because the reference is usable field capacity. `estimate_day()` rounds the forecast to one decimal place before applying the soil thresholds. The [saved coefficients](ml/evaluation.json) are sufficient to reproduce the calculation.

## Worked example

**Osterholz · T-31 · 21 July 2025 · 23 trees**

The calculation below uses the bundled historical inputs before display rounding.

**1. Calculate the weather deficit.** The previous 14 days had 49.32 mm of reference water loss and 35.201 mm of rainfall. The outlook adds 5.81 mm of water loss and 5.00 mm of rain.

$$
G = (49.32 - 35.201) + (5.81 - 5.00) = 14.929\ \mathrm{mm}
$$

The weather tier for **14.9 mm** is **Monitor**.

**2. Forecast soil water.** Multiply each feature by its fitted coefficient. The final column gives each term in the predicted change, in percentage points. Values below are rounded for readability.

| Feature | Input | Coefficient | Product |
|---|---:|---:|---:|
| Latest soil water | 21.3 | -0.1258197 | -2.67996 |
| Three-day soil change | -8.6 | 0.1665042 | -1.43194 |
| Recent rain | 0 | -0.0854599 | 0.00000 |
| Recent ET₀ | 13.04 | 0.8824182 | 11.50673 |
| Forecast rain | 5 | -0.3630045 | -1.81502 |
| Forecast ET₀ | 5.81 | -1.5787169 | -9.17235 |
| Rain × soil | 1.065 | 0.0753416 | 0.08024 |
| ET₀ × soil | 1.23753 | 1.3666787 | 1.69131 |
| Square root of rain | 2.23607 | 3.6823764 | 8.23404 |

The products sum to 6.4131. Adding the intercept of 0.4732 gives a predicted increase of 6.8863 percentage points. A single coefficient can be misleading here because rainfall appears in three related terms.

$$
\widehat S_{t+1} = \max(0,\ 21.3 + 6.8863) \approx 28.2\%
$$

**3. Assign the visit priority.** Even after the predicted recovery, 28.2% is below the 30% threshold. The soil rule raises the cell to **Check today**. Its 23 trees put it first among equally urgent cells.

| Cell on 21 July | Deficit | Weather tier | Soil forecast | Final tier | Rank |
|---|---:|---|---:|---|---:|
| T-31 · Osterholz | 14.9 mm | Monitor | 28.2% | Check today | 1 |
| N-24 · Horn-Lehe | 26.0 mm | Within 24h | 58.9% | Within 24h | 28 |

**4. Check the result.** The later DWD estimate for T-31 was 22.4%. The forecast was 5.8 percentage points too high. Simply carrying 21.3% forward would have missed by 1.1 points. Both forecasts still fall in the same inspection tier.

<details>
<summary>Reproduce the Osterholz calculation in Python</summary>

After [installing NumPy](#reproduce-the-model-and-run-tests), run this from the repository root. It reads the same functions and CSVs used by the simulation.

```python
from datetime import date
from ml import model

sites, weather, history = model.read()
fitted = model.fit(sites, weather, history)
day = date(2025, 7, 21)
context = model.past_weather(weather, day)
sample = model.inputs(history["T-31"], weather, day, context)
estimate = model.estimate_day(fitted, sample)

print([round(value, 5) for value in sample.features])
print(estimate.deficit_mm, estimate.predicted_soil, model.LABELS[estimate.priority])
# 14.9 28.2 Check today
```

</details>

## Evaluation

The model was trained on summer 2024 and evaluated on summer 2025 for the **same 93 cells**. Each cell contributes 92 forecasts per summer. The baseline, called *persistence*, carries the latest soil value forward unchanged. Both methods are scored against the later DWD value.

The evaluation uses the one-decimal forecasts shown in the app. Mean absolute error (MAE) measures the average size of a miss in percentage points. Lower values are better.

$$
\mathrm{MAE} = \frac{1}{n}\sum_{i=1}^{n}\left|\widehat S_i - S_i\right|
$$

| 2025 period | Ridge MAE | Persistence MAE | Lower error |
|---|---:|---:|---|
| June | 3.017 | 3.704 | Ridge |
| July | 4.749 | 3.936 | Persistence |
| August | 1.474 | 3.151 | Ridge |
| **Full summer** | **3.081** | **3.596** | **Ridge** |

$$
\text{Relative error reduction}
=100\left(1-\frac{\mathrm{MAE}_{\text{ridge}}}{\mathrm{MAE}_{\text{persistence}}}\right)
\approx 14.32\%
$$

Ridge reduced average error by **14.32%** over the summer. Persistence performed better in July. This tests performance in a later summer at the same locations. The percentage measures prediction error. Water savings and performance in other cities remain untested.

The soil rule raised the weather-only tier on **504 of 17,296 cell-days**. On 18 dates every cell reached *Check today*. On 37 dates no cell did. These counts describe how the ranking behaves. Field observations would be needed to assess whether each visit was necessary.

Inspect the [forecast comparisons](ml/soil_forecast_check.csv), [daily ranks](ml/priorities_2025.csv) and [evaluation report](ml/evaluation.json).

[Back to index](#index)

## Reproduce the model and run tests

Use **Python 3.10+** and [NumPy](ml/requirements.txt) for the offline workflow. The three prepared CSVs are included. Run the following from the repository root on Linux or macOS.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r ml/requirements.txt
python ml/build_replay.py --check
python ml/verify.py
```

On Windows PowerShell, activate the environment with `.venv\Scripts\Activate.ps1`. The replay check refits the model and compares every daily row and the evaluation report with the browser data. A matching run prints `Match: 188 cells, 92 days, 8,556 soil forecasts.`

| Command | What it does |
|---|---|
| `python ml/model.py` | Retrains the model and rewrites the two report CSVs and `ml/evaluation.json`. |
| `python ml/build_replay.py` | Rebuilds those reports **and** `public/replay-data.js`. Restart Node or rebuild the container to serve the new results. |
| `npm test` | Runs the offline [weather and simulation](tests/conditions.test.mjs), [roadworks](tests/roadworks.test.mjs) and [server](tests/server.test.mjs) tests. |
| `npm run check:feeds` | Uses [check-feeds.mjs](scripts/check-feeds.mjs) to request the five live feeds and print their UTC timestamps. Requires internet access. |
| `python scripts/fit-bremen.py` | Checks local coordinate conversion against the GDAL `gdaltransform` executable at 2,000 test points. |

The checks in [verify.py](ml/verify.py) also replace future observations in memory and check that the earlier features and fitted model stay unchanged. Its reference metrics describe the original experiment. Keep those results for comparison when changing the model.

## API and deployment

### Server endpoints

The [server](server.mjs) accepts `GET` and `HEAD`. It validates each upstream response before caching it in memory. Browser refresh intervals are separate from server cache lifetimes.

| Endpoint | Response | Server cache |
|---|---|---:|
| `/healthz` | Web process health | None |
| `/api/weather?feed=station` | DWD Bremen station 00691 via Bright Sky | 2 min |
| `/api/weather?feed=area0`, `area1` or `area2` | Eight ICON forecast locations per request via Open-Meteo | 10 min |
| `/api/roadworks` | VMZ Bremen construction GeoJSON | 5 min |

While visible, the app normally checks the station and roadworks every 10 minutes and model weather every 30 minutes. If the server request fails, the browser can try the same public provider directly. Check the displayed timestamps. Station data older than 90 minutes and weather model data older than three hours are labelled as saved. Roadworks only affect the ranking when the feed is confirmed and no more than 90 minutes old.

### Hosting options

> **Before publishing a repository or site**, review the [data reuse notes](#limitations-and-data-credits). The public JavaScript includes processed tree positions. The server has no built-in login.

| Setup | Instructions |
|---|---|
| Node.js | Run `node server.mjs`. Set `HOST` and `PORT` to override the local defaults. |
| Docker | Run `docker compose up -d --build` with [compose.yaml](compose.yaml). The app listens on the host's loopback interface at port 3000. |
| Managed container | Build the [Dockerfile](Dockerfile) from the repository root. Use `/healthz` for the health check. The image serves the prebuilt results and excludes the training directory. |
| Static hosting | Upload the contents of [public](public/) together. Serve `index.html` by default and `.js` files as JavaScript. Visitors contact providers directly, so the shared cache is unavailable. |

<details>
<summary>Serve a domain over HTTPS with Docker Compose and Caddy</summary>

Point your hostname at the server. Allow inbound TCP connections on ports 80 and 443. Use this configuration when those ports are available to Caddy. If another reverse proxy already owns them, run the loopback Docker configuration and forward the entire hostname to `http://127.0.0.1:3000`.

1. Create a local `.env` file containing `DOMAIN=trees.example.org`. Replace the example with your hostname, without a scheme or path.
2. Start [compose.https.yaml](compose.https.yaml) with the included [Caddyfile](Caddyfile).

```sh
docker compose -f compose.https.yaml config --quiet
docker compose -f compose.https.yaml up -d --build
docker compose -f compose.https.yaml ps
```

Caddy proxies the app over the internal Docker network. Keep the named certificate volumes between restarts. To inspect startup issues, run `docker compose -f compose.https.yaml logs --tail=100`. Stop with `docker compose -f compose.https.yaml down`.

</details>

## Limitations and data credits

**Use the map to prioritise inspections.** A high tier cannot establish how many litres a tree needs. The project has no irrigation history, root-zone sensor measurements or direct observations of tree health. Traffic, species-specific water demand and private building works are outside the model. Summer thresholds have no winter calibration.

The simulation uses trees retained in a later municipal snapshot. Archived weather can include retrospective corrections. See the [ML guide](ml/README.md) for spatial and time conventions, and [sources.json](ml/sources.json) for input URLs and checksums.

| Source | Contribution and reuse notes |
|---|---|
| [Umweltbetrieb Bremen](https://gris2.umweltbetrieb-bremen.de/arcgis/rest/services/Baumkataster/WMS_Baumkataster_UBB_offen/MapServer) | Street-tree register. The service lists all rights reserved. Confirm permission to redistribute the tree extracts and processed positions before public release. |
| [DWD Climate Data Center](https://opendata.dwd.de/climate_environment/CDC/) · [Bright Sky](https://brightsky.dev/) | RADOLAN rainfall, Bremen station observations and [modelled soil water under grass](https://opendata.dwd.de/climate_environment/CDC/grids_germany/daily/soil_moisture/grass/). |
| [Open-Meteo](https://open-meteo.com/en/docs/dwd-api) · [Previous Runs](https://open-meteo.com/en/docs/previous-runs-api) | ICON forecasts and weather series aggregated for this project. Retain [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) attribution. The [free API terms](https://open-meteo.com/en/terms) limit use to non-commercial applications and impose request limits. |
| [VMZ Bremen](https://vmz.bremen.de/baustellen/aktuell) | Scheduled roadworks and [mapped geometry](https://vmz.bremen.de/geojson/construction-work.geojson). Check reuse terms for the included snapshot. |
| [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [Geofabrik](https://download.geofabrik.de/europe/germany/bremen.html) | Basemap and geographic context under ODbL. Keep the map credits visible. |
| Open Sans | Local font subsets. See the [font notice](public/OpenSans-notice.txt) and [Apache 2.0 licence](public/Apache-2.0.txt). |

[Back to index](#index)
