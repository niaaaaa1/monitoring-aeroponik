(() => {
const DEFAULT_FIREBASE_CONFIG = window.AEROPONIK_FIREBASE_CONFIG || {};
const FIREBASE_PATHS = window.AEROPONIK_FIREBASE_PATHS || {
  latest: "aeroponik/terkini",
  history: "aeroponik/riwayat"
};

const STORAGE_KEY = "aeroponik_firebase_settings_v1";
const MAX_CHART_POINTS = 30;
const MAX_TABLE_ROWS = 50;

// Batas optimal aeroponik (bisa disesuaikan sesuai tanaman)
const THRESHOLDS = {
  tempMin: 20,
  tempMax: 28,
  rhMin: 60,
  rhMax: 80,
  ldrMax: 4095
};

const state = {
  mode: "demo", // "demo" | "firebase-sdk" | "firebase-rest"
  activeChart: "all",
  records: [],
  demoTimer: null,
  restTimer: null,
  firebaseUnsubscribes: [],
  simState: {
    suhu: 25.2,
    kelembapan: 71.4,
    cahaya: 2650
  }
};

// Elemen DOM
const el = {
  connectionBadge: document.getElementById("connectionBadge"),
  connectionText: document.getElementById("connectionText"),
  toggleModeBtn: document.getElementById("toggleModeBtn"),
  openConfigBtn: document.getElementById("openConfigBtn"),
  demoBanner: document.getElementById("demoBanner"),
  dismissBannerBtn: document.getElementById("dismissBannerBtn"),

  tempValue: document.getElementById("tempValue"),
  tempStatus: document.getElementById("tempStatus"),
  tempBar: document.getElementById("tempBar"),
  tempMinMax: document.getElementById("tempMinMax"),

  rhValue: document.getElementById("rhValue"),
  rhStatus: document.getElementById("rhStatus"),
  rhBar: document.getElementById("rhBar"),
  rhMinMax: document.getElementById("rhMinMax"),

  lightValue: document.getElementById("lightValue"),
  lightPercent: document.getElementById("lightPercent"),
  lightStatus: document.getElementById("lightStatus"),
  lightBar: document.getElementById("lightBar"),
  lightMinMax: document.getElementById("lightMinMax"),

  lastUpdated: document.getElementById("lastUpdated"),
  totalRecords: document.getElementById("totalRecords"),
  sessionAverages: document.getElementById("sessionAverages"),

  chartCanvas: document.getElementById("sensorChart"),
  chartTooltip: document.getElementById("chartTooltip"),
  chartLegend: document.getElementById("chartLegend"),
  tabButtons: document.querySelectorAll(".tab-btn"),

  historyTableBody: document.getElementById("historyTableBody"),
  csvDelimiter: document.getElementById("csvDelimiter"),
  exportCsvBtn: document.getElementById("exportCsvBtn"),
  clearLocalBtn: document.getElementById("clearLocalBtn"),

  configModal: document.getElementById("configModal"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  cancelModalBtn: document.getElementById("cancelModalBtn"),
  resetConfigBtn: document.getElementById("resetConfigBtn"),
  firebaseConfigForm: document.getElementById("firebaseConfigForm"),
  cfgDatabaseURL: document.getElementById("cfgDatabaseURL"),
  cfgApiKey: document.getElementById("cfgApiKey"),
  cfgProjectId: document.getElementById("cfgProjectId"),
  cfgAuthDomain: document.getElementById("cfgAuthDomain"),
  cfgAppId: document.getElementById("cfgAppId"),
  cfgLatestPath: document.getElementById("cfgLatestPath"),
  cfgHistoryPath: document.getElementById("cfgHistoryPath")
};

// =========================================================
// UTILITAS KONFIGURASI
// =========================================================

function loadSettings() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      const mergedConfig = { ...DEFAULT_FIREBASE_CONFIG };
      Object.entries(parsed.config || {}).forEach(([key, val]) => {
        if (typeof val === "string" ? val.trim() !== "" : Boolean(val)) {
          mergedConfig[key] = val;
        }
      });
      const mergedPaths = { ...FIREBASE_PATHS };
      Object.entries(parsed.paths || {}).forEach(([key, val]) => {
        if (typeof val === "string" && val.trim() !== "") {
          mergedPaths[key] = val;
        }
      });
      return { config: mergedConfig, paths: mergedPaths };
    }
  } catch (err) {
    console.warn("Gagal membaca localStorage:", err);
  }
  return {
    config: { ...DEFAULT_FIREBASE_CONFIG },
    paths: { ...FIREBASE_PATHS }
  };
}

