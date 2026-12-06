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

const chartCtx = document.getElementById("floodChart").getContext("2d");
const floodChart = new Chart(chartCtx, {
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
        label: "Curah Hujan (mm)",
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
        max: 800,
        ticks: { color: "#475569", stepSize: 50 },
        grid: { color: "rgba(14, 165, 233, 0.14)" },
      },
    },
  },
});

function normalisasiStatus(rawStatus) {
  if (!rawStatus) return "Aman";
  const cleaned = String(rawStatus).trim().toLowerCase();
  if (cleaned.includes("bahaya")) return "Bahaya";
  if (cleaned.includes("siaga")) return "Siaga";
  return "Aman";
}

function hitungSkorLokal(tinggiAirCm, curahHujanMm) {
  const airMeter = tinggiAirCm / 100;
  const skorAir = Math.min(60, (airMeter / 8) * 60);
  const skorHujan = Math.min(40, (curahHujanMm / 300) * 40);
  const skor = Math.round(skorAir + skorHujan);

  let status = "Aman";
  if (skor >= 65 || tinggiAirCm >= 600 || curahHujanMm >= 220) {
    status = "Bahaya";
  } else if (skor >= 35 || tinggiAirCm >= 350 || curahHujanMm >= 100) {
    status = "Siaga";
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

function tanganiUrlMati() {
  apiModeActive = false;
  hentikanPollingApi();
  localStorage.removeItem(STORAGE_API_URL_KEY);
  setApiBadge(false, "Terputus", "Pastikan server FastAPI aktif lalu klik Kirim");
}

function ekstrakSkorDariPayload(payload) {
  if (payload.probabilitas_persen && typeof payload.probabilitas_persen === "object") {
    const probs = Object.values(payload.probabilitas_persen)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    if (probs.length > 0) {
      return Math.round(Math.max(...probs));
    }
  }
  return null;
}

async function kirimKeApi(endpoint, tinggiAirCm, curahHujanMm) {
  const targetUrl = (endpoint || "").trim();
  if (!targetUrl) throw new Error("URL endpoint API kosong");

  const response = await fetch(targetUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tinggi_air_cm: Number(tinggiAirCm),
      curah_hujan_mm: Number(curahHujanMm),
    }),
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  return {
    status: normalisasiStatus(payload.status_banjir),
    skor: ekstrakSkorDariPayload(payload),
  };
}

async function ambilDataWokwiTerbaru(endpoint) {
  const baseUrl = (endpoint || "").trim().replace(/\/predict\/?$/, "");
  if (!baseUrl) throw new Error("Base URL kosong");

  const response = await fetch(`${baseUrl}/latest`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const payload = await response.json();
  const airCm = Number(payload.input_diterima?.tinggi_air_cm ?? 150);
  const hujanMm = Number(payload.input_diterima?.curah_hujan_mm ?? 20);

  return {
    airCm,
    hujanMm,
    status: normalisasiStatus(payload.status_banjir),
    skor: ekstrakSkorDariPayload(payload),
    sumber: payload.sumber || "Wokwi ESP32",
  };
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

  indHijau?.classList.toggle("active", normalized === "Aman");
  indKuning?.classList.toggle("active", normalized === "Siaga");
  indMerah?.classList.toggle("active", normalized === "Bahaya");

  const buzzerAktif = normalized === "Bahaya";
  const buzzerSingkat = normalized === "Siaga";
  indBuzzer?.classList.toggle("active", buzzerAktif || buzzerSingkat);

  if (buzzerText) {
    if (buzzerAktif) buzzerText.textContent = "Sirine Aktif";
    else if (buzzerSingkat) buzzerText.textContent = "Bunyi Singkat";
    else buzzerText.textContent = "Mati";
  }

  if (actuatorSummary) {
    if (buzzerAktif) actuatorSummary.textContent = "LED Merah menyala & Sirine Buzzer aktif";
    else if (buzzerSingkat) actuatorSummary.textContent = "LED Kuning menyala & Buzzer bunyi singkat";
    else actuatorSummary.textContent = "LED Hijau menyala & Buzzer mati";
  }
}

function updateGrafik(waktuLabel, tinggiAirCm, curahHujanMm) {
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
    status,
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
        <td>${item.airCm.toFixed(1)} cm</td>
        <td>${item.hujanMm.toFixed(1)} mm</td>
        <td><span class="badge-status badge-${item.status.toLowerCase()}">${item.status}</span></td>
        <td>${item.sumber}</td>
      </tr>
    `
    )
    .join("");
}

function mulaiPollingApi() {
  hentikanPollingApi();
  pollingTimer = setInterval(() => {
    if (apiModeActive) {
      prosesPembacaan(true);
    }
  }, POLLING_INTERVAL_MS);
}

function hentikanPollingApi() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
}

async function aktifkanModeApiLewatKirim() {
  const endpoint = apiUrlInput?.value.trim() || DEFAULT_API_URL;
  const waktuLabel = new Date().toLocaleTimeString("id-ID", { hour12: false });

  if (btnTestApi) {
    btnTestApi.disabled = true;
    btnTestApi.textContent = "Menghubungkan...";
  }

  try {
    const dataWokwi = await ambilDataWokwiTerbaru(endpoint);
    localStorage.setItem(STORAGE_API_URL_KEY, endpoint);
    apiModeActive = true;
    modeApiBtn?.classList.add("active");
    modeSimulasiBtn?.classList.remove("active");

    if (sliderTinggiAir) sliderTinggiAir.value = Math.round(dataWokwi.airCm);
    if (sliderCurahHujan) sliderCurahHujan.value = Math.round(dataWokwi.hujanMm);
    if (valSliderAir) valSliderAir.textContent = `${Math.round(dataWokwi.airCm)} cm`;
    if (valSliderHujan) valSliderHujan.textContent = `${Math.round(dataWokwi.hujanMm)} mm`;

    if (kpiTinggiAir) kpiTinggiAir.textContent = `${dataWokwi.airCm.toFixed(1)} cm`;
    if (kpiTinggiAirMeter) kpiTinggiAirMeter.textContent = `${(dataWokwi.airCm / 100).toFixed(2)} m`;
    if (kpiCurahHujan) kpiCurahHujan.textContent = `${dataWokwi.hujanMm.toFixed(1)} mm`;

    setApiBadge(true, "Terhubung (Live Wokwi)", `Status: ${dataWokwi.status}`);
    updateTampilanStatus(dataWokwi.status, dataWokwi.skor, `Live ${dataWokwi.sumber}`);
    updateGrafik(waktuLabel, dataWokwi.airCm, dataWokwi.hujanMm);
    tambahLog(waktuLabel, dataWokwi.airCm, dataWokwi.hujanMm, dataWokwi.status, dataWokwi.sumber);
    mulaiPollingApi();
  } catch (err) {
    tanganiUrlMati();
  } finally {
    if (btnTestApi) {
      btnTestApi.disabled = false;
      btnTestApi.textContent = "Kirim";
    }
  }
}

async function prosesPembacaan(fromApiPolling = false) {
  const waktuLabel = new Date().toLocaleTimeString("id-ID", { hour12: false });

  if (apiModeActive && fromApiPolling) {
    const endpoint = apiUrlInput?.value.trim() || DEFAULT_API_URL;
    try {
      const dataWokwi = await ambilDataWokwiTerbaru(endpoint);

      if (sliderTinggiAir) sliderTinggiAir.value = Math.round(dataWokwi.airCm);
      if (sliderCurahHujan) sliderCurahHujan.value = Math.round(dataWokwi.hujanMm);
      if (valSliderAir) valSliderAir.textContent = `${Math.round(dataWokwi.airCm)} cm`;
      if (valSliderHujan) valSliderHujan.textContent = `${Math.round(dataWokwi.hujanMm)} mm`;

      if (kpiTinggiAir) kpiTinggiAir.textContent = `${dataWokwi.airCm.toFixed(1)} cm`;
      if (kpiTinggiAirMeter) kpiTinggiAirMeter.textContent = `${(dataWokwi.airCm / 100).toFixed(2)} m`;
      if (kpiCurahHujan) kpiCurahHujan.textContent = `${dataWokwi.hujanMm.toFixed(1)} mm`;

      setApiBadge(true, "Terhubung (Live Wokwi)", `Status: ${dataWokwi.status}`);
      updateTampilanStatus(dataWokwi.status, dataWokwi.skor, `Live ${dataWokwi.sumber}`);
      updateGrafik(waktuLabel, dataWokwi.airCm, dataWokwi.hujanMm);
      tambahLog(waktuLabel, dataWokwi.airCm, dataWokwi.hujanMm, dataWokwi.status, dataWokwi.sumber);
      return;
    } catch (err) {
      tanganiUrlMati();
      return;
    }
  }

  const tinggiAirCm = parseFloat(sliderTinggiAir?.value ?? 150);
  const curahHujanMm = parseFloat(sliderCurahHujan?.value ?? 45);

  if (kpiTinggiAir) kpiTinggiAir.textContent = `${tinggiAirCm.toFixed(1)} cm`;
  if (kpiTinggiAirMeter) kpiTinggiAirMeter.textContent = `${(tinggiAirCm / 100).toFixed(2)} m`;
  if (kpiCurahHujan) kpiCurahHujan.textContent = `${curahHujanMm.toFixed(1)} mm`;

  if (apiModeActive) {
    const endpoint = apiUrlInput?.value.trim() || DEFAULT_API_URL;
    try {
      const hasilApi = await kirimKeApi(endpoint, tinggiAirCm, curahHujanMm);
      updateTampilanStatus(hasilApi.status, hasilApi.skor, "Manual API (/predict)");
      updateGrafik(waktuLabel, tinggiAirCm, curahHujanMm);
      tambahLog(waktuLabel, tinggiAirCm, curahHujanMm, hasilApi.status, "Manual /predict");
      return;
    } catch (err) {
      tanganiUrlMati();
    }
  }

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
  setApiBadge(false, "Mode Simulasi", "Statis (menggunakan kalkulasi lokal)");
  prosesPembacaan(false);
}

function bukaPanelApi() {
  apiConfigPanel?.classList.remove("hidden");
  if (!apiModeActive) {
    setApiBadge(false, "Terputus", "Klik Kirim untuk menyambungkan ke Wokwi");
  }
}

modeSimulasiBtn?.addEventListener("click", pilihTabSimulasi);
modeApiBtn?.addEventListener("click", bukaPanelApi);
btnTestApi?.addEventListener("click", aktifkanModeApiLewatKirim);

sliderTinggiAir?.addEventListener("input", () => {
  if (valSliderAir) valSliderAir.textContent = `${sliderTinggiAir.value} cm`;
  prosesPembacaan(false);
});

sliderCurahHujan?.addEventListener("input", () => {
  if (valSliderHujan) valSliderHujan.textContent = `${sliderCurahHujan.value} mm`;
  prosesPembacaan(false);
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
      if (valSliderHujan) valSliderHujan.textContent = `${hujan} mm`;
    }
    prosesPembacaan(false);
  });
});

btnClearLog?.addEventListener("click", () => {
  totalLogCounter = 0;
  logs.length = 0;
  floodChart.data.labels = [];
  floodChart.data.datasets[0].data = [];
  floodChart.data.datasets[1].data = [];
  floodChart.update();
  if (logTableBody) {
    logTableBody.innerHTML = `<tr><td colspan="6" class="empty-row">Belum ada data log.</td></tr>`;
  }
});

if (apiUrlInput) {
  apiUrlInput.value = DEFAULT_API_URL;
}
if (valSliderAir && sliderTinggiAir) valSliderAir.textContent = `${sliderTinggiAir.value} cm`;
if (valSliderHujan && sliderCurahHujan) valSliderHujan.textContent = `${sliderCurahHujan.value} mm`;

prosesPembacaan(false);