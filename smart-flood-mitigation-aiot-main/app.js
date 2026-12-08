const DEFAULT_API_URL = "http://127.0.0.1:8000/predict";
const STORAGE_API_URL_KEY = "flood_dashboard_ngrok_predict_url";
const MAX_CHART_POINTS = 25;
const MAX_LOG_ROWS = 10;
const POLLING_INTERVAL_MS = 2000;

const modeSimulasiBtn = document.getElementById("modeSimulasi");
const modeApiBtn = document.getElementById("modeApi");
const apiConfigPanel = document.getElementById("apiConfigPanel");
const apiUrlInput = document.getElementById("apiUrlInput");
const btnTestApi = document.getElementById("btnTestApi");
const apiStatusBadge = document.getElementById("apiStatusBadge");
const apiMessageBadge = document.getElementById("apiMessageBadge");

const sliderTinggiAir = document.getElementById("sliderTinggiAir");
const sliderCurahHujan = document.getElementById("sliderCurahHujan");
const valSliderAir = document.getElementById("valSliderAir");
const valSliderHujan = document.getElementById("valSliderHujan");

const btnClearLog = document.getElementById("btnClearLog");

const statusBanner = document.getElementById("statusBanner");
const statusTitle = document.getElementById("statusTitle");
const statusDesc = document.getElementById("statusDesc");
const statusSourceLabel = document.getElementById("statusSourceLabel");

const kpiTinggiAir = document.getElementById("kpiTinggiAir");
const kpiTinggiAirMeter = document.getElementById("kpiTinggiAirMeter");
const kpiCurahHujan = document.getElementById("kpiCurahHujan");
const kpiSkor = document.getElementById("kpiSkor");
const kpiStatus = document.getElementById("kpiStatus");

const indHijau = document.getElementById("indHijau");
const indKuning = document.getElementById("indKuning");
const indMerah = document.getElementById("indMerah");
const indBuzzer = document.getElementById("indBuzzer");
const buzzerText = document.getElementById("buzzerText");
const actuatorSummary = document.getElementById("actuatorSummary");

const logTableBody = document.getElementById("logTableBody");

let apiModeActive = false;
let pollingTimer = null;
let totalLogCounter = 0;
const logs = [];

const chartCanvas = document.getElementById("floodChart");
let floodChart = null;

if (chartCanvas && typeof Chart !== "undefined") {
  const chartCtx = chartCanvas.getContext("2d");
  floodChart = new Chart(chartCtx, {
    type: "line",
    data: {
      labels: [],
      datasets: [
        {
          label: "Tinggi Air (cm)",
          data: [],
          borderColor: "#0369a1",
          backgroundColor: "rgba(3, 105, 161, 0.14)",
          borderWidth: 2.5,
          tension: 0.35,
          fill: true,
          pointRadius: 3,
        },
        {
          label: "Curah Hujan (mm/jam)",
          data: [],
          borderColor: "#38bdf8",
          backgroundColor: "rgba(56, 189, 248, 0.14)",
          borderWidth: 2.5,
          tension: 0.35,
          fill: true,
          pointRadius: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          labels: { color: "#0f172a", usePointStyle: true },
        },
      },
      scales: {
        x: {
          ticks: { color: "#475569", maxTicksLimit: 8 },
          grid: { color: "rgba(14, 165, 233, 0.12)" },
        },
        y: {
          beginAtZero: true,
          min: 0,
          max: 300,
          ticks: { color: "#475569", stepSize: 25 },
          grid: { color: "rgba(14, 165, 233, 0.14)" },
        },
      },
    },
  });
}

function normalisasiStatus(rawStatus) {
  if (!rawStatus) return "Aman";
  const cleaned = String(rawStatus).trim().toLowerCase();
  if (cleaned.includes("bahaya")) return "Bahaya";
  if (cleaned.includes("siaga")) return "Siaga";
  return "Aman";
}

