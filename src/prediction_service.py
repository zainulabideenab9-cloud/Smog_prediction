"""Prediction payload logic shared by API, socket, and dashboard."""

from __future__ import annotations

import json
import pickle
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

from config import LAHORE_LATITUDE, LAHORE_LONGITUDE, MODEL_DIR, RAW_DATA_DIR
from src.aqi import aqi_category, pm25_to_aqi
from src.data_fetch import fetch_lahore_dataset, fetch_location_weather_and_air, merge_hourly
from src.features import build_feature_frame
from src.stations import LAHORE_ZONES


def _lahore_now() -> pd.Timestamp:
    """Return the current Lahore wall-clock time as a timezone-naive timestamp."""
    return pd.Timestamp.now(tz="Asia/Karachi").tz_localize(None)


def load_latest_frame() -> pd.DataFrame:
    """Load raw data and build the feature frame used for prediction.

    Local runs use the CSV saved by ``python -m src.data_fetch``. Serverless
    deployments such as Vercel do not keep that CSV, so fall back to a live
    Open-Meteo fetch when the file is missing.
    """
    path = RAW_DATA_DIR / "lahore_hourly.csv"
    if path.exists():
        raw = pd.read_csv(path, parse_dates=["timestamp"])
    else:
        raw = fetch_lahore_dataset(past_days=14, forecast_days=1)
    return build_feature_frame(raw)


def load_models() -> dict | None:
    """Load trained models if the local pickle exists."""
    path = MODEL_DIR / "lahoresmog_models.pkl"
    if not path.exists():
        return None
    with path.open("rb") as handle:
        return pickle.load(handle)


def predict_pm25(frame: pd.DataFrame, horizon_hours: int, models: dict | None = None) -> float:
    """Predict PM2.5 for a horizon, falling back to persistence if needed."""
    latest = frame.iloc[[-1]]
    bundle = (models or {}).get(f"{horizon_hours}h")
    if not bundle:
        return float(latest["pm2_5"].iloc[0])
    prediction = bundle["model"].predict(latest[bundle["features"]])[0]
    return float(np.clip(prediction, 0, None))


def current_payload(frame: pd.DataFrame | None = None) -> dict:
    """Return the latest observed PM2.5 and AQI payload."""
    frame = frame if frame is not None else load_latest_frame()
    latest = frame.iloc[-1]
    pm25 = float(latest["pm2_5"])
    aqi = pm25_to_aqi(pm25)
    return {
        "timestamp": str(latest["timestamp"]),
        "pm25": round(pm25, 1),
        "aqi": aqi,
        "category": aqi_category(aqi),
        "source": "Open-Meteo modelled estimate",
    }


def forecast_payload(hours: int = 24, frame: pd.DataFrame | None = None, models: dict | None = None) -> dict:
    """Return forecast points for supported horizons up to the requested hours."""
    frame = frame if frame is not None else load_latest_frame()
    models = models if models is not None else load_models()
    latest_time = pd.to_datetime(frame.iloc[-1]["timestamp"])
    points = []
    for horizon in [1, 6, 12, 24]:
        if horizon > hours:
            continue
        pm25 = predict_pm25(frame, horizon, models)
        aqi = pm25_to_aqi(pm25)
        points.append(
            {
                "timestamp": str(latest_time + timedelta(hours=horizon)),
                "horizon_hours": horizon,
                "pm25": round(pm25, 1),
                "aqi": aqi,
                "category": aqi_category(aqi),
            }
        )
    return {"generated_at": datetime.now(timezone.utc).isoformat(), "forecast": points}


def stations_payload() -> dict:
    """Return Lahore zone metadata for maps and station lists."""
    return {"stations": LAHORE_ZONES}


def socket_payload() -> dict:
    """Return one live prediction payload for the WebSocket stream."""
    return {"current": current_payload(), "forecast": forecast_payload(24)["forecast"]}


def _location_key(latitude: float, longitude: float) -> str:
    """Stable coordinate key for caching location history."""
    return f"{round(float(latitude), 4):.4f},{round(float(longitude), 4):.4f}"


def _load_location_history_cache() -> dict:
    """Load persisted 15-day location histories if available."""
    path = RAW_DATA_DIR / "location_history_cache.json"
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _save_location_history_cache(cache: dict) -> None:
    """Persist location histories to disk; ignore read-only filesystem errors."""
    path = RAW_DATA_DIR / "location_history_cache.json"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(cache, indent=2), encoding="utf-8")
    except OSError:
        pass


