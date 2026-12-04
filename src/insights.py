"""Insight payloads for the LahoreSmog cinematic upgrade.

These helpers sit on top of the existing prediction service. They add
history, pollutant/weather, alert, model-transparency, what-if AQI, and
outdoor-planner payloads without changing any existing payload shape.

Import direction matters: ``src.alerts`` already imports from
``src.prediction_service``, so combined logic lives here (importing from
both) and ``src.api`` imports from this module. Nothing here is imported
by ``prediction_service`` or ``alerts``, so no import cycle is created.

Every value comes from the real feature frame, the real forecast, or
``reports/model_metrics.json``. Nothing is invented: missing pollutant
or weather columns are reported as ``None``, zones keep no per-zone AQI,
and the model panel says plainly when forecasts use the persistence
fallback because no trained model file is loaded.
"""

from __future__ import annotations

import json

import pandas as pd

from config import ALERT_AQI_THRESHOLD, PROJECT_ROOT
from src.alerts import build_alerts
from src.aqi import aqi_category, pm25_to_aqi
from src.prediction_service import forecast_payload, load_latest_frame, load_models

METRICS_PATH = PROJECT_ROOT / "reports" / "model_metrics.json"

POLLUTANT_COLUMNS = [
    "pm10",
    "carbon_monoxide",
    "nitrogen_dioxide",
    "sulphur_dioxide",
    "ozone",
]

WEATHER_COLUMNS = [
    "temperature_2m",
    "relative_humidity_2m",
    "wind_speed_10m",
    "wind_direction_10m",
    "precipitation",
    "surface_pressure",
]

UNITS = {
    "pm10": "ug/m3",
    "carbon_monoxide": "ug/m3",
    "nitrogen_dioxide": "ug/m3",
    "sulphur_dioxide": "ug/m3",
    "ozone": "ug/m3",
    "temperature_2m": "°C",
    "relative_humidity_2m": "%",
    "wind_speed_10m": "km/h",
    "wind_direction_10m": "degrees",
    "precipitation": "mm",
    "surface_pressure": "hPa",
}

MIN_HISTORY_HOURS = 6
MAX_HISTORY_HOURS = 168


def _frame_or_latest(frame: pd.DataFrame | None) -> pd.DataFrame:
    return frame if frame is not None else load_latest_frame()


def _latest_value(frame: pd.DataFrame, column: str) -> float | None:
    """Return the latest numeric value for a column, or None if absent."""
    if frame.empty or column not in frame.columns:
        return None
    value = frame.iloc[-1][column]
    if value is None or pd.isna(value):
        return None
    return round(float(value), 2)


def history_payload(frame: pd.DataFrame | None = None, hours: int = 48) -> dict:
    """Return the most recent observed PM2.5/AQI points from the frame.

    ``hours`` is clamped to 6..168 so the endpoint stays cheap on
    serverless deployments. Points are real frame rows only.
    """
    frame = _frame_or_latest(frame)
    clamped = max(MIN_HISTORY_HOURS, min(MAX_HISTORY_HOURS, int(hours)))
    points = []
    if not frame.empty:
        for _index, row in frame.tail(clamped).iterrows():
            pm25 = float(row["pm2_5"])
            aqi = pm25_to_aqi(pm25)
            points.append(
                {
                    "timestamp": str(row["timestamp"]),
                    "pm25": round(pm25, 1),
                    "aqi": aqi,
                    "category": aqi_category(aqi),
                }
            )
    return {"points": points, "hours": clamped}


def pollutants_payload(frame: pd.DataFrame | None = None) -> dict:
    """Return latest pollutant and weather values from the frame.

    Missing columns or NaN values become ``None`` so the UI can show a
    dash instead of a made-up number.
    """
    frame = _frame_or_latest(frame)
    timestamp = str(frame.iloc[-1]["timestamp"]) if not frame.empty else None
    return {
        "timestamp": timestamp,
        "pollutants": {column: _latest_value(frame, column) for column in POLLUTANT_COLUMNS},
        "weather": {column: _latest_value(frame, column) for column in WEATHER_COLUMNS},
        "units": UNITS,
        "source": "Open-Meteo modelled estimate",
    }


def alerts_payload(forecast: list[dict] | None = None) -> dict:
    """Return threshold alerts for the current forecast (read-only).

    Reuses ``src.alerts.build_alerts`` so ordering (highest AQI first)
    and message wording match the existing alert log. Nothing is written
    to disk; serverless filesystems are ephemeral.
    """
    points = forecast if forecast is not None else forecast_payload(24)["forecast"]
    return {"threshold": ALERT_AQI_THRESHOLD, "alerts": build_alerts(points, ALERT_AQI_THRESHOLD)}