// Kalkulasi lokal sesuai skala model (0-300 cm, 0-100 mm/jam):
// - Skenario 1: 50 cm, 10 mm/jam -> Aman
// - Skenario 2: 150 cm, 45 mm/jam -> Siaga
// - Skenario 3: 250 cm, 85 mm/jam -> Bahaya
function hitungSkorLokal(tinggiAirCm, curahHujanMm) {
  const airCm = Number(tinggiAirCm);
  const hujanMm = Number(curahHujanMm);
  const skorMentah = 0.6 * (airCm / 300.0) + 0.4 * (hujanMm / 100.0);
  const skor = Math.round(skorMentah * 100);

  let status = "Aman";
  if (skorMentah >= 0.65) {
    status = "Bahaya";
  } else if (skorMentah >= 0.40) {
    status = "Siaga";
  } else {
    status = "Aman";
  }

  return { skor, status };
}

function setApiBadge(connected, labelText, detailText = "") {
  if (apiStatusBadge) {
    apiStatusBadge.textContent = labelText;
    apiStatusBadge.classList.toggle("connected", connected);
    apiStatusBadge.classList.toggle("offline", !connected);
  }
  if (apiMessageBadge && detailText) {
    apiMessageBadge.textContent = detailText;
  }
}

function hentikanPollingApi() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
}

function tanganiUrlMati(pesanDetail = "Pastikan server FastAPI aktif lalu klik Kirim") {
  apiModeActive = false;
  hentikanPollingApi();
  localStorage.removeItem(STORAGE_API_URL_KEY);
  setApiBadge(false, "Terputus", pesanDetail);
}

function ekstrakSkorDariPayload(payload) {
  if (payload && typeof payload.skor === "number" && !Number.isNaN(payload.skor)) {
    return Math.round(payload.skor);
  }
  if (payload && payload.probabilitas_persen && typeof payload.probabilitas_persen === "object") {
    const probs = Object.values(payload.probabilitas_persen)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    if (probs.length > 0) {
      return Math.round(Math.max(...probs));
    }
  }
  return null;
}

// Mode API: 100% murni memakai nilai yang dikembalikan API tanpa membuat data sendiri
async function kirimKeApi(endpoint, tinggiAirCm, curahHujanMm) {
  const targetUrl = (endpoint || "").trim();
  if (!targetUrl) throw new Error("URL endpoint API kosong");

  const response = await fetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "true",
    },
    body: JSON.stringify({
      tinggi_air_cm: Number(tinggiAirCm),
      curah_hujan_mm: Number(curahHujanMm),
    }),
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();

  const inputDiterima = payload.input_diterima || {};
  const rawAir = inputDiterima.tinggi_air_cm ?? payload.tinggi_air_cm;
  const rawHujan = inputDiterima.curah_hujan_mm ?? payload.curah_hujan_mm;

  const airCm = rawAir !== undefined && rawAir !== null && !Number.isNaN(Number(rawAir))
    ? Number(rawAir)
    : null;
  const hujanMm = rawHujan !== undefined && rawHujan !== null && !Number.isNaN(Number(rawHujan))
    ? Number(rawHujan)
    : null;

  return {
    airCm,
    hujanMm,
    status: payload.status_banjir ? normalisasiStatus(payload.status_banjir) : null,
    skor: ekstrakSkorDariPayload(payload),
    sumber: payload.sumber || "API /predict",
  };
}

