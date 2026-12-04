"""FastAPI backend and web app for LahoreSmog.

Run locally with:
    uvicorn src.api:app --reload

Then open http://127.0.0.1:8000 for the web app.
"""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import FastAPI, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from config import LAHORE_LATITUDE, LAHORE_LONGITUDE, PROJECT_ROOT, SOCKET_PUSH_INTERVAL_SECONDS
from src.insights import (
    alerts_payload,
    aqi_payload,
    history_payload,
    model_info_payload,
    planner_payload,
    pollutants_payload,
)
from src.prediction_service import (
    current_payload,
    forecast_payload,
    location_forecast_payload,
    socket_payload,
    stations_payload,
)

STATIC_DIR = PROJECT_ROOT / "static"

app = FastAPI(title="LahoreSmog API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def web_app():
    """Serve the LahoreSmog web app shell."""
    index = STATIC_DIR / "index.html"
    if index.exists():
        return FileResponse(index)
    return HTMLResponse("<h1>LahoreSmog API</h1><p>Static web app files are not bundled in this deployment.</p>")


@app.get("/health")
def health() -> dict:
    """Return backend health for local checks and deployment probes."""
    return {"status": "ok", "service": "LahoreSmog API"}


@app.get("/current")
def current() -> dict:
    """Return latest PM2.5 and AQI."""
    return current_payload()


@app.get("/forecast")
def forecast(hours: int = 24) -> dict:
    """Return PM2.5/AQI forecasts for supported horizons."""
    return forecast_payload(hours=hours)


@app.get("/stations")
def stations() -> dict:
    """Return Lahore zones used by the dashboard map."""
    return stations_payload()


@app.get("/history")
def history_route(hours: int = 48) -> dict:
    """Return recent observed PM2.5/AQI points (hours clamped to 6-168)."""
    return history_payload(hours=hours)


@app.get("/pollutants")
def pollutants_route() -> dict:
    """Return latest pollutant and weather values from the data frame."""
    return pollutants_payload()


@app.get("/alerts")
def alerts_route() -> dict:
    """Return read-only threshold alerts for the current forecast."""
    return alerts_payload()


@app.get("/model-info")
def model_info_route() -> dict:
    """Return model transparency info from the saved metrics report."""
    return model_info_payload()


@app.get("/aqi")
def aqi_route(pm25: float) -> dict:
    """Convert a what-if PM2.5 value to AQI and category."""
    try:
        return aqi_payload(pm25)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/planner")
def planner_route() -> dict:
    """Return an outdoor-activity planner derived from the forecast."""
    return planner_payload()


@app.get("/location-forecast")
def location_forecast(
    lat: float = LAHORE_LATITUDE,
    lon: float = LAHORE_LONGITUDE,
    label: str | None = None,
) -> dict:
    """Call Open-Meteo weather & air-quality APIs for a clicked location, keep 15-day data, and predict next 3 days."""
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(status_code=400, detail="Invalid latitude or longitude")
    try:
        return location_forecast_payload(latitude=lat, longitude=lon, label=label)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Weather API request failed: {exc}") from exc


@app.websocket("/ws/predictions")
async def predictions_socket(websocket: WebSocket) -> None:
    """Push a fresh prediction payload every configured interval."""
    await websocket.accept()
    while True:
        await websocket.send_json(socket_payload())
        await asyncio.sleep(SOCKET_PUSH_INTERVAL_SECONDS)