def model_info_payload(models: dict | None = None) -> dict:
    """Return model transparency info from the saved metrics report.

    ``model_loaded`` is true only when a trained model bundle is
    actually available. When it is false, the note states that forecasts
    use the persistence fallback.
    """
    bundle = models if models is not None else load_models()
    model_loaded = bool(bundle)
    horizons: dict[str, dict] = {}
    if METRICS_PATH.exists():
        metrics = json.loads(METRICS_PATH.read_text())
        for horizon in ["1h", "6h", "12h", "24h"]:
            entry = metrics.get(horizon)
            if not entry:
                continue
            best_name = entry.get("best_model")
            best = entry.get(best_name, {}) if best_name else {}
            horizons[horizon] = {
                "best_model": best_name,
                "rmse": best.get("rmse"),
                "mae": best.get("mae"),
                "r2": best.get("r2"),
                "skill_vs_persistence": best.get("skill_vs_persistence"),
            }
    if model_loaded:
        note = "Trained models are loaded; forecasts are model-backed."
    else:
        note = (
            "Trained model file is not loaded; forecasts use the persistence "
            "fallback (next PM2.5 equals current PM2.5)."
        )
    return {
        "model_loaded": model_loaded,
        "model_horizons": sorted(bundle.keys()) if model_loaded else [],
        "horizons": horizons,
        "metrics_source": "reports/model_metrics.json",
        "note": note,
    }


def aqi_payload(pm25: float) -> dict:
    """Convert a what-if PM2.5 value to AQI using the project scale."""
    value = float(pm25)
    aqi = pm25_to_aqi(value)  # raises ValueError for negative values
    return {"pm25": round(value, 1), "aqi": aqi, "category": aqi_category(aqi)}


def outdoor_score(aqi: int) -> int:
    """Return a transparent 0-100 outdoor score for an AQI value.

    Linear by design so it is easy to explain: 100 at AQI 0, 0 at
    AQI 500, rounded to the nearest whole number.
    """
    return int(round(max(0.0, min(100.0, 100.0 - float(aqi) / 5.0))))


def activity_verdicts(aqi: int) -> list[dict]:
    """Return outdoor activity verdicts for an AQI value by health band."""
    if aqi <= 50:
        verdict = "Good to go"
        detail = "Air is good; outdoor activity is fine for most people."
    elif aqi <= 100:
        verdict = "Okay with care"
        detail = "Air is moderate; sensitive people should watch symptoms during long activity."
    elif aqi <= 150:
        verdict = "Sensitive groups: reduce"
        detail = "Sensitive groups should reduce prolonged outdoor exertion and consider a mask."
    elif aqi <= 200:
        verdict = "Reduce exertion"
        detail = "Everyone should reduce prolonged outdoor exertion; sensitive groups should avoid it."
    elif aqi <= 300:
        verdict = "Avoid outdoors"
        detail = "Avoid outdoor exertion where possible; use a well-fitting mask if you must go out."
    else:
        verdict = "Stay indoors"
        detail = "Hazardous air; stay indoors where possible and keep windows closed."
    return [
        {"name": name, "verdict": verdict, "detail": detail}
        for name in ["Walk", "Run", "Cycling", "Children outdoors"]
    ]


def planner_payload(forecast: list[dict] | None = None) -> dict:
    """Build an outdoor-activity planner from forecast points only."""
    points = forecast if forecast is not None else forecast_payload(24)["forecast"]
    if not points:
        return {
            "best_window": None,
            "worst_window": None,
            "outdoor_score": 0,
            "recommendation": "Forecast is unavailable right now; check current AQI before planning outdoor activity.",
            "activities": [],
        }
    best = min(points, key=lambda point: int(point["aqi"]))
    worst = max(points, key=lambda point: int(point["aqi"]))
    best_aqi = int(best["aqi"])
    score = outdoor_score(best_aqi)
    if best_aqi <= 50:
        recommendation = f"Best window is +{best['horizon_hours']}h (AQI {best_aqi}); outdoor plans look fine."
    elif best_aqi <= 100:
        recommendation = f"Best window is +{best['horizon_hours']}h (AQI {best_aqi}); light outdoor activity is reasonable."
    elif best_aqi <= 150:
        recommendation = f"Best window is +{best['horizon_hours']}h (AQI {best_aqi}); sensitive groups should keep it short."
    elif best_aqi <= 200:
        recommendation = f"Even the best window (+{best['horizon_hours']}h, AQI {best_aqi}) is unhealthy; shorten outdoor time."
    else:
        recommendation = f"Air stays poor across the forecast (best +{best['horizon_hours']}h, AQI {best_aqi}); postpone outdoor plans."
    return {
        "best_window": best,
        "worst_window": worst,
        "outdoor_score": score,
        "recommendation": recommendation,
        "activities": activity_verdicts(best_aqi),
    }
