/* =========================================================
   LahoreSmog — app.js
   - Live AQI / 24h forecast (WebSocket)
   - Leaflet whole-Lahore map, click any location
   - Open-Meteo Weather + Air Quality API called on click
   - Previous 15 days daily history kept and displayed
   - Next 3 days predicted from previous 15 days data
   ========================================================= */

// ── Helpers ─────────────────────────────────────────────
const statusEl = document.querySelector('#status');

function setText(selector, text) {
  const el = document.querySelector(selector);
  if (el) el.textContent = text;
}
function setHtml(selector, html) {
  const el = document.querySelector(selector);
  if (el) el.innerHTML = html;
}

function aqiColor(aqi) {
  if (aqi <= 50)  return '#15803d';
  if (aqi <= 100) return '#ca8a04';
  if (aqi <= 150) return '#ea580c';
  if (aqi <= 200) return '#dc2626';
  if (aqi <= 300) return '#7e22ce';
  return '#7f1d1d';
}

function aqiColorAlpha(aqi, alpha) {
  if (aqi <= 50)  return `rgba(21,128,61,${alpha})`;
  if (aqi <= 100) return `rgba(202,138,4,${alpha})`;
  if (aqi <= 150) return `rgba(234,88,12,${alpha})`;
  if (aqi <= 200) return `rgba(220,38,38,${alpha})`;
  if (aqi <= 300) return `rgba(126,34,206,${alpha})`;
  return `rgba(127,29,29,${alpha})`;
}

function adviceForAqi(aqi) {
  if (aqi <= 50)  return 'Air is good. Outdoor activity is fine for most people.';
  if (aqi <= 100) return 'Air is moderate. Sensitive people should watch symptoms during long outdoor activity.';
  if (aqi <= 150) return 'Sensitive groups should reduce prolonged outdoor exertion and consider a mask outdoors.';
  if (aqi <= 200) return 'Everyone should reduce prolonged outdoor exertion. Sensitive groups should avoid it.';
  if (aqi <= 300) return 'Avoid outdoor exertion where possible. Use a well-fitting mask if you must go out.';
  return 'Hazardous air. Stay indoors where possible and keep windows closed.';
}

function fmtDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-PK', { weekday: 'short', month: 'short', day: 'numeric' });
}

function orDash(val, suffix = '') {
  return (val !== null && val !== undefined) ? `${val}${suffix}` : '—';
}

const SCENARIOS = {
  smog: { aqi: 410, pm25: 280, state: 'smog', condition: 'Heavy smog', summary: 'A simulated high-pollution scene with dense haze and reduced visibility.' },
  haze: { aqi: 165, pm25: 75, state: 'haze', condition: 'Moderate haze', summary: 'A simulated hazy afternoon with softened light across the city.' },
  clear: { aqi: 45, pm25: 12, state: 'clear', condition: 'Clear sunlight', summary: 'A simulated clear-sky scene with warm sunlight over Lahore.' },
};

let liveCurrent = null;
let forecastPoints = [];
let activeLocationSnapshot = null;
let selectedLocationLabel = 'Lahore Centre';
let selectedWeatherView = 'now';
let selectedScenario = null;

function categoryForAqi(aqi) {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Unhealthy for sensitive groups';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very unhealthy';
  return 'Hazardous';
}

function windDirection(degrees) {
  if (degrees === null || degrees === undefined || !Number.isFinite(Number(degrees))) return 'Direction unavailable';
  return `${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(Number(degrees) / 45) % 8]} direction`;
}

function sceneCurrent() {
  return activeLocationSnapshot?.current || liveCurrent;
}

function createForecastCard(label, value, detail, tone = '') {
  const card = document.createElement('article');
  card.className = `weather-view-card${tone ? ` ${tone}` : ''}`;
  const heading = document.createElement('span');
  heading.className = 'weather-view-label';
  heading.textContent = label;
  const main = document.createElement('strong');
  main.className = 'weather-view-value';
  main.textContent = value;
  const caption = document.createElement('span');
  caption.className = 'weather-view-detail';
  caption.textContent = detail;
  card.append(heading, main, caption);
  return card;
}

function renderWeatherScene() {
  const current = sceneCurrent();
  const scenario = selectedScenario ? SCENARIOS[selectedScenario] : null;
  const aqi = scenario?.aqi ?? current?.aqi;
  const hasAqi = aqi !== null && aqi !== undefined;
  const category = !hasAqi ? 'Loading' : (scenario ? categoryForAqi(aqi) : (current.category || categoryForAqi(aqi)));
  const state = scenario?.state || (!hasAqi ? 'haze' : aqi > 200 ? 'smog' : aqi > 100 ? 'haze' : 'clear');
  const stage = document.querySelector('#weather-stage');
  if (!stage) return;

  stage.dataset.state = state;
  setText('#scene-live-label', scenario ? 'SCENARIO PREVIEW' : 'LIVE CONDITIONS');
  setText('#scene-place', (selectedLocationLabel || 'Lahore Centre').toUpperCase());
  setText('#scene-condition', scenario?.condition || (
    !hasAqi ? 'Lahore is coming into view' :
      aqi > 200 ? 'A heavy layer over the city' :
        aqi > 100 ? 'A little haze in the air' : 'A clearer day in Lahore'
  ));
  setText('#scene-summary', scenario?.summary || (
    !hasAqi ? 'Live air quality and weather are loading.' :
      aqi > 200 ? 'Polluted air is hanging over the city. Limit time outdoors where possible.' :
        aqi > 100 ? 'Air quality is reduced. Sensitive groups should take extra care outdoors.' :
          'Air quality is relatively clear. Enjoy the sunshine and check back for updates.'
  ));
  setText('#scene-aqi', !hasAqi ? '—' : String(aqi));
  setText('#scene-category', category);
  setText('#scene-temperature', current?.temperature_2m == null ? '—' : `${current.temperature_2m}°`);
  setText('#scene-weather-detail', current?.wind_speed_10m == null
    ? 'Lahore · Pakistan'
    : `Wind ${current.wind_speed_10m} km/h · Lahore`);
  setText('#scene-state-caption', `ATMOSPHERE · ${scenario ? 'PREVIEW' : 'LIVE'}`);
  setText('#metrics-location', selectedLocationLabel || 'Lahore Centre');

  const pm25 = scenario?.pm25 ?? current?.pm25;
  setText('#scene-pm25', pm25 == null ? '—' : String(pm25));
  setText('#scene-wind', current?.wind_speed_10m == null ? '—' : `${current.wind_speed_10m}`);
  setText('#scene-wind-direction', current?.wind_speed_10m == null
    ? 'Speed · km/h'
    : `${windDirection(current.wind_direction_10m)} · km/h`);
  setText('#scene-humidity', current?.relative_humidity_2m == null ? '—' : `${current.relative_humidity_2m}%`);
  setText('#scene-health', !hasAqi ? 'Waiting for AQI' : adviceForAqi(aqi));
  const health = document.querySelector('#scene-health');
  if (health) health.dataset.severity = state;
  const previewNote = document.querySelector('#metrics-preview-note');
  if (previewNote) previewNote.hidden = !scenario;
}

