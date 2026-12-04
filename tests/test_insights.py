import unittest

import pandas as pd

from src.insights import (
    activity_verdicts,
    alerts_payload,
    aqi_payload,
    history_payload,
    model_info_payload,
    outdoor_score,
    planner_payload,
    pollutants_payload,
)


def _frame(rows=200, full=False):
    timestamps = pd.date_range("2026-11-20", periods=rows, freq="h")
    data = {"timestamp": timestamps, "pm2_5": [80.0 + (i % 20) for i in range(rows)]}
    if full:
        data.update(
            {
                "pm10": [150.0] * rows,
                "carbon_monoxide": [900.0] * rows,
                "nitrogen_dioxide": [40.0] * rows,
                "sulphur_dioxide": [12.0] * rows,
                "ozone": [30.0] * rows,
                "temperature_2m": [20.0] * rows,
                "relative_humidity_2m": [65.0] * rows,
                "wind_speed_10m": [5.0] * rows,
                "wind_direction_10m": [180.0] * rows,
                "precipitation": [0.0] * rows,
                "surface_pressure": [1015.0] * rows,
            }
        )
    return pd.DataFrame(data)


class HistoryPayloadTest(unittest.TestCase):
    def test_history_points_shape(self):
        payload = history_payload(_frame(), hours=48)
        self.assertEqual(payload["hours"], 48)
        self.assertEqual(len(payload["points"]), 48)
        point = payload["points"][0]
        self.assertEqual(set(point), {"timestamp", "pm25", "aqi", "category"})

    def test_history_hours_are_clamped(self):
        self.assertEqual(history_payload(_frame(), hours=1000)["hours"], 168)
        self.assertEqual(len(history_payload(_frame(), hours=1000)["points"]), 168)
        self.assertEqual(history_payload(_frame(), hours=1)["hours"], 6)
        self.assertEqual(len(history_payload(_frame(), hours=1)["points"]), 6)


class PollutantsPayloadTest(unittest.TestCase):
    def test_pollutants_are_null_safe_without_columns(self):
        payload = pollutants_payload(_frame())
        self.assertIsNone(payload["pollutants"]["pm10"])
        self.assertIsNone(payload["weather"]["temperature_2m"])
        self.assertEqual(payload["source"], "Open-Meteo modelled estimate")

    def test_pollutants_read_full_frame(self):
        payload = pollutants_payload(_frame(full=True))
        self.assertEqual(payload["pollutants"]["pm10"], 150.0)
        self.assertEqual(payload["pollutants"]["ozone"], 30.0)
        self.assertEqual(payload["weather"]["wind_speed_10m"], 5.0)
        self.assertIn("pm10", payload["units"])


class AlertsPayloadTest(unittest.TestCase):
    def test_alerts_use_threshold_and_severity_order(self):
        forecast = [
            {"timestamp": "t1", "horizon_hours": 1, "pm25": 30.0, "aqi": 80, "category": "Moderate"},
            {"timestamp": "t6", "horizon_hours": 6, "pm25": 90.0, "aqi": 160, "category": "Unhealthy"},
            {"timestamp": "t24", "horizon_hours": 24, "pm25": 140.0, "aqi": 210, "category": "Very Unhealthy"},
        ]
        payload = alerts_payload(forecast)
        self.assertEqual(payload["threshold"], 101)
        self.assertEqual([alert["aqi"] for alert in payload["alerts"]], [210, 160])


class ModelInfoPayloadTest(unittest.TestCase):
    def test_model_info_reports_persistence_without_models(self):
        payload = model_info_payload(models={})
        self.assertFalse(payload["model_loaded"])
        self.assertIn("persistence", payload["note"])
        self.assertEqual(payload["horizons"]["1h"]["best_model"], "linear_regression")
        self.assertEqual(payload["horizons"]["24h"]["best_model"], "random_forest")

    def test_model_info_reports_loaded_models(self):
        payload = model_info_payload(models={"1h": {"model": object(), "features": []}})
        self.assertTrue(payload["model_loaded"])
        self.assertEqual(payload["model_horizons"], ["1h"])


class AqiPayloadTest(unittest.TestCase):
    def test_aqi_payload_converts_pm25(self):
        payload = aqi_payload(160.0)
        self.assertGreater(payload["aqi"], 200)
        self.assertEqual(payload["category"], "Very Unhealthy")

    def test_aqi_payload_rejects_negative_pm25(self):
        with self.assertRaises(ValueError):
            aqi_payload(-1.0)


class PlannerPayloadTest(unittest.TestCase):
    def test_outdoor_score_formula(self):
        self.assertEqual(outdoor_score(0), 100)
        self.assertEqual(outdoor_score(250), 50)
        self.assertEqual(outdoor_score(500), 0)

    def test_activity_verdict_bands(self):
        self.assertEqual(activity_verdicts(40)[0]["verdict"], "Good to go")
        self.assertEqual(activity_verdicts(320)[0]["verdict"], "Stay indoors")
        self.assertEqual(len(activity_verdicts(120)), 4)

    def test_planner_picks_best_and_worst_windows(self):
        forecast = [
            {"timestamp": "t1", "horizon_hours": 1, "pm25": 100.0, "aqi": 180, "category": "Unhealthy"},
            {"timestamp": "t6", "horizon_hours": 6, "pm25": 25.0, "aqi": 60, "category": "Moderate"},
            {"timestamp": "t24", "horizon_hours": 24, "pm25": 40.0, "aqi": 90, "category": "Moderate"},
        ]
        payload = planner_payload(forecast)
        self.assertEqual(payload["best_window"]["horizon_hours"], 6)
        self.assertEqual(payload["worst_window"]["horizon_hours"], 1)
        self.assertEqual(payload["outdoor_score"], 88)
        self.assertIn("+6h", payload["recommendation"])

    def test_planner_handles_empty_forecast(self):
        payload = planner_payload([])
        self.assertIsNone(payload["best_window"])
        self.assertEqual(payload["outdoor_score"], 0)


if __name__ == "__main__":
    unittest.main()