function saveSettings(config, paths) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ config, paths }));
}

function clearSavedSettings() {
  localStorage.removeItem(STORAGE_KEY);
}

function normalizeRecord(raw, fallbackKey) {
  if (!raw || typeof raw !== "object") return null;

  const suhu = Number(raw.suhu ?? raw.temperature ?? raw.temp);
  const kelembapan = Number(raw.kelembapan ?? raw.humidity ?? raw.rh);
  const cahaya = Number(raw.cahaya ?? raw.light ?? raw.ldr);

  if (Number.isNaN(suhu) || Number.isNaN(kelembapan) || Number.isNaN(cahaya)) {
    return null;
  }

  let ts = Date.now();
  if (typeof raw.timestamp === "number") {
    // Jika timestamp detik (< 1e12), ubah ke milidetik; jika uptime kecil (< 1e9), pakai waktu saat ini
    if (raw.timestamp > 1e12) ts = raw.timestamp;
    else if (raw.timestamp > 1e9) ts = raw.timestamp * 1000;
  } else if (typeof raw.waktu === "string" && !Number.isNaN(Date.parse(raw.waktu))) {
    ts = Date.parse(raw.waktu);
  }

  return {
    id: String(fallbackKey ?? ts),
    suhu: Number(suhu.toFixed(1)),
    kelembapan: Number(kelembapan.toFixed(1)),
    cahaya: Math.max(0, Math.min(THRESHOLDS.ldrMax, Math.round(cahaya))),
    timestamp: ts
  };
}

// =========================================================
// EVALUASI KONDISI & FORMAT
// =========================================================

function getTempBadge(val) {
  if (val < THRESHOLDS.tempMin) return { text: "Terlalu Dingin", cls: "badge-warn" };
  if (val > THRESHOLDS.tempMax) return { text: "Terlalu Panas", cls: "badge-danger" };
  return { text: "Optimal", cls: "badge-ok" };
}

function getRhBadge(val) {
  if (val < THRESHOLDS.rhMin) return { text: "Kering", cls: "badge-warn" };
  if (val > THRESHOLDS.rhMax) return { text: "Terlalu Lembap", cls: "badge-warn" };
  return { text: "Optimal", cls: "badge-ok" };
}