function renderWeatherView() {
  const container = document.querySelector('#weather-view-cards');
  if (!container) return;
  const current = sceneCurrent();
  let cards = [];

  document.querySelectorAll('.view-button').forEach((button) => {
    const active = button.dataset.view === selectedWeatherView;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });

  if (selectedWeatherView === '24h') {
    setText('#weather-view-title', 'Next 24 hours');
    setText('#weather-view-note', 'Hourly air-quality estimates for the selected location.');
    setText('#weather-view-badge', 'Hourly forecast');
    cards = forecastPoints.map((point) => createForecastCard(
      `+${point.horizon_hours} hours`,
      `AQI ${point.aqi}`,
      `PM2.5 ${point.pm25} µg/m³ · ${point.category}`,
      point.aqi > 200 ? 'forecast-card-smog' : point.aqi <= 50 ? 'forecast-card-clear' : ''
    ));
    if (!cards.length) cards = [createForecastCard('24-hour forecast', 'Unavailable', 'No hourly forecast data is available yet.')];
  } else if (selectedWeatherView === '7day') {
    const days = activeLocationSnapshot?.forecast_3d || [];
    setText('#weather-view-title', '7-day outlook');
    setText('#weather-view-note', 'The current model provides three daily predictions; days 4–7 are not available.');
    setText('#weather-view-badge', days.length ? `${days.length} days modelled` : 'Waiting for forecast');
    cards = days.map((day, index) => createForecastCard(
      index === 0 ? 'Tomorrow' : fmtDate(day.date),
      `AQI ${day.aqi}`,
      `PM2.5 ${day.pm25} µg/m³ · ${day.category}`,
      day.aqi > 200 ? 'forecast-card-smog' : day.aqi <= 50 ? 'forecast-card-clear' : ''
    ));
    cards.push(createForecastCard('Days 4–7', 'No data', 'The current prediction service returns a 3-day outlook.', 'forecast-card-unavailable'));
  } else {
    const scenario = selectedScenario ? SCENARIOS[selectedScenario] : null;
    const aqi = scenario?.aqi ?? current?.aqi;
    const pm25 = scenario?.pm25 ?? current?.pm25;
    const hasAqi = aqi !== null && aqi !== undefined;
    const category = !hasAqi ? 'Waiting for live data' : (scenario ? categoryForAqi(aqi) : (current.category || categoryForAqi(aqi)));
    setText('#weather-view-title', `Right now in ${selectedLocationLabel || 'Lahore'}`);
    setText('#weather-view-note', scenario
      ? 'Scenario values are illustrative; the live feed and map data are unchanged.'
      : 'Current conditions for the selected place.');
    setText('#weather-view-badge', scenario ? 'Simulated preview' : 'Live view');
    cards = [
      createForecastCard('Air quality', !hasAqi ? '—' : `AQI ${aqi}`, category, scenario?.state || ''),
      createForecastCard('PM2.5', pm25 == null ? '—' : `${pm25} µg/m³`, scenario ? 'Illustrative scenario value' : 'Current estimate'),
      createForecastCard('Temperature', current?.temperature_2m == null ? '—' : `${current.temperature_2m}°C`, 'Current weather estimate'),
      createForecastCard('Humidity', current?.relative_humidity_2m == null ? '—' : `${current.relative_humidity_2m}%`, 'Relative humidity'),
    ];
  }
  container.replaceChildren(...cards);
}

// ── Current AQI card ────────────────────────────────────
function renderCurrent(current) {
  liveCurrent = current;
  updateGuidance();
  const color = aqiColor(current.aqi);
  setText('#aqi', current.aqi);
  setText('#category', current.category);
  setText('#pm25', `PM2.5: ${current.pm25} ug/m3`);
  setText('#health-advice', adviceForAqi(current.aqi));
  setText('#updated', `Updated: ${current.timestamp}`);
  setText('#source', current.source ? `Source: ${current.source}` : '');
  document.querySelector('#aqi').style.color = color;
  const catEl = document.querySelector('#category');
  catEl.style.background = color;
  catEl.style.color = '#ffffff';
  const gauge = document.querySelector('#aqi-gauge');
  gauge.style.width = `${Math.min(100, (current.aqi / 500) * 100)}%`;
  gauge.style.background = color;
  renderWeatherScene();
  renderWeatherView();
  drawForecastChart(forecastPoints);
}

// ── 24h Forecast card ───────────────────────────────────
function renderForecast(points) {
  forecastPoints = points || [];
  const list = document.querySelector('#forecast');
  list.innerHTML = points.map((point) => `
    <li>
      <span class="horizon">+${point.horizon_hours}h</span>
      <strong style="color:${aqiColor(point.aqi)}">AQI ${point.aqi}</strong>
      <span>PM2.5 ${point.pm25}</span>
      <span>${point.category}</span>
    </li>
  `).join('');
  if (points.length) {
    const worst = points.reduce((max, p) => (p.aqi > max.aqi ? p : max), points[0]);
    setText('#forecast-summary', `Worst: +${worst.horizon_hours}h · AQI ${worst.aqi}`);
  }
  drawForecastChart(points);
  renderWeatherView();
}

