import unittest

from fastapi import HTTPException

from src.api import aqi_route, app, model_info_route


class InsightsApiTest(unittest.TestCase):
    def test_insight_routes_exist(self):
        paths = {route.path for route in app.routes}
        for path in ["/history", "/pollutants", "/alerts", "/model-info", "/aqi", "/planner"]:
            self.assertIn(path, paths)

    def test_aqi_route_converts_pm25(self):
        payload = aqi_route(35.4)
        self.assertEqual(payload["aqi"], 100)
        self.assertEqual(payload["category"], "Moderate")

    def test_aqi_route_rejects_negative_pm25_with_422(self):
        with self.assertRaises(HTTPException) as ctx:
            aqi_route(-5.0)
        self.assertEqual(ctx.exception.status_code, 422)

    def test_model_info_route_shape(self):
        payload = model_info_route()
        self.assertIn("model_loaded", payload)
        self.assertIn("24h", payload["horizons"])
        self.assertIn("note", payload)


if __name__ == "__main__":
    unittest.main()