function getLightBadge(adc) {
  const pct = (adc / THRESHOLDS.ldrMax) * 100;
  if (pct < 20) return { text: "Gelap", cls: "badge-warn" };
  if (pct < 50) return { text: "Redup", cls: "badge-warn" };
  if (pct < 85) return { text: "Terang", cls: "badge-ok" };
  return { text: "Sangat Terang", cls: "badge-ok" };
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function formatDateTime(ts) {
  return new Date(ts).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function setBadge(element, info) {
  element.textContent = info.text;
  element.className = `badge ${info.cls}`;
}

function setConnectionStatus(statusType, text) {
  el.connectionBadge.className = `status-pill ${statusType}`;
  el.connectionText.textContent = text;
}

// =========================================================
// RENDER UI (KPI, STATISTIK, TABEL, GRAFIK)
// =========================================================

function renderDashboard() {
  const records = state.records;
  el.totalRecords.textContent = String(records.length);

  if (records.length === 0) {
    el.tempValue.textContent = "--.-";
    el.rhValue.textContent = "--.-";
    el.lightValue.textContent = "----";
    el.lightPercent.textContent = "(--%)";
    el.tempBar.style.width = "0%";
    el.rhBar.style.width = "0%";
    el.lightBar.style.width = "0%";
    el.tempMinMax.textContent = "-- / --";
    el.rhMinMax.textContent = "-- / --";
    el.lightMinMax.textContent = "-- / --";
    el.lastUpdated.textContent = "Menunggu data...";
    el.sessionAverages.textContent = "T: -- °C | RH: -- % | Cahaya: --";
    renderTable();
    renderChart();
    return;
  }

  const latest = records[records.length - 1];
  const lightPct = Math.round((latest.cahaya / THRESHOLDS.ldrMax) * 100);

  // KPI utama
  el.tempValue.textContent = latest.suhu.toFixed(1);
  el.rhValue.textContent = latest.kelembapan.toFixed(1);
  el.lightValue.textContent = String(latest.cahaya);
  el.lightPercent.textContent = `(${lightPct}%)`;

  setBadge(el.tempStatus, getTempBadge(latest.suhu));
  setBadge(el.rhStatus, getRhBadge(latest.kelembapan));
  setBadge(el.lightStatus, getLightBadge(latest.cahaya));

  el.tempBar.style.width = `${Math.max(0, Math.min(100, (latest.suhu / 50) * 100))}%`;
  el.rhBar.style.width = `${Math.max(0, Math.min(100, latest.kelembapan))}%`;
  el.lightBar.style.width = `${Math.max(0, Math.min(100, lightPct))}%`;

  // Min / Max / Avg
  const temps = records.map((r) => r.suhu);
  const rhs = records.map((r) => r.kelembapan);
  const lights = records.map((r) => r.cahaya);

  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

  el.tempMinMax.textContent = `${Math.min(...temps).toFixed(1)} / ${Math.max(...temps).toFixed(1)} °C`;
  el.rhMinMax.textContent = `${Math.min(...rhs).toFixed(1)} / ${Math.max(...rhs).toFixed(1)} %`;
  el.lightMinMax.textContent = `${Math.min(...lights)} / ${Math.max(...lights)}`;

  el.lastUpdated.textContent = formatDateTime(latest.timestamp);
  el.sessionAverages.textContent = `T: ${avg(temps).toFixed(1)} °C | RH: ${avg(rhs).toFixed(1)} % | Cahaya: ${Math.round(avg(lights))} ADC`;

  renderTable();
  renderChart();
}

function renderTable() {
  const rows = state.records.slice(-MAX_TABLE_ROWS).reverse();
  if (rows.length === 0) {
    el.historyTableBody.innerHTML = `<tr><td colspan="7" class="empty-cell">Belum ada data yang diterima.</td></tr>`;
    return;
  }

  el.historyTableBody.innerHTML = rows
    .map((r, index) => {
      const pct = Math.round((r.cahaya / THRESHOLDS.ldrMax) * 100);
      const tOk = r.suhu >= THRESHOLDS.tempMin && r.suhu <= THRESHOLDS.tempMax;
      const rhOk = r.kelembapan >= THRESHOLDS.rhMin && r.kelembapan <= THRESHOLDS.rhMax;
      const condBadge =
        tOk && rhOk
          ? `<span class="badge badge-ok">Normal</span>`
          : `<span class="badge badge-warn">Perlu Cek</span>`;

      return `
        <tr>
          <td>${rows.length - index}</td>
          <td>${formatTime(r.timestamp)}</td>
          <td><strong>${r.suhu.toFixed(1)}</strong></td>
          <td><strong>${r.kelembapan.toFixed(1)}</strong></td>
          <td><code>${r.cahaya}</code></td>
          <td>${pct}%</td>
          <td>${condBadge}</td>
        </tr>
      `;
    })
    .join("");
}

// =========================================================
// GRAFIK CANVAS INTERAKTIF (TANPA DEPENDENSI EKSTERNAL)
// =========================================================

let chartPointsMeta = [];

function renderChart() {
  const canvas = el.chartCanvas;
  const wrapper = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const width = wrapper.clientWidth;
  const height = wrapper.clientHeight;

  if (width === 0 || height === 0) return;

  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  const data = state.records.slice(-MAX_CHART_POINTS);
  const pad = { top: 20, right: 20, bottom: 34, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (data.length < 2) {
    ctx.fillStyle = "#5a6e61";
    ctx.font = "13px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Menunggu minimal 2 data untuk menampilkan grafik...", width / 2, height / 2);
    chartPointsMeta = [];
    return;
  }

  let yMin = 0;
  let yMax = 100;
  let unitLabel = "";

  if (state.activeChart === "suhu") {
    yMin = 10;
    yMax = 45;
    unitLabel = "°C";
  } else if (state.activeChart === "kelembapan") {
    yMin = 0;
    yMax = 100;
    unitLabel = "%";
  } else if (state.activeChart === "cahaya") {
    yMin = 0;
    yMax = 4095;
    unitLabel = " ADC";
  }

  // Grid & label sumbu Y
  const steps = 5;
  ctx.strokeStyle = "#e6eee8";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#64748b";
  ctx.font = "11px JetBrains Mono, monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= steps; i++) {
    const ratio = i / steps;
    const y = pad.top + plotH - ratio * plotH;
    const val = Math.round(yMin + ratio * (yMax - yMin));
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${val}${unitLabel}`, pad.left - 8, y);
  }

  // Label sumbu X
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));
  data.forEach((d, idx) => {
    if (idx % labelEvery === 0 || idx === data.length - 1) {
      const x = pad.left + (idx / (data.length - 1)) * plotW;
      ctx.fillText(formatTime(d.timestamp), x, pad.top + plotH + 10);
    }
  });

  const getY = (val) => {
    const clamped = Math.max(yMin, Math.min(yMax, val));
    return pad.top + plotH - ((clamped - yMin) / (yMax - yMin)) * plotH;
  };

  const seriesList = [];
  if (state.activeChart === "all" || state.activeChart === "suhu") {
    seriesList.push({
      color: "#ea580c",
      values: data.map((d) => d.suhu)
    });
  }
  if (state.activeChart === "all" || state.activeChart === "kelembapan") {
    seriesList.push({
      color: "#0284c7",
      values: data.map((d) => d.kelembapan)
    });
  }
  if (state.activeChart === "all" || state.activeChart === "cahaya") {
    seriesList.push({
      color: "#ca8a04",
      values: data.map((d) =>
        state.activeChart === "cahaya" ? d.cahaya : (d.cahaya / THRESHOLDS.ldrMax) * 100
      )
    });
  }

  chartPointsMeta = data.map((d, idx) => ({
    x: pad.left + (idx / (data.length - 1)) * plotW,
    record: d
  }));

  seriesList.forEach((series) => {
    ctx.beginPath();
    ctx.strokeStyle = series.color;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = "round";

    series.values.forEach((val, idx) => {
      const x = pad.left + (idx / (data.length - 1)) * plotW;
      const y = getY(val);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Titik data
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = series.color;
    ctx.lineWidth = 2;
    series.values.forEach((val, idx) => {
      const x = pad.left + (idx / (data.length - 1)) * plotW;
      const y = getY(val);
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  });
}

function setupChartTooltip() {
  el.chartCanvas.addEventListener("mousemove", (e) => {
    if (chartPointsMeta.length === 0) return;
    const rect = el.chartCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;

    let closest = chartPointsMeta[0];
    let minDist = Math.abs(mouseX - closest.x);
    for (const pt of chartPointsMeta) {
      const dist = Math.abs(mouseX - pt.x);
      if (dist < minDist) {
        minDist = dist;
        closest = pt;
      }
    }

    if (minDist > 36) {
      el.chartTooltip.classList.add("hidden");
      return;
    }

    const r = closest.record;
    const pct = Math.round((r.cahaya / THRESHOLDS.ldrMax) * 100);
    el.chartTooltip.innerHTML = `
      <div><strong>${formatTime(r.timestamp)}</strong></div>
      <div>Suhu: ${r.suhu.toFixed(1)} &deg;C</div>
      <div>RH: ${r.kelembapan.toFixed(1)} %</div>
      <div>Cahaya: ${r.cahaya} ADC (${pct}%)</div>
    `;
    el.chartTooltip.classList.remove("hidden");

    const tipX = Math.min(rect.width - 170, Math.max(8, closest.x + 12));
    el.chartTooltip.style.left = `${tipX}px`;
    el.chartTooltip.style.top = `12px`;
  });

  el.chartCanvas.addEventListener("mouseleave", () => {
    el.chartTooltip.classList.add("hidden");
  });
}

// =========================================================
// MODE DEMO / SIMULASI
// =========================================================

function generateNextDemoPoint(timestamp = Date.now()) {
  const s = state.simState;
  s.suhu = Math.max(19.5, Math.min(31.0, s.suhu + (Math.random() - 0.48) * 0.6));
  s.kelembapan = Math.max(52.0, Math.min(86.0, s.kelembapan + (Math.random() - 0.5) * 1.8));
  s.cahaya = Math.max(400, Math.min(3950, s.cahaya + (Math.random() - 0.5) * 260));

  return {
    id: `demo-${timestamp}`,
    suhu: Number(s.suhu.toFixed(1)),
    kelembapan: Number(s.kelembapan.toFixed(1)),
    cahaya: Math.round(s.cahaya),
    timestamp
  };
}

function startDemoMode() {
  stopAllConnections();
  state.mode = "demo";
  setConnectionStatus("status-demo", "Mode Demo (Simulasi)");
  el.toggleModeBtn.textContent = "Simulasi: Aktif";
  el.demoBanner.classList.remove("hidden");

  if (state.records.length === 0) {
    const now = Date.now();
    for (let i = 10; i >= 1; i--) {
      state.records.push(generateNextDemoPoint(now - i * 10000));
    }
  }
  renderDashboard();

  state.demoTimer = setInterval(() => {
    state.records.push(generateNextDemoPoint());
    if (state.records.length > 200) state.records.shift();
    renderDashboard();
  }, 3000);
}

// =========================================================
// KONEKSI FIREBASE (SDK REAL-TIME & REST FALLBACK)
// =========================================================

function stopAllConnections() {
  if (state.demoTimer) {
    clearInterval(state.demoTimer);
    state.demoTimer = null;
  }
  if (state.restTimer) {
    clearInterval(state.restTimer);
    state.restTimer = null;
  }
  state.firebaseUnsubscribes.forEach((unsub) => {
    try { unsub(); } catch (_) {}
  });
  state.firebaseUnsubscribes = [];
}

function pushUniqueRecord(record) {
  if (!record) return;
  const exists = state.records.some(
    (r) => r.id === record.id || (r.timestamp === record.timestamp && r.suhu === record.suhu)
  );
  if (!exists) {
    state.records.push(record);
    state.records.sort((a, b) => a.timestamp - b.timestamp);
    if (state.records.length > 200) state.records.shift();
  }
}

async function connectFirebase(config, paths) {
  stopAllConnections();
  state.records = [];
  renderDashboard();

  const dbUrl = (config.databaseURL || "").replace(/\/+$/, "");
  if (!dbUrl) {
    startDemoMode();
    return;
  }

  el.demoBanner.classList.add("hidden");
  el.toggleModeBtn.textContent = "Pindah ke Demo";

  // Jika apiKey tersedia, gunakan Firebase Compat SDK (WebSocket Real-Time)
  if (config.apiKey) {
    try {
      setConnectionStatus("status-demo", "Menghubungkan Firebase...");
      await loadFirebaseCompatScripts();

      const firebase = window.firebase;
      const existing = firebase.apps.find((a) => a.name === "aeroponik-app");
      const app = existing || firebase.initializeApp(config, "aeroponik-app");
      const db = app.database();

      const historyRef = db.ref(paths.history).limitToLast(MAX_TABLE_ROWS);
      const latestRef = db.ref(paths.latest);

      const onHistory = (snapshot) => {
        const val = snapshot.val();
        if (val && typeof val === "object") {
          state.records = Object.entries(val)
            .map(([k, v]) => normalizeRecord(v, k))
            .filter(Boolean)
            .sort((a, b) => a.timestamp - b.timestamp);
        }
        setConnectionStatus("status-live", "Firebase Terhubung (Live)");
        renderDashboard();
      };

      const onHistoryError = (err) => {
        console.error("Firebase history error:", err);
        setConnectionStatus("status-error", `Error Firebase: ${err.message}`);
      };

      const onLatest = (snapshot) => {
        const rec = normalizeRecord(snapshot.val(), `latest-${Date.now()}`);
        if (rec) {
          pushUniqueRecord(rec);
          setConnectionStatus("status-live", "Firebase Terhubung (Live)");
          renderDashboard();
        }
      };

      historyRef.on("value", onHistory, onHistoryError);
      latestRef.on("value", onLatest);

      state.firebaseUnsubscribes.push(
        () => historyRef.off("value", onHistory),
        () => latestRef.off("value", onLatest)
      );
      state.mode = "firebase-sdk";
      return;
    } catch (err) {
      console.warn("SDK gagal dimuat, beralih ke mode REST:", err);
    }
  }

  // Fallback REST Polling (cukup butuh databaseURL saja)
  state.mode = "firebase-rest";
  setConnectionStatus("status-demo", "Menghubungkan REST Firebase...");

  const fetchRest = async () => {
    try {
      const historyUrl = `${dbUrl}/${paths.history}.json?orderBy="$key"&limitToLast=${MAX_TABLE_ROWS}`;
      const latestUrl = `${dbUrl}/${paths.latest}.json`;

      const [histRes, latestRes] = await Promise.all([fetch(historyUrl), fetch(latestUrl)]);
      if (!histRes.ok && !latestRes.ok) {
        throw new Error(`HTTP ${histRes.status}`);
      }

      if (histRes.ok) {
        const histData = await histRes.json();
        if (histData && typeof histData === "object") {
          state.records = Object.entries(histData)
            .map(([k, v]) => normalizeRecord(v, k))
            .filter(Boolean)
            .sort((a, b) => a.timestamp - b.timestamp);
        }
      }

      if (latestRes.ok) {
        const latestData = await latestRes.json();
        const rec = normalizeRecord(latestData, `latest-${Date.now()}`);
        if (rec) pushUniqueRecord(rec);
      }

      setConnectionStatus("status-live", "Firebase REST Aktif");
      renderDashboard();
    } catch (err) {
      console.error("REST fetch error:", err);
      setConnectionStatus("status-error", "Gagal terhubung ke Firebase");
    }
  };

  await fetchRest();
  state.restTimer = setInterval(fetchRest, 5000);
}

// =========================================================
// EXPORT CSV
// =========================================================

function formatCsvTimestamp(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  const tanggal = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const jam = `${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
  return { tanggal, jam };
}

function exportCsv() {
  if (state.records.length === 0) {
    alert("Belum ada data untuk diunduh.");
    return;
  }

  const sep = (el.csvDelimiter && el.csvDelimiter.value) || ";";
  const headers = ["No", "Tanggal", "Waktu", "Suhu (C)", "Kelembapan (%)", "Cahaya (ADC)", "Cahaya (%)"];
  const headerLine = headers.join(sep);

  const lines = state.records
    .map((r, index) => {
      const { tanggal, jam } = formatCsvTimestamp(r.timestamp);
      const pct = Math.round((r.cahaya / THRESHOLDS.ldrMax) * 100);
      return [
        index + 1,
        tanggal,
        jam,
        r.suhu.toFixed(1),
        r.kelembapan.toFixed(1),
        r.cahaya,
        pct
      ].join(sep);
    })
    .join("\r\n");

  // Baris "sep=" di baris pertama agar Excel otomatis memisah kolom (tidak tergabung)
  const excelSepHint = `sep=${sep}\r\n`;
  const csvContent = `${excelSepHint}${headerLine}\r\n${lines}\r\n`;

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `monitoring_aeroponik_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

// =========================================================
// MODAL & EVENT LISTENERS
// =========================================================

function openModal() {
  const { config, paths } = loadSettings();
  el.cfgDatabaseURL.value = config.databaseURL || "";
  el.cfgApiKey.value = config.apiKey || "";
  el.cfgProjectId.value = config.projectId || "";
  el.cfgAuthDomain.value = config.authDomain || "";
  el.cfgAppId.value = config.appId || "";
  el.cfgLatestPath.value = paths.latest || "aeroponik/terkini";
  el.cfgHistoryPath.value = paths.history || "aeroponik/riwayat";
  el.configModal.classList.remove("hidden");
}

function closeModal() {
  el.configModal.classList.add("hidden");
}

function initEventListeners() {
  el.dismissBannerBtn.addEventListener("click", () => {
    el.demoBanner.classList.add("hidden");
  });

  el.toggleModeBtn.addEventListener("click", () => {
    if (state.mode === "demo") {
      const { config, paths } = loadSettings();
      if (!config.databaseURL) {
        openModal();
      } else {
        connectFirebase(config, paths);
      }
    } else {
      state.records = [];
      startDemoMode();
    }
  });

  el.openConfigBtn.addEventListener("click", openModal);
  el.closeModalBtn.addEventListener("click", closeModal);
  el.cancelModalBtn.addEventListener("click", closeModal);

  el.configModal.addEventListener("click", (e) => {
    if (e.target === el.configModal) closeModal();
  });

  el.resetConfigBtn.addEventListener("click", () => {
    clearSavedSettings();
    closeModal();
    state.records = [];
    startDemoMode();
  });

  el.firebaseConfigForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const config = {
      databaseURL: el.cfgDatabaseURL.value.trim(),
      apiKey: el.cfgApiKey.value.trim(),
      projectId: el.cfgProjectId.value.trim(),
      authDomain: el.cfgAuthDomain.value.trim(),
      appId: el.cfgAppId.value.trim()
    };
    const paths = {
      latest: el.cfgLatestPath.value.trim() || "aeroponik/terkini",
      history: el.cfgHistoryPath.value.trim() || "aeroponik/riwayat"
    };

    saveSettings(config, paths);
    closeModal();
    connectFirebase(config, paths);
  });

  el.tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      el.tabButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.activeChart = btn.dataset.chart;
      renderChart();
    });
  });

  el.exportCsvBtn.addEventListener("click", exportCsv);

  el.clearLocalBtn.addEventListener("click", () => {
    state.records = [];
    renderDashboard();
  });

  window.addEventListener("resize", () => renderChart());
  setupChartTooltip();
}

// =========================================================
// INISIALISASI
// =========================================================

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === "true") resolve();
      else existing.addEventListener("load", () => resolve(), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Gagal memuat ${src}`));
    document.head.appendChild(script);
  });
}

async function loadFirebaseCompatScripts() {
  if (window.firebase && window.firebase.database) return;
  await loadScript("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
  await loadScript("https://www.gstatic.com/firebasejs/10.14.1/firebase-database-compat.js");
}

initEventListeners();
const initial = loadSettings();
if (initial.config.databaseURL) {
  connectFirebase(initial.config, initial.paths);
} else {
  startDemoMode();
}
})();