function drawForecastChart(points) {
  const canvas = document.querySelector('#forecast-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const padding = 34;
  const liveAqi = liveCurrent?.aqi;
  const hasLiveAqi = liveAqi !== null && liveAqi !== undefined && Number.isFinite(Number(liveAqi));
  const chartPoints = [
    ...(hasLiveAqi ? [{ horizon_hours: 0, aqi: Number(liveAqi), live: true }] : []),
    ...points.filter((point) => Number.isFinite(Number(point.aqi))),
  ];
  ctx.clearRect(0, 0, width, height);
  if (!chartPoints.length) {
    ctx.fillStyle = '#68736b';
    ctx.font = '14px sans-serif';
    ctx.fillText('Waiting for live air-quality data…', padding, height / 2);
    return;
  }

  const maxAqi = Math.max(300, ...chartPoints.map((point) => Number(point.aqi)));
  const lineColor = aqiColor(Math.max(...chartPoints.map((point) => Number(point.aqi))));
  ctx.strokeStyle = '#dde3da'; ctx.lineWidth = 1;
  [100, 200, 300].forEach((aqi) => {
    const y = height - padding - (aqi / maxAqi) * (height - padding * 2);
    ctx.beginPath(); ctx.moveTo(padding, y); ctx.lineTo(width - padding, y); ctx.stroke();
    ctx.fillStyle = '#68736b'; ctx.fillText(String(aqi), 4, y + 4);
  });
  ctx.strokeStyle = lineColor; ctx.lineWidth = 3;
  ctx.beginPath();
  chartPoints.forEach((point, i) => {
    const x = padding + (i / Math.max(1, chartPoints.length - 1)) * (width - padding * 2);
    const y = height - padding - (Number(point.aqi) / maxAqi) * (height - padding * 2);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  chartPoints.forEach((point, i) => {
    const x = padding + (i / Math.max(1, chartPoints.length - 1)) * (width - padding * 2);
    const y = height - padding - (Number(point.aqi) / maxAqi) * (height - padding * 2);
    ctx.fillStyle = point.live ? '#fff' : aqiColor(Number(point.aqi));
    ctx.beginPath(); ctx.arc(x, y, point.live ? 6 : 4, 0, Math.PI * 2); ctx.fill();
    if (point.live) {
      ctx.strokeStyle = aqiColor(Number(point.aqi));
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#68736b';
    ctx.textAlign = 'center';
    ctx.fillText(point.live ? 'Now' : `+${point.horizon_hours}h`, x, height - 8);
  });
  ctx.textAlign = 'start';
}

function setForecastLiveState(state, label) {
  const indicator = document.querySelector('#forecast-live-state');
  if (!indicator) return;
  indicator.dataset.state = state;
  indicator.textContent = label;
}

// ── Stations list ───────────────────────────────────────
function renderStations(stations) {
  const list = document.querySelector('#stations');
  list.innerHTML = stations.map((s) => `
    <li class="station-clickable" data-lat="${s.latitude}" data-lon="${s.longitude}" data-label="${s.name}">
      <span><span class="dot"></span>${s.name}</span>
      <span>${s.latitude}, ${s.longitude}</span>
    </li>
  `).join('');
  list.querySelectorAll('.station-clickable').forEach((item) => {
    item.addEventListener('click', () => {
      const lat = parseFloat(item.dataset.lat);
      const lon = parseFloat(item.dataset.lon);
      const label = item.dataset.label;
      panMapAndFetch(lat, lon, label);
    });
  });

  const quickList = document.querySelector('#scene-stations');
  if (quickList) {
    quickList.replaceChildren(...stations.map((station) => {
      const button = document.createElement('button');
      button.className = 'scene-station-button';
      button.type = 'button';
      button.textContent = station.name;
      button.addEventListener('click', () => {
        const lat = Number(station.latitude);
        const lon = Number(station.longitude);
        if (lahoreMap) panMapAndFetch(lat, lon, station.name);
        else fetchLocationForecast(lat, lon, station.name);
      });
      return button;
    }));
  }
}

// ── Leaflet Whole-Lahore Map ────────────────────────────
const LAHORE_CENTER = [31.5204, 74.3587];
const LAHORE_BOUNDS = [[31.35, 74.15], [31.70, 74.60]];

let lahoreMap = null;
let clickedMarker = null;
let zoneMarkers = [];
let activeKey = null;

function initLahoreMap() {
  if (typeof L === 'undefined') return;

  lahoreMap = L.map('lahore-map', {
    center: LAHORE_CENTER,
    zoom: 11,
    maxBounds: LAHORE_BOUNDS,
    maxBoundsViscosity: 0.8,
    minZoom: 10,
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© <a href="https://openstreetmap.org">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(lahoreMap);

  // Lahore district boundary (approximate polygon)
  const lahoreBoundary = [
    [31.70, 74.15], [31.70, 74.60], [31.35, 74.60], [31.35, 74.15],
  ];
  L.polygon(lahoreBoundary, {
    color: '#166534', weight: 2, fillOpacity: 0.04, dashArray: '6,4',
  }).addTo(lahoreMap);

  // Centre reference marker
  L.circleMarker(LAHORE_CENTER, {
    radius: 7, color: '#166534', fillColor: '#166534', fillOpacity: 0.9, weight: 2,
  }).bindTooltip('Lahore Centre', { permanent: false }).addTo(lahoreMap);

  // Map click → fetch weather + history + 3d forecast
  lahoreMap.on('click', (e) => {
    const { lat, lng } = e.latlng;
    const label = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    setClickedMarker(lat, lng, label);
    fetchLocationForecast(lat, lng, label);
  });
}

function setClickedMarker(lat, lng, label) {
  if (clickedMarker) lahoreMap.removeLayer(clickedMarker);
  clickedMarker = L.circleMarker([lat, lng], {
    radius: 10, color: '#ea580c', fillColor: '#ea580c',
    fillOpacity: 0.85, weight: 3,
  }).bindTooltip(label, { permanent: false }).addTo(lahoreMap);
  lahoreMap.panTo([lat, lng], { animate: true });
}

function addZoneMarkers(stations) {
  if (!lahoreMap) return;
  zoneMarkers.forEach((m) => lahoreMap.removeLayer(m));
  zoneMarkers = [];
  stations.forEach((s) => {
    const m = L.circleMarker([s.latitude, s.longitude], {
      radius: 7, color: '#166534', fillColor: '#3b7a4d',
      fillOpacity: 0.75, weight: 2,
    }).bindTooltip(s.name, { permanent: false }).addTo(lahoreMap);
    m.on('click', () => {
      setClickedMarker(s.latitude, s.longitude, s.name);
      fetchLocationForecast(s.latitude, s.longitude, s.name);
    });
    zoneMarkers.push(m);
  });
}

function panMapAndFetch(lat, lng, label) {
  if (!lahoreMap) return;
  setClickedMarker(lat, lng, label);
  fetchLocationForecast(lat, lng, label);
}

// ── Weather strip ───────────────────────────────────────
function renderWeatherStrip(current, locationLabel) {
  setText('#clicked-location-label', locationLabel || '—');
  setText('#weather-temp', orDash(current.temperature_2m, ' °C'));
  setText('#weather-humidity', orDash(current.relative_humidity_2m, ' %'));
  setText('#weather-wind', orDash(current.wind_speed_10m, ' km/h'));
  setText('#weather-precip', orDash(current.precipitation, ' mm'));
  setText('#weather-pressure', orDash(current.surface_pressure, ' hPa'));

  const chip = document.querySelector('#location-aqi-chip');
  if (chip) {
    chip.textContent = `AQI ${current.aqi} — ${locationLabel || ''}`;
    chip.style.background = aqiColor(current.aqi);
    chip.style.color = '#ffffff';
  }
}

// ── 3-Day Prediction Cards ──────────────────────────────
function renderForecast3d(forecast3d) {
  const container = document.querySelector('#forecast-3d-cards');
  if (!container) return;
  if (!forecast3d || !forecast3d.length) {
    container.innerHTML = '<p class="muted">No 3-day prediction available.</p>';
    return;
  }
  container.innerHTML = forecast3d.map((day, i) => {
    const color = aqiColor(day.aqi);
    const dayLabel = i === 0 ? 'Tomorrow' : i === 1 ? 'Day after tomorrow' : `Day +${day.day_ahead}`;
    return `
      <div class="forecast-day-card" style="border-top: 4px solid ${color}">
        <div class="forecast-day-head">
          <div>
            <div class="weather-label">${dayLabel}</div>
            <div style="font-weight:800;font-size:1rem">${fmtDate(day.date)}</div>
          </div>
          <span class="chip" style="background:${color};color:#fff">${day.category}</span>
        </div>
        <div class="forecast-day-aqi" style="color:${color}">AQI ${day.aqi}</div>
        <div style="font-weight:800">PM2.5: ${day.pm25} µg/m³</div>
        <div class="forecast-day-meta">
          ${day.temp_mean !== null ? `<span>🌡 ${day.temp_mean}°C</span>` : ''}
          ${day.humidity_mean !== null ? `<span>💧 ${day.humidity_mean}%</span>` : ''}
          ${day.wind_speed_mean !== null ? `<span>💨 ${day.wind_speed_mean} km/h</span>` : ''}
          ${day.precipitation_sum !== null ? `<span>🌧 ${day.precipitation_sum} mm</span>` : ''}
        </div>
        <p class="advice" style="font-size:.84rem;padding:9px">${adviceForAqi(day.aqi)}</p>
      </div>
    `;
  }).join('');
}

// ── 15-Day History Table ────────────────────────────────
function renderHistory15d(history) {
  const tbody = document.querySelector('#history-15d-body');
  const countEl = document.querySelector('#history-count');
  if (countEl) countEl.textContent = history ? history.length : 0;
  if (!tbody) return;
  if (!history || !history.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted">No history data yet.</td></tr>';
    return;
  }
  tbody.innerHTML = history.map((day) => {
    const color = aqiColor(day.aqi);
    return `
      <tr>
        <td><strong>${day.date}</strong></td>
        <td>${day.pm25_mean}</td>
        <td>${day.pm25_max}</td>
        <td style="color:${color};font-weight:800">${day.aqi}</td>
        <td><span class="chip" style="background:${color};color:#fff;font-size:.75rem;padding:3px 8px">${day.category}</span></td>
        <td>${orDash(day.temp_mean, '°C')}</td>
        <td>${orDash(day.humidity_mean, '%')}</td>
        <td>${orDash(day.wind_speed_mean, ' km/h')}</td>
      </tr>
    `;
  }).join('');
}

// ── Combined History + 3-Day Chart ─────────────────────
function drawHistory3dChart(history, forecast3d) {
  const canvas = document.querySelector('#history-3d-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const padLeft = 46, padRight = 20, padTop = 24, padBottom = 36;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const histPoints = (history || []).map((d) => ({ date: d.date, pm25: d.pm25_mean, aqi: d.aqi, isHistory: true }));
  const forePoints = (forecast3d || []).map((d) => ({ date: d.date, pm25: d.pm25, aqi: d.aqi, isHistory: false }));
  const all = [...histPoints, ...forePoints];
  if (!all.length) return;

  const maxPm25 = Math.max(80, ...all.map((d) => d.pm25));
  const n = all.length;

  ctx.clearRect(0, 0, width, height);

  // Grid lines
  ctx.strokeStyle = '#dde3da'; ctx.lineWidth = 1;
  ctx.fillStyle = '#68736b'; ctx.font = '11px sans-serif';
  const gridVals = [0, 25, 50, 75, 100, 150, 200].filter((v) => v <= maxPm25 + 20);
  gridVals.forEach((v) => {
    const y = padTop + plotH - (v / maxPm25) * plotH;
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(padLeft + plotW, y); ctx.stroke();
    ctx.fillText(String(v), 2, y + 4);
  });

  // Separator between history and forecast
  if (histPoints.length > 0 && forePoints.length > 0) {
    const sepX = padLeft + ((histPoints.length - 0.5) / Math.max(1, n - 1)) * plotW;
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(sepX, padTop); ctx.lineTo(sepX, padTop + plotH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#94a3b8'; ctx.font = 'bold 10px sans-serif';
    ctx.fillText('Forecast →', sepX + 4, padTop + 12);
  }

  // Forecast area fill
  if (forePoints.length > 0) {
    const startI = histPoints.length;
    ctx.beginPath();
    forePoints.forEach((p, i) => {
      const xi = startI + i;
      const x = padLeft + (xi / Math.max(1, n - 1)) * plotW;
      const y = padTop + plotH - (p.pm25 / maxPm25) * plotH;
      if (i === 0) ctx.moveTo(x, padTop + plotH); else;
      ctx.lineTo(x, y);
    });
    // Close back along bottom
    for (let i = forePoints.length - 1; i >= 0; i--) {
      const xi = startI + i;
      const x = padLeft + (xi / Math.max(1, n - 1)) * plotW;
      ctx.lineTo(x, padTop + plotH);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(234,88,12,0.10)';
    ctx.fill();
  }

  // History line
  if (histPoints.length > 0) {
    ctx.strokeStyle = '#166534'; ctx.lineWidth = 2.5; ctx.setLineDash([]);
    ctx.beginPath();
    histPoints.forEach((p, i) => {
      const x = padLeft + (i / Math.max(1, n - 1)) * plotW;
      const y = padTop + plotH - (p.pm25 / maxPm25) * plotH;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // Forecast line
  if (forePoints.length > 0) {
    ctx.strokeStyle = '#ea580c'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 3]);
    ctx.beginPath();
    forePoints.forEach((p, i) => {
      const xi = histPoints.length + i;
      const x = padLeft + (xi / Math.max(1, n - 1)) * plotW;
      const y = padTop + plotH - (p.pm25 / maxPm25) * plotH;
      if (i === 0) {
        // Connect from last history point
        if (histPoints.length > 0) {
          const lastHist = histPoints[histPoints.length - 1];
          const lx = padLeft + ((histPoints.length - 1) / Math.max(1, n - 1)) * plotW;
          const ly = padTop + plotH - (lastHist.pm25 / maxPm25) * plotH;
          ctx.moveTo(lx, ly);
        } else {
          ctx.moveTo(x, y);
        }
      }
      ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Dots + date labels
  ctx.font = '10px sans-serif';
  all.forEach((p, i) => {
    const x = padLeft + (i / Math.max(1, n - 1)) * plotW;
    const y = padTop + plotH - (p.pm25 / maxPm25) * plotH;
    ctx.fillStyle = p.isHistory ? '#166534' : '#ea580c';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    // Label every 3rd + all forecast
    if (!p.isHistory || i % 3 === 0) {
      ctx.fillStyle = '#68736b';
      const label = p.date.slice(5); // MM-DD
      ctx.fillText(label, x - 12, padTop + plotH + 14);
    }
  });

  // Legend
  ctx.font = '11px sans-serif';
  ctx.fillStyle = '#166534';
  ctx.fillRect(padLeft, padTop - 16, 12, 10);
  ctx.fillStyle = '#17201a'; ctx.fillText('15-day history', padLeft + 16, padTop - 7);
  ctx.fillStyle = '#ea580c';
  ctx.fillRect(padLeft + 120, padTop - 16, 12, 10);
  ctx.fillStyle = '#17201a'; ctx.fillText('3-day prediction', padLeft + 136, padTop - 7);
}

// ── Saved location pills ────────────────────────────────
const SAVED_HISTORY_KEY = 'lahoresmog.location-history.v1';
const MAX_SAVED_LOCATIONS = 20;

function restoreSavedHistory() {
  try {
    const stored = JSON.parse(localStorage.getItem(SAVED_HISTORY_KEY) || '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      throw new Error('Saved location history has an invalid format.');
    }
    return Object.fromEntries(
      Object.entries(stored)
        .filter(([, location]) => (
          location &&
          typeof location.label === 'string' &&
          Array.isArray(location.history_15d) &&
          Array.isArray(location.forecast_3d)
        ))
        .slice(-MAX_SAVED_LOCATIONS)
    );
  } catch (err) {
    console.error('Could not restore saved location history:', err);
    return {};
  }
}

let savedHistory = restoreSavedHistory();   // keyed by "lat,lon" → location snapshot

function renderSavedLocations(currentKey) {
  const wrap = document.querySelector('#saved-locations');
  if (!wrap) return;
  const keys = Object.keys(savedHistory);
  if (!keys.length) { wrap.innerHTML = '<span class="muted" style="font-size:.84rem">None yet — click the map.</span>'; return; }
  wrap.replaceChildren(...keys.map((k) => {
    const isActive = k === currentKey;
    const loc = savedHistory[k];
    const button = document.createElement('button');
    button.className = `saved-pill${isActive ? ' active' : ''}`;
    button.dataset.key = k;
    button.type = 'button';
    button.textContent = loc.label || k;
    return button;
  }));
  wrap.querySelectorAll('.saved-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.key;
      const loc = savedHistory[k];
      if (!loc) return;
      const [lat, lon] = k.split(',').map(Number);
      panMapAndFetch(lat, lon, loc.label || k);
    });
  });
}

function renderLocationSnapshot(data) {
  activeLocationSnapshot = data;
  selectedLocationLabel = data.location.label || 'Lahore Centre';
  renderWeatherStrip(data.current, data.location.label);
  setText('#history-basis', data.basis || 'Next 3 days predicted from previous 15 days data.');
  renderForecast3d(data.forecast_3d);
  renderHistory15d(data.history_15d);
  drawHistory3dChart(data.history_15d, data.forecast_3d);
  renderWeatherScene();
  renderWeatherView();
}

function saveLocationSnapshot(key, data) {
  delete savedHistory[key];
  savedHistory[key] = data;
  while (Object.keys(savedHistory).length > MAX_SAVED_LOCATIONS) {
    delete savedHistory[Object.keys(savedHistory)[0]];
  }
  try {
    localStorage.setItem(SAVED_HISTORY_KEY, JSON.stringify(savedHistory));
    return true;
  } catch (err) {
    console.error('Could not save location history in this browser:', err);
    return false;
  }
}

// ── Core: Fetch weather + history + 3-day for location ─
let locationFetchController = null;

async function fetchLocationForecast(lat, lon, label) {
  if (locationFetchController) locationFetchController.abort();
  locationFetchController = new AbortController();

  statusEl.textContent = `Fetching weather for ${label}…`;
  document.querySelector('#history-forecast-section').style.opacity = '0.5';

  try {
    const params = new URLSearchParams({ lat, lon, label: label || '' });
    const res = await fetch(`/location-forecast?${params}`, { signal: locationFetchController.signal });
    if (!res.ok) throw new Error(`API error ${res.status}`);
    const data = await res.json();

    const key = `${data.location.latitude},${data.location.longitude}`;
    const saved = saveLocationSnapshot(key, data);
    activeKey = key;

    renderLocationSnapshot(data);
    renderSavedLocations(key);

    // Update map click marker popuptext
    if (clickedMarker) {
      clickedMarker.setTooltipContent(
        `${data.location.label} · AQI ${data.current.aqi} · PM2.5 ${data.current.pm25}`
      );
    }

    document.querySelector('#history-forecast-section').style.opacity = '1';
    statusEl.textContent = saved
      ? `Weather loaded for ${data.location.label}.`
      : `Weather loaded for ${data.location.label}, but browser history could not be saved.`;
  } catch (err) {
    if (err.name === 'AbortError') return;
    document.querySelector('#history-forecast-section').style.opacity = '1';
    statusEl.textContent = `Weather fetch failed: ${err.message}`;
    console.error('location-forecast error:', err);
  }
}

// ── Initial page load ────────────────────────────────────
async function loadInitial() {
  statusEl.textContent = 'Loading backend data…';
  const [current, forecast, stationsData] = await Promise.all([
    fetch('/current').then((r) => r.json()),
    fetch('/forecast?hours=24').then((r) => r.json()),
    fetch('/stations').then((r) => r.json()),
  ]);
  renderCurrent(current);
  renderForecast(forecast.forecast);
  renderStations(stationsData.stations);

  // Initialise Leaflet map (Leaflet loaded before this script)
  if (typeof L !== 'undefined' && !lahoreMap) {
    initLahoreMap();
    addZoneMarkers(stationsData.stations);
  }

  renderSavedLocations(activeKey);
  const cachedCentre = savedHistory['31.5204,74.3587'];
  if (cachedCentre) renderLocationSnapshot(cachedCentre);

  // Load default location (Lahore Centre) on startup
  fetchLocationForecast(31.5204, 74.3587, 'Lahore Centre');

  // Cinematic insights (alerts, planner, pollutants, model panel, hourly history)
  loadInsights();

  statusEl.textContent = 'Backend data loaded.';
}

// ── WebSocket live stream ────────────────────────────────
function connectSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(`${protocol}//${window.location.host}/ws/predictions`);
  socket.addEventListener('open', () => {
    statusEl.textContent = 'Live backend connected.';
    setForecastLiveState('live', 'Live updates');
  });
  socket.addEventListener('message', (event) => {
    const payload = JSON.parse(event.data);
    renderCurrent(payload.current);
    renderForecast(payload.forecast);
  });
  socket.addEventListener('close', () => {
    statusEl.textContent = 'Showing loaded forecast. Use Refresh for new data.';
    setForecastLiveState('offline', 'Live updates paused');
  });
  socket.addEventListener('error', () => {
    statusEl.textContent = 'Showing loaded forecast. Use Refresh for new data.';
    setForecastLiveState('offline', 'Live updates unavailable');
  });
}

// ── Refresh button ───────────────────────────────────────
document.querySelector('#refresh').addEventListener('click', () => {
  loadInitial().catch(() => { statusEl.textContent = 'Refresh failed. Check the backend and try again.'; });
});

document.querySelectorAll('.scenario-button').forEach((button) => {
  button.addEventListener('click', () => {
    selectedScenario = selectedScenario === button.dataset.scenario ? null : button.dataset.scenario;
    document.querySelectorAll('.scenario-button').forEach((scenarioButton) => {
      const active = scenarioButton.dataset.scenario === selectedScenario;
      scenarioButton.classList.toggle('active', active);
      scenarioButton.setAttribute('aria-pressed', String(active));
    });
    renderWeatherScene();
    renderWeatherView();
  });
});

document.querySelectorAll('.view-button').forEach((button) => {
  button.addEventListener('click', () => {
    selectedWeatherView = button.dataset.view;
    renderWeatherView();
  });
});

// ── Boot ─────────────────────────────────────────────────
setText(
  '#current-date',
  new Intl.DateTimeFormat('en-PK', {
    timeZone: 'Asia/Karachi',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date()).toUpperCase()
);

loadInitial()
  .then(connectSocket)
  .catch(() => {
    statusEl.textContent = 'Backend data is not ready. Run the data fetch and modelling commands first.';
  });

// ── Cinematic insights ───────────────────────────────────
// Alerts banner, hourly history, outdoor planner, pollutant tiles,
// what-if simulator, model transparency and forecast export.
// Each loader fails soft so one endpoint never blanks the page.
async function fetchJsonSafe(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await response.json();
  } catch (_error) {
    return null;
  }
}

function renderAlertsBanner(payload) {
  const banner = document.querySelector('#alert-banner');
  if (!banner) return;
  if (!payload || !payload.alerts || !payload.alerts.length) {
    banner.hidden = true;
    return;
  }
  const top = payload.alerts[0];
  setText('#alert-text', `${top.message}. ${payload.alerts.length} forecast alert(s) at or above AQI ${payload.threshold}.`);
  banner.hidden = false;
}

function drawHourlyHistoryChart(points) {
  const canvas = document.querySelector('#hourly-history-chart');
  if (!canvas || !points.length) return;
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  const padding = 38;
  const maxAqi = Math.max(300, ...points.map((point) => point.aqi));
  const xFor = (index) => padding + (index / Math.max(1, points.length - 1)) * (width - padding * 2);
  const yFor = (aqi) => height - padding - (aqi / maxAqi) * (height - padding * 2);
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(127,140,150,.35)';
  ctx.lineWidth = 1;
  [101, 151, 300].forEach((aqi) => {
    const y = yFor(aqi);
    ctx.beginPath();
    ctx.setLineDash(aqi === 300 ? [] : [5, 5]);
    ctx.moveTo(padding, y);
    ctx.lineTo(width - padding, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#8a97a3';
    ctx.fillText(String(aqi), 6, y + 4);
  });
  ctx.strokeStyle = aqiColor(Math.max(...points.map((point) => point.aqi)));
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(xFor(index), yFor(point.aqi));
    else ctx.lineTo(xFor(index), yFor(point.aqi));
  });
  ctx.stroke();
  points.forEach((point, index) => {
    ctx.fillStyle = aqiColor(point.aqi);
    ctx.beginPath();
    ctx.arc(xFor(index), yFor(point.aqi), points.length > 24 ? 2 : 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

async function loadHourlyHistory(hours) {
  const payload = await fetchJsonSafe(`/history?hours=${hours}`);
  if (!payload || !payload.points) {
    setText('#hourly-history-note', 'Hourly history is unavailable right now.');
    return;
  }
  drawHourlyHistoryChart(payload.points);
  if (payload.points.length) {
    const first = payload.points[0];
    const last = payload.points[payload.points.length - 1];
    setText('#hourly-history-note', `${payload.points.length} hourly points · ${first.timestamp} to ${last.timestamp}`);
  } else {
    setText('#hourly-history-note', 'No hourly history points returned.');
  }
}

function renderPlannerCard(payload) {
  if (!payload) {
    setText('#planner-recommendation', 'Planner is unavailable right now.');
    return;
  }
  setText('#planner-recommendation', payload.recommendation);
  setText('#planner-score-value', payload.outdoor_score);
  const ring = document.querySelector('#planner-score');
  if (ring) ring.style.setProperty('--score', payload.outdoor_score);
  if (payload.best_window) {
    setText('#planner-best', `Best +${payload.best_window.horizon_hours}h · AQI ${payload.best_window.aqi}`);
    setText('#mask-advice', `Best outdoor window: about ${payload.best_window.horizon_hours} hours from now (forecast AQI ${payload.best_window.aqi}). Check conditions again before leaving.`);
    if (maskAdvice) maskAdvice.dataset.planner = 'true';
  }
  const list = document.querySelector('#planner-activities');
  if (list) {
    list.innerHTML = (payload.activities || []).map((activity) => `
      <li><span>${activity.name}</span><span>${activity.verdict}</span></li>
    `).join('');
  }
}

function insightTileHtml(label, value, unit) {
  const shown = value === null || value === undefined ? '—' : value;
  return `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${shown} <span class="tile-unit">${shown === '—' ? '' : unit}</span></div></div>`;
}

function renderPollutantTiles(payload) {
  if (!payload) return;
  const labels = {
    pm10: 'PM10',
    carbon_monoxide: 'Carbon monoxide',
    nitrogen_dioxide: 'Nitrogen dioxide',
    sulphur_dioxide: 'Sulphur dioxide',
    ozone: 'Ozone',
    temperature_2m: 'Temperature',
    relative_humidity_2m: 'Humidity',
    wind_speed_10m: 'Wind speed',
    wind_direction_10m: 'Wind direction',
    precipitation: 'Precipitation',
    surface_pressure: 'Pressure',
  };
  const pollutantsEl = document.querySelector('#pollutant-tiles');
  const weatherEl = document.querySelector('#weather-tiles');
  if (pollutantsEl) {
    pollutantsEl.innerHTML = Object.entries(payload.pollutants || {})
      .map(([key, value]) => insightTileHtml(labels[key] || key, value, (payload.units || {})[key] || ''))
      .join('');
  }
  if (weatherEl) {
    weatherEl.innerHTML = Object.entries(payload.weather || {})
      .map(([key, value]) => insightTileHtml(labels[key] || key, value, (payload.units || {})[key] || ''))
      .join('');
  }
}

function renderModelPanel(payload) {
  if (!payload) {
    setText('#model-note', 'Model info is unavailable right now.');
    return;
  }
  const badge = document.querySelector('#model-badge');
  if (badge) {
    badge.textContent = payload.model_loaded ? 'Model-backed' : 'Persistence fallback';
    badge.style.background = payload.model_loaded ? '#15803d' : '#ca8a04';
    badge.style.color = '#ffffff';
  }
  setText('#model-note', payload.note);
  const list = document.querySelector('#model-horizons');
  if (list) {
    list.innerHTML = Object.entries(payload.horizons || {}).map(([horizon, info]) => `
      <li>
        <span class="horizon">${horizon}</span>
        <span>${info.best_model || '—'}</span>
        <span>RMSE ${info.rmse ?? '—'}</span>
        <span>Skill ${info.skill_vs_persistence ?? '—'}</span>
      </li>
    `).join('');
  }
}

let whatIfTimer = null;
async function updateWhatIfSim() {
  const slider = document.querySelector('#whatif-slider');
  if (!slider) return;
  const pm25 = slider.value;
  setText('#whatif-pm25', `${pm25} ug/m3`);
  const payload = await fetchJsonSafe(`/aqi?pm25=${encodeURIComponent(pm25)}`);
  if (!payload) {
    setText('#whatif-aqi', 'AQI —');
    setText('#whatif-advice', 'Simulator is unavailable right now; the backend AQI endpoint did not respond.');
    return;
  }
  setText('#whatif-aqi', `AQI ${payload.aqi}`);
  const chip = document.querySelector('#whatif-category');
  if (chip) {
    chip.textContent = payload.category;
    chip.style.background = aqiColor(payload.aqi);
    chip.style.color = '#ffffff';
  }
  setText('#whatif-advice', adviceForAqi(payload.aqi));
}

function downloadInsightsFile(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

async function loadInsights() {
  const [alerts, planner, pollutants, modelInfo] = await Promise.all([
    fetchJsonSafe('/alerts'),
    fetchJsonSafe('/planner'),
    fetchJsonSafe('/pollutants'),
    fetchJsonSafe('/model-info'),
  ]);
  renderAlertsBanner(alerts);
  renderPlannerCard(planner);
  renderPollutantTiles(pollutants);
  renderModelPanel(modelInfo);
  loadHourlyHistory(48);
  updateWhatIfSim();
}

document.querySelectorAll('.toggle-button[data-hours]').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.toggle-button[data-hours]').forEach((item) => item.classList.remove('active'));
    button.classList.add('active');
    loadHourlyHistory(button.dataset.hours);
  });
});

const whatIfSlider = document.querySelector('#whatif-slider');
if (whatIfSlider) {
  whatIfSlider.addEventListener('input', () => {
    window.clearTimeout(whatIfTimer);
    whatIfTimer = window.setTimeout(updateWhatIfSim, 160);
  });
}

const exportJsonButton = document.querySelector('#export-json');
if (exportJsonButton) {
  exportJsonButton.addEventListener('click', () => {
    downloadInsightsFile('lahoresmog-forecast.json', JSON.stringify({ forecast: forecastPoints }, null, 2), 'application/json');
  });
}

const exportCsvButton = document.querySelector('#export-csv');
if (exportCsvButton) {
  exportCsvButton.addEventListener('click', () => {
    const rows = ['timestamp,horizon_hours,pm25,aqi,category'];
    forecastPoints.forEach((point) => rows.push(`${point.timestamp},${point.horizon_hours},${point.pm25},${point.aqi},${point.category}`));
    downloadInsightsFile('lahoresmog-forecast.csv', rows.join('\n'), 'text/csv');
  });
}


// ── Mobile-friendly personalised guidance ─────────────────
const personaSelect = document.querySelector('#persona-select');
const personaAdvice = document.querySelector('#persona-advice');
const maskAdvice = document.querySelector('#mask-advice');

function updateGuidance() {
  if (!personaAdvice || !liveCurrent) return;
  const aqi = Number(liveCurrent.aqi);
  const persona = personaSelect ? personaSelect.value : 'general';
  const category = categoryForAqi(aqi);
  const base = adviceForAqi(aqi);
  const guidance = {
    general: base,
    child: aqi > 100
      ? 'For children, prefer indoor play and avoid strenuous outdoor activity while air quality is poor. Follow local health guidance.'
      : 'Outdoor play is generally more suitable at this AQI; keep activity flexible and watch for symptoms.',
    asthma: aqi > 50
      ? 'If you have asthma or are sensitive to air pollution, reduce outdoor exertion, keep your prescribed reliever available, and follow your clinician’s action plan.'
      : 'Air quality is comparatively better, but monitor symptoms and follow your personal asthma action plan.',
    worker: aqi > 100
      ? 'If outdoor work is unavoidable, reduce strenuous tasks where possible, take cleaner-air breaks, and use a well-fitting particulate respirator where appropriate.'
      : 'Conditions are comparatively better; continue normal workplace exposure controls and monitor changes.',
    exercise: aqi > 100
      ? 'Move strenuous exercise indoors or postpone it. A lower-intensity indoor session is a safer choice while pollution is elevated.'
      : 'Outdoor exercise may be more suitable; reduce intensity if you notice irritation or breathing symptoms.'
  };
  personaAdvice.textContent = `${category}: ${guidance[persona] || base}`;
  if (maskAdvice && !maskAdvice.dataset.planner) {
    maskAdvice.textContent = aqi > 100
      ? 'Outdoor recommendation: limit time outside. If going out is necessary, a well-fitting N95/KN95-type particulate respirator can reduce particle exposure; cloth masks are not equivalent.'
      : 'Outdoor recommendation: check the forecast before longer activity. A mask is not usually needed solely because of this AQI reading.';
  }
}
if (personaSelect) personaSelect.addEventListener('change', updateGuidance);

const shareButton = document.querySelector('#share-summary');
if (shareButton) {
  shareButton.addEventListener('click', async () => {
    if (!liveCurrent) {
      shareButton.textContent = 'Not ready';
      return;
    }
    const summary = `Lahore air quality: AQI ${liveCurrent.aqi} (${liveCurrent.category}), PM2.5 ${liveCurrent.pm25} µg/m³. ${adviceForAqi(liveCurrent.aqi)} Source: ${liveCurrent.source || 'Open-Meteo modelled estimate'}. Updated: ${liveCurrent.timestamp}.`;
    try {
      if (navigator.share) await navigator.share({ title: 'LahoreSmog air quality', text: summary });
      else if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(summary);
      else {
        const helper = document.createElement('textarea');
        helper.value = summary;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        helper.remove();
      }
      shareButton.textContent = 'Shared';
    } catch (_error) {
      shareButton.textContent = 'Not shared';
    }
    window.setTimeout(() => { shareButton.textContent = 'Share'; }, 1800);
  });
}

// Keep the compact sticky mobile reading in sync with the existing canonical AQI elements.
const mobileAqiValue = document.querySelector('#mobile-aqi-value');
const mobileAqiCategory = document.querySelector('#mobile-aqi-category');
const currentObserverTarget = document.querySelector('#aqi');
if (currentObserverTarget && typeof MutationObserver !== 'undefined') {
  new MutationObserver(() => {
    if (mobileAqiValue) mobileAqiValue.textContent = currentObserverTarget.textContent || '—';
    const category = document.querySelector('#category');
    if (mobileAqiCategory) mobileAqiCategory.textContent = category ? category.textContent : 'Loading';
  }).observe(currentObserverTarget, { childList: true, characterData: true, subtree: true });
}
if (mobileAqiValue) mobileAqiValue.textContent = currentObserverTarget?.textContent || '—';
if (mobileAqiCategory) mobileAqiCategory.textContent = document.querySelector('#category')?.textContent || 'Loading';

// Accessible keyboard focus and reduced-motion are handled in CSS; update guidance after first fetch.
if (liveCurrent) updateGuidance();

// 3D stage enhancement: subtle pointer tilt and AQI orb sync.
const stage3d = document.querySelector('.weather-stage-3d');
const orbValue = document.querySelector('#aqi-orb-value');
const sceneAqiForOrb = document.querySelector('#scene-aqi');
function syncAqiOrb() {
  if (!orbValue || !sceneAqiForOrb) return;
  const value = sceneAqiForOrb.textContent || '—';
  orbValue.textContent = value;
  const numeric = Number(value);
  if (stage3d && Number.isFinite(numeric)) {
    stage3d.style.setProperty('--aqi-progress', String(Math.max(0, Math.min(1, numeric / 500))));
  }
}
if (sceneAqiForOrb && typeof MutationObserver !== 'undefined') {
  new MutationObserver(syncAqiOrb).observe(sceneAqiForOrb, { childList: true, characterData: true, subtree: true });
}
syncAqiOrb();
if (stage3d && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
  stage3d.addEventListener('pointermove', (event) => {
    const rect = stage3d.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - .5;
    const y = (event.clientY - rect.top) / rect.height - .5;
    stage3d.style.setProperty('--tilt-y', `${(x * 5).toFixed(2)}deg`);
    stage3d.style.setProperty('--tilt-x', `${(-y * 4).toFixed(2)}deg`);
  });
  stage3d.addEventListener('pointerleave', () => {
    stage3d.style.setProperty('--tilt-x', '0deg');
    stage3d.style.setProperty('--tilt-y', '0deg');
  });
}