def aggregate_daily_history(
    air_quality: pd.DataFrame,
    weather: pd.DataFrame,
    days: int = 15,
    reference_time: pd.Timestamp | None = None,
) -> list[dict]:
    """Aggregate hourly air-quality and weather data into the previous `days` daily records."""
    merged = merge_hourly(air_quality, weather)
    if merged.empty:
        return []

    merged = merged.copy()
    merged["timestamp"] = pd.to_datetime(merged["timestamp"])
    cutoff = reference_time if reference_time is not None else _lahore_now()
    observed = merged[merged["timestamp"] <= cutoff].dropna(subset=["pm2_5"])
    if observed.empty:
        observed = merged.dropna(subset=["pm2_5"])
    if observed.empty:
        return []

    observed["date"] = observed["timestamp"].dt.strftime("%Y-%m-%d")
    daily = (
        observed.groupby("date", as_index=False)
        .agg(
            pm25_mean=("pm2_5", "mean"),
            pm25_max=("pm2_5", "max"),
            temp_mean=("temperature_2m", "mean"),
            humidity_mean=("relative_humidity_2m", "mean"),
            wind_speed_mean=("wind_speed_10m", "mean"),
            precipitation_sum=("precipitation", "sum"),
        )
        .sort_values("date")
        .tail(days)
        .reset_index(drop=True)
    )

    records = []
    for row in daily.itertuples(index=False):
        pm25_val = float(row.pm25_mean)
        aqi_val = pm25_to_aqi(max(0.0, pm25_val))
        records.append(
            {
                "date": row.date,
                "pm25_mean": round(pm25_val, 1),
                "pm25_max": round(float(row.pm25_max), 1),
                "aqi": aqi_val,
                "category": aqi_category(aqi_val),
                "temp_mean": round(float(row.temp_mean), 1) if pd.notna(row.temp_mean) else None,
                "humidity_mean": round(float(row.humidity_mean), 1) if pd.notna(row.humidity_mean) else None,
                "wind_speed_mean": round(float(row.wind_speed_mean), 1) if pd.notna(row.wind_speed_mean) else None,
                "precipitation_sum": round(float(row.precipitation_sum), 1) if pd.notna(row.precipitation_sum) else 0.0,
            }
        )
    return records


def _merge_kept_history(existing: list[dict], fresh: list[dict], max_days: int = 15) -> list[dict]:
    """Merge previously stored daily records with newly fetched records, keeping the latest `max_days`."""
    by_date = {item["date"]: item for item in existing if "date" in item}
    for item in fresh:
        by_date[item["date"]] = item
    ordered = sorted(by_date.values(), key=lambda item: item["date"])
    return ordered[-max_days:]


def predict_next_3_days(
    history_days: list[dict],
    weather_df: pd.DataFrame | None = None,
) -> list[dict]:
    """Predict ONLY the next 3 days of PM2.5/AQI based on the previous 15 days of data."""
    if not history_days:
        return []

    pm25_series = np.array([float(day["pm25_mean"]) for day in history_days], dtype=float)
    n = len(pm25_series)
    last_date = pd.to_datetime(history_days[-1]["date"])

    # Recency-weighted baseline from the 15-day history (more weight on recent 3-7 days)
    weights = np.linspace(1.0, 2.5, n)
    weighted_mean = float(np.average(pm25_series, weights=weights))
    recent_3d_mean = float(np.mean(pm25_series[-min(3, n):]))

    # Damped linear trend over the 15-day window
    if n >= 3:
        x = np.arange(n, dtype=float)
        slope = float(np.polyfit(x, pm25_series, 1)[0])
        slope = float(np.clip(slope, -8.0, 8.0))
    else:
        slope = 0.0

    # Baseline weather averages from the 15-day history for dispersion adjustment
    hist_winds = [d["wind_speed_mean"] for d in history_days if d.get("wind_speed_mean") is not None]
    hist_humidity = [d["humidity_mean"] for d in history_days if d.get("humidity_mean") is not None]
    base_wind = float(np.mean(hist_winds)) if hist_winds else 6.0
    base_humidity = float(np.mean(hist_humidity)) if hist_humidity else 60.0

    # Prepare daily weather forecast for the next 3 days if provided
    daily_weather: dict[str, dict] = {}
    if weather_df is not None and not weather_df.empty:
        w = weather_df.copy()
        w["timestamp"] = pd.to_datetime(w["timestamp"])
        w["date"] = w["timestamp"].dt.strftime("%Y-%m-%d")
        grouped = w.groupby("date", as_index=False).agg(
            temp_mean=("temperature_2m", "mean"),
            humidity_mean=("relative_humidity_2m", "mean"),
            wind_speed_mean=("wind_speed_10m", "mean"),
            precipitation_sum=("precipitation", "sum"),
        )
        for row in grouped.itertuples(index=False):
            daily_weather[row.date] = {
                "temp_mean": round(float(row.temp_mean), 1) if pd.notna(row.temp_mean) else None,
                "humidity_mean": round(float(row.humidity_mean), 1) if pd.notna(row.humidity_mean) else None,
                "wind_speed_mean": round(float(row.wind_speed_mean), 1) if pd.notna(row.wind_speed_mean) else None,
                "precipitation_sum": round(float(row.precipitation_sum), 1) if pd.notna(row.precipitation_sum) else 0.0,
            }

    predictions = []
    anchor = 0.65 * recent_3d_mean + 0.35 * weighted_mean
    for day_ahead in (1, 2, 3):
        target_date = (last_date + timedelta(days=day_ahead)).strftime("%Y-%m-%d")
        damping = 0.7 ** (day_ahead - 1)
        base_pred = anchor + slope * day_ahead * damping

        w_info = daily_weather.get(target_date, {})
        wind = w_info.get("wind_speed_mean")
        humidity = w_info.get("humidity_mean")
        precip = w_info.get("precipitation_sum") or 0.0

        # Conservative dispersion adjustment from Weather API forecast
        factor = 1.0
        if wind is not None:
            factor += np.clip((base_wind - wind) * 0.02, -0.15, 0.15)
        if humidity is not None:
            factor += np.clip((humidity - base_humidity) * 0.002, -0.08, 0.08)
        if precip > 1.0:
            factor -= min(0.20, precip * 0.02)

        pm25_pred = float(np.clip(base_pred * factor, 0.0, 500.0))
        aqi_pred = pm25_to_aqi(pm25_pred)
        predictions.append(
            {
                "date": target_date,
                "day_ahead": day_ahead,
                "pm25": round(pm25_pred, 1),
                "aqi": aqi_pred,
                "category": aqi_category(aqi_pred),
                "temp_mean": w_info.get("temp_mean"),
                "humidity_mean": humidity,
                "wind_speed_mean": wind,
                "precipitation_sum": precip,
            }
        )
    return predictions


