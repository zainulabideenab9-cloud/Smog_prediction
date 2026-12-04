# LahoreSmog cinematic upgrade — changelog

## What changed

### Backend (`src/insights.py`, routes in `src/api.py`)
- `GET /history?hours=48` — recent observed PM2.5/AQI points from the real
  feature frame; hours clamped to 6-168.
- `GET /pollutants` — latest PM10, carbon monoxide, nitrogen dioxide,
  sulphur dioxide, ozone, plus temperature, humidity, wind, precipitation,
  and pressure, with units. Missing values are `null`, never invented.
- `GET /alerts` — read-only forecast alerts at or above AQI 101 reusing
  `src/alerts.build_alerts` (most severe first). Nothing is written to disk.
- `GET /model-info` — best model, RMSE, MAE, R², and skill versus
  persistence per horizon from `reports/model_metrics.json`, plus a
  `model_loaded` flag that is true only when a trained model bundle loads.
  When no model is loaded, the note states that forecasts use the
  persistence fallback.
- `GET /aqi?pm25=120` — what-if conversion through the existing
  `src/aqi.py` scale; negative PM2.5 returns HTTP 422.
- `GET /planner` — best/worst forecast windows, a transparent outdoor
  score (`round(max(0, 100 - AQI/5))` on the best window), a recommendation,
  and activity verdicts by health band.

Existing endpoints (`/`, `/health`, `/current`, `/forecast`, `/stations`,
`/ws/predictions`), payload shapes, function signatures, AQI breakpoints,
feature names, config values, and the model pickle format are unchanged.
New combined logic lives in `src/insights.py` to avoid a circular import
with `src/alerts.py`.

### Frontend (`static/index.html`, `static/styles.css`, `static/app.js`)
- The existing interactive Lahore map, click-a-place location forecast,
  weather scene, saved locations, live forecast chart, and 15-day history
  with 3-day prediction are preserved, including their element IDs
  (`lahore-map`, `history-15d-body`, `forecast-3d-cards`) and functions
  (`fetchLocationForecast`, `drawHistory3dChart`, `adviceForAqi`).
- A dark cinematic theme layer restyles the page (AQI-reactive accents,
  glass cards, animated gauge) without removing existing features.
- New Insights section: hourly history chart with 24h / 48h / 7-day
  toggle, outdoor planner with score ring, pollutant/weather tiles, PM2.5
  what-if slider backed by `/aqi`, and a model transparency panel with a
  Model-backed / Persistence fallback badge.
- Alert banner (shown only when alerts exist) and forecast JSON/CSV export.
- Each new loader fails soft so one endpoint never blanks the page.
  Reduced-motion preferences are respected and category text always
  accompanies colour.

### Dependencies
- FastAPI is pinned to `0.115.6` in `requirements.txt` and
  `api/requirements.txt`. A fresh install of the latest FastAPI in the
  test environment returned HTTP 500 from a telemetry incompatibility;
  the pinned version passes the full suite and HTTP smoke checks.

### Tests
- Added `tests/test_insights.py` and `tests/test_insights_api.py`.
- Existing test files were not edited.

## How to verify

```bash
pip install -r requirements.txt
python -m unittest discover -s tests
uvicorn src.api:app --reload
# open http://127.0.0.1:8000
```

## Honest limitations

- Open-Meteo values are modelled/gridded estimates, not official Lahore
  reference-station observations. The UI says this wherever values appear.
- Lahore zones are city context zones with no per-zone AQI; the app does
  not invent zone-level readings.
- Without `models/lahoresmog_models.pkl`, forecasts use the persistence
  fallback. The model panel reports this instead of claiming model-backed
  forecasts. The pickle is intentionally not part of this upgrade bundle.
- On Vercel serverless, the WebSocket stream cannot stay connected; the
  page falls back to REST data plus the Refresh button.
- History and pollutant values depend on the same Open-Meteo frame as the
  forecast; unavailable source values appear as dashes.