async function ambilDataLatestDariApi(endpoint) {
  const baseUrl = (endpoint || "").trim().replace(/\/(predict|latest)\/?$/, "");
  if (!baseUrl) throw new Error("Base URL kosong");

  const response = await fetch(`${baseUrl}/latest`, {
    headers: { "ngrok-skip-browser-warning": "true" },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const payload = await response.json();
  const inputDiterima = payload.input_diterima || {};
  const rawAir = inputDiterima.tinggi_air_cm ?? payload.tinggi_air_cm;
  const rawHujan = inputDiterima.curah_hujan_mm ?? payload.curah_hujan_mm;

  const airCm = rawAir !== undefined && rawAir !== null && !Number.isNaN(Number(rawAir))
    ? Number(rawAir)
    : null;
  const hujanMm = rawHujan !== undefined && rawHujan !== null && !Number.isNaN(Number(rawHujan))
    ? Number(rawHujan)
    : null;

  return {
    airCm,
    hujanMm,
    status: payload.status_banjir ? normalisasiStatus(payload.status_banjir) : null,
    skor: ekstrakSkorDariPayload(payload),
    sumber: payload.sumber || "API /latest",
  };
}

function updateKpiAngka(tinggiAirCm, curahHujanMm) {
  if (kpiTinggiAir) {
    kpiTinggiAir.textContent = tinggiAirCm !== null ? `${tinggiAirCm.toFixed(1)} cm` : "-";
  }
  if (kpiTinggiAirMeter) {
    kpiTinggiAirMeter.textContent = tinggiAirCm !== null ? `${(tinggiAirCm / 100).toFixed(2)} m` : "-";
  }
  if (kpiCurahHujan) {
    kpiCurahHujan.textContent = curahHujanMm !== null ? `${curahHujanMm.toFixed(1)} mm/jam` : "-";
  }
}

function updateTampilanStatus(status, skor, sumberLabel) {
  const normalized = normalisasiStatus(status);

  if (statusBanner) {
    statusBanner.classList.remove("status-aman", "status-siaga", "status-bahaya");
    statusBanner.classList.add(`status-${normalized.toLowerCase()}`);
  }

  if (statusTitle) statusTitle.textContent = `Status: ${normalized}`;
  if (statusSourceLabel) statusSourceLabel.textContent = sumberLabel;

  if (statusDesc) {
    if (normalized === "Bahaya") {
      statusDesc.textContent = "Tinggi muka air atau curah hujan kritis. Waspada banjir & aktifkan sirine.";
    } else if (normalized === "Siaga") {
      statusDesc.textContent = "Kenaikan level air atau hujan terdeteksi. Pantau perkembangan sensor secara berkala.";
    } else {
      statusDesc.textContent = "Kondisi normal. Tinggi air dan curah hujan berada dalam batas aman.";
    }
  }

  if (kpiStatus) {
    kpiStatus.textContent = normalized;
    kpiStatus.className = `kpi-value status-${normalized.toLowerCase()}`;
  }

  if (kpiSkor) {
    kpiSkor.textContent = skor !== null && skor !== undefined ? `${skor}` : "-";
  }

  // Sesuai ketentuan kelas keluaran & aksi sistem:
  // AMAN: LED Hijau Aktif, Buzzer OFF
  // SIAGA: LED Kuning Aktif, Buzzer OFF
  // BAHAYA: LED Merah Aktif, Buzzer ON
  indHijau?.classList.toggle("active", normalized === "Aman");
  indKuning?.classList.toggle("active", normalized === "Siaga");
  indMerah?.classList.toggle("active", normalized === "Bahaya");

  const buzzerAktif = normalized === "Bahaya";
  indBuzzer?.classList.toggle("active", buzzerAktif);

  if (buzzerText) {
    buzzerText.textContent = buzzerAktif ? "ON" : "OFF";
  }

  if (actuatorSummary) {
    if (buzzerAktif) {
      actuatorSummary.textContent = "LED Merah Aktif, Buzzer ON";
    } else if (normalized === "Siaga") {
      actuatorSummary.textContent = "LED Kuning Aktif, Buzzer OFF";
    } else {
      actuatorSummary.textContent = "LED Hijau Aktif, Buzzer OFF";
    }
  }
}

function updateGrafik(waktuLabel, tinggiAirCm, curahHujanMm) {
  if (!floodChart) return;
  if (tinggiAirCm === null && curahHujanMm === null) return;

  floodChart.data.labels.push(waktuLabel);
  floodChart.data.datasets[0].data.push(tinggiAirCm);
  floodChart.data.datasets[1].data.push(curahHujanMm);

  if (floodChart.data.labels.length > MAX_CHART_POINTS) {
    floodChart.data.labels.shift();
    floodChart.data.datasets[0].data.shift();
    floodChart.data.datasets[1].data.shift();
  }

  floodChart.update();
}

function tambahLog(waktuLabel, tinggiAirCm, curahHujanMm, status, sumber) {
  totalLogCounter += 1;

  logs.unshift({
    no: totalLogCounter,
    waktu: waktuLabel,
    airCm: tinggiAirCm,
    hujanMm: curahHujanMm,
    status: status || "-",
    sumber,
  });

  if (logs.length > MAX_LOG_ROWS) {
    logs.pop();
  }

  if (!logTableBody) return;

  logTableBody.innerHTML = logs
    .map(
      (item) => `
      <tr>
        <td>${item.no}</td>
        <td>${item.waktu}</td>
        <td>${item.airCm !== null ? `${Number(item.airCm).toFixed(1)} cm` : "-"}</td>
        <td>${item.hujanMm !== null ? `${Number(item.hujanMm).toFixed(1)} mm/jam` : "-"}</td>
        <td><span class="badge-status badge-${String(item.status).toLowerCase()}">${item.status}</span></td>
        <td>${item.sumber}</td>
      </tr>
    `
    )
    .join("");
}

function terapkanDataApiKeUi(dataApi, waktuLabel) {
  if (dataApi.airCm !== null && sliderTinggiAir) {
    sliderTinggiAir.value = Math.round(dataApi.airCm);
    if (valSliderAir) valSliderAir.textContent = `${Math.round(dataApi.airCm)} cm`;
  }
  if (dataApi.hujanMm !== null && sliderCurahHujan) {
    sliderCurahHujan.value = Math.round(dataApi.hujanMm);
    if (valSliderHujan) valSliderHujan.textContent = `${Math.round(dataApi.hujanMm)} mm/jam`;
  }

  updateKpiAngka(dataApi.airCm, dataApi.hujanMm);
  setApiBadge(true, "Terhubung API", dataApi.status ? `Status: ${dataApi.status}` : "Data API diterima");
  updateTampilanStatus(dataApi.status || "Aman", dataApi.skor, dataApi.sumber);
  updateGrafik(waktuLabel, dataApi.airCm, dataApi.hujanMm);
  tambahLog(waktuLabel, dataApi.airCm, dataApi.hujanMm, dataApi.status, dataApi.sumber);
}

function mulaiPollingApi() {
  hentikanPollingApi();
  pollingTimer = setInterval(() => {
    if (apiModeActive) {
      prosesPembacaan(true);
    }
  }, POLLING_INTERVAL_MS);
}

async function aktifkanModeApiLewatKirim() {
  const endpoint = apiUrlInput?.value.trim() || "";
  const waktuLabel = new Date().toLocaleTimeString("id-ID", { hour12: false });

  if (btnTestApi) {
    btnTestApi.disabled = true;
    btnTestApi.textContent = "Menghubungkan...";
  }

  try {
    let dataApi = null;
    if (endpoint.toLowerCase().endsWith("/latest")) {
      dataApi = await ambilDataLatestDariApi(endpoint);
    } else {
      const tinggiAirCm = parseFloat(sliderTinggiAir?.value ?? 50);
      const curahHujanMm = parseFloat(sliderCurahHujan?.value ?? 10);
      dataApi = await kirimKeApi(endpoint, tinggiAirCm, curahHujanMm);
    }

    localStorage.setItem(STORAGE_API_URL_KEY, endpoint);
    apiModeActive = true;
    modeApiBtn?.classList.add("active");
    modeSimulasiBtn?.classList.remove("active");

    terapkanDataApiKeUi(dataApi, waktuLabel);

    if (!endpoint.toLowerCase().endsWith("/predict")) {
      mulaiPollingApi();
    } else {
      hentikanPollingApi();
    }
  } catch (err) {
    tanganiUrlMati(`Gagal terhubung ke API (${err.message})`);
  } finally {
    if (btnTestApi) {
      btnTestApi.disabled = false;
      btnTestApi.textContent = "Kirim";
    }
  }
}

async function prosesPembacaan(fromApiPolling = false) {
  const waktuLabel = new Date().toLocaleTimeString("id-ID", { hour12: false });

  if (apiModeActive) {
    const endpoint = apiUrlInput?.value.trim() || "";
    try {
      const dataApi = fromApiPolling
        ? await ambilDataLatestDariApi(endpoint)
        : await kirimKeApi(
            endpoint,
            parseFloat(sliderTinggiAir?.value ?? 0),
            parseFloat(sliderCurahHujan?.value ?? 0)
          );
      terapkanDataApiKeUi(dataApi, waktuLabel);
      return;
    } catch (err) {
      tanganiUrlMati(`Koneksi API terputus (${err.message})`);
      return;
    }
  }

  const tinggiAirCm = parseFloat(sliderTinggiAir?.value ?? 50);
  const curahHujanMm = parseFloat(sliderCurahHujan?.value ?? 10);

  updateKpiAngka(tinggiAirCm, curahHujanMm);
  const lokal = hitungSkorLokal(tinggiAirCm, curahHujanMm);
  updateTampilanStatus(lokal.status, lokal.skor, "Simulasi / Skor Lokal");
  updateGrafik(waktuLabel, tinggiAirCm, curahHujanMm);
  tambahLog(waktuLabel, tinggiAirCm, curahHujanMm, lokal.status, "Simulasi Lokal");
}

function pilihTabSimulasi() {
  apiModeActive = false;
  hentikanPollingApi();
  modeSimulasiBtn?.classList.add("active");
  modeApiBtn?.classList.remove("active");
  apiConfigPanel?.classList.add("hidden");
  setApiBadge(false, "Mode Simulasi", "Menggunakan kalkulasi lokal");
  prosesPembacaan(false);
}

function bukaPanelApi() {
  apiConfigPanel?.classList.remove("hidden");
  if (!apiModeActive) {
    setApiBadge(false, "Belum Terhubung", "Masukkan URL API lalu klik Kirim");
  }
}

modeSimulasiBtn?.addEventListener("click", pilihTabSimulasi);
modeApiBtn?.addEventListener("click", bukaPanelApi);
btnTestApi?.addEventListener("click", aktifkanModeApiLewatKirim);

sliderTinggiAir?.addEventListener("input", () => {
  if (valSliderAir) valSliderAir.textContent = `${sliderTinggiAir.value} cm`;
  if (!apiModeActive) prosesPembacaan(false);
});

sliderTinggiAir?.addEventListener("change", () => {
  if (apiModeActive) prosesPembacaan(false);
});

sliderCurahHujan?.addEventListener("input", () => {
  if (valSliderHujan) valSliderHujan.textContent = `${sliderCurahHujan.value} mm/jam`;
  if (!apiModeActive) prosesPembacaan(false);
});

sliderCurahHujan?.addEventListener("change", () => {
  if (apiModeActive) prosesPembacaan(false);
});

document.querySelectorAll("[data-preset-air]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const air = btn.getAttribute("data-preset-air");
    const hujan = btn.getAttribute("data-preset-hujan");
    if (sliderTinggiAir && air !== null) {
      sliderTinggiAir.value = air;
      if (valSliderAir) valSliderAir.textContent = `${air} cm`;
    }
    if (sliderCurahHujan && hujan !== null) {
      sliderCurahHujan.value = hujan;
      if (valSliderHujan) valSliderHujan.textContent = `${hujan} mm/jam`;
    }
    prosesPembacaan(false);
  });
});

btnClearLog?.addEventListener("click", () => {
  totalLogCounter = 0;
  logs.length = 0;
  if (floodChart) {
    floodChart.data.labels = [];
    floodChart.data.datasets[0].data = [];
    floodChart.data.datasets[1].data = [];
    floodChart.update();
  }
  if (logTableBody) {
    logTableBody.innerHTML = `<tr><td colspan="6" class="empty-row">Belum ada data log.</td></tr>`;
  }
});

const savedApiUrl = localStorage.getItem(STORAGE_API_URL_KEY);
if (apiUrlInput && savedApiUrl) {
  apiUrlInput.value = savedApiUrl;
}
if (valSliderAir && sliderTinggiAir) valSliderAir.textContent = `${sliderTinggiAir.value} cm`;
if (valSliderHujan && sliderCurahHujan) valSliderHujan.textContent = `${sliderCurahHujan.value} mm/jam`;

prosesPembacaan(false);