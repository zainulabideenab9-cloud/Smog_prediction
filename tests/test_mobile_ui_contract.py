from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_mobile_accessibility_and_guidance_contract():
    html = (ROOT / "static" / "index.html").read_text()
    js = (ROOT / "static" / "app.js").read_text()
    css = (ROOT / "static" / "styles.css").read_text()

    for required_id in (
        "lahore-map", "history-15d-body", "forecast-3d-cards",
        "persona-select", "persona-advice", "mask-advice",
        "mobile-aqi-value", "share-summary",
    ):
        assert f'id="{required_id}"' in html

    for existing_contract in (
        "function fetchLocationForecast", "function drawHistory3dChart",
        "function adviceForAqi", "function updateGuidance",
    ):
        assert existing_contract in js

    assert "prefers-reduced-motion: reduce" in css
    assert ":focus-visible" in css
    assert ".mobile-bottom-nav" in css
    assert "@media (max-width: 760px)" in css


def test_existing_fastapi_pin_is_preserved():
    for relative in ("requirements.txt", "api/requirements.txt"):
        requirements = (ROOT / relative).read_text()
        assert "fastapi==0.115.6" in requirements

def test_3d_assets_are_wired_into_stage():
    html = (ROOT / "static/index.html").read_text(encoding="utf-8")
    css = (ROOT / "static/styles.css").read_text(encoding="utf-8")
    js = (ROOT / "static/app.js").read_text(encoding="utf-8")
    assert "/static/assets/lahore-3d-scene.svg" in html
    assert "/static/assets/aqi-orb.svg" in html
    assert (ROOT / "static/assets/lahore-3d-scene.svg").exists()
    assert (ROOT / "static/assets/aqi-orb.svg").exists()
    assert "weather-stage-3d" in css
    assert "syncAqiOrb" in js



def test_v6_premium_depth_layers_and_mobile_safeguards():
    html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "static" / "styles.css").read_text(encoding="utf-8")

    assert 'class="stage-glass-layers" aria-hidden="true"' in html
    assert 'class="stage-horizon-plane"' in html
    assert "stage-glass-ribbon" in css
    assert "stage-glass-ring" in css
    assert "stage-glass-shard" in css
    assert "@keyframes smog-drift" in css
    assert "@media (max-width: 380px)" in css
    assert "@media (prefers-reduced-motion: reduce)" in css
    assert "overflow-wrap: anywhere" in css