def location_forecast_payload(
    latitude: float = LAHORE_LATITUDE,
    longitude: float = LAHORE_LONGITUDE,
    label: str | None = None,
) -> dict:
    """Call Open-Meteo Weather & Air Quality APIs for a clicked location, keep 15-day history, and predict next 3 days."""
    air_quality, weather = fetch_location_weather_and_air(
        latitude=latitude,
        longitude=longitude,
        past_days=15,
        forecast_days=3,
    )

    merged = merge_hourly(air_quality, weather)
    merged["timestamp"] = pd.to_datetime(merged["timestamp"])
    now_ts = _lahore_now()
    observed_rows = merged[merged["timestamp"] <= now_ts].dropna(subset=["pm2_5"])
    latest = observed_rows.iloc[-1] if not observed_rows.empty else merged.dropna(subset=["pm2_5"]).iloc[-1]

    pm25_now = float(latest["pm2_5"])
    aqi_now = pm25_to_aqi(max(0.0, pm25_now))
    current_weather = {
        "timestamp": str(latest["timestamp"]),
        "pm25": round(pm25_now, 1),
        "aqi": aqi_now,
        "category": aqi_category(aqi_now),
        "temperature_2m": round(float(latest["temperature_2m"]), 1) if pd.notna(latest.get("temperature_2m")) else None,
        "relative_humidity_2m": round(float(latest["relative_humidity_2m"]), 1) if pd.notna(latest.get("relative_humidity_2m")) else None,
        "wind_speed_10m": round(float(latest["wind_speed_10m"]), 1) if pd.notna(latest.get("wind_speed_10m")) else None,
        "wind_direction_10m": round(float(latest["wind_direction_10m"]), 0) if pd.notna(latest.get("wind_direction_10m")) else None,
        "precipitation": round(float(latest["precipitation"]), 1) if pd.notna(latest.get("precipitation")) else 0.0,
        "surface_pressure": round(float(latest["surface_pressure"]), 1) if pd.notna(latest.get("surface_pressure")) else None,
        "source": "Open-Meteo Weather & Air Quality API",
    }

    fresh_15d = aggregate_daily_history(air_quality, weather, days=15, reference_time=now_ts)
    cache = _load_location_history_cache()
    key = _location_key(latitude, longitude)
    kept_15d = _merge_kept_history(cache.get(key, {}).get("history_15d", []), fresh_15d, max_days=15)

    location_label = label or f"{round(latitude, 4):.4f}, {round(longitude, 4):.4f}"
    cache[key] = {
        "location": {"latitude": round(latitude, 4), "longitude": round(longitude, 4), "label": location_label},
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "history_15d": kept_15d,
    }
    _save_location_history_cache(cache)

    forecast_3d = predict_next_3_days(kept_15d, weather)

    return {
        "location": {"latitude": round(latitude, 4), "longitude": round(longitude, 4), "label": location_label},
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "current": current_weather,
        "history_days": len(kept_15d),
        "history_15d": kept_15d,
        "forecast_days": len(forecast_3d),
        "forecast_3d": forecast_3d,
        "basis": f"Next {len(forecast_3d)} days predicted from previous {len(kept_15d)} days data and Open-Meteo weather forecast",
    }
