from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import joblib
import pandas as pd

app = FastAPI(
    title="API Prediksi Banjir (3 Kelas)",
    description="API untuk memprediksi status banjir (Aman, Siaga, Bahaya) berdasarkan tinggi air dan curah hujan.",
    version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MODEL_PATH = "flood_model_3kelas.pkl"
try:
    model = joblib.load(MODEL_PATH)
except Exception as e:
    raise RuntimeError(f"Gagal memuat model dari {MODEL_PATH}: {e}")

class SensorInput(BaseModel):
    tinggi_air_cm: float = Field(..., example=150.0)
    curah_hujan_mm: float = Field(..., example=45.5)

# Penyimpanan pembacaan terbaru dari Wokwi
latest_reading = {
    "status_banjir": "Aman",
    "input_diterima": {
        "tinggi_air_cm": 150.0,
        "tinggi_air_meter": 1.5,
        "curah_hujan_mm": 20.0
    },
    "probabilitas_persen": {"Aman": 99.0, "Siaga": 1.0, "Bahaya": 0.0},
    "sumber": "Default"
}

def jalankan_prediksi(tinggi_air_cm: float, curah_hujan_mm: float):
    water_level_m = tinggi_air_cm / 100.0
    input_df = pd.DataFrame([{
        "Water Level (m)": water_level_m,
        "Rainfall (mm)": curah_hujan_mm
    }])

    prediksi_status = str(model.predict(input_df)[0])
    probabilitas = model.predict_proba(input_df)[0]
    kelas_model = model.classes_
    detail_probabilitas = {
        str(kelas): round(float(prob) * 100, 2)
        for kelas, prob in zip(kelas_model, probabilitas)
    }

    return {
        "status_banjir": prediksi_status,
        "input_diterima": {
            "tinggi_air_cm": round(tinggi_air_cm, 1),
            "tinggi_air_meter": round(water_level_m, 2),
            "curah_hujan_mm": round(curah_hujan_mm, 1)
        },
        "probabilitas_persen": detail_probabilitas
    }

@app.get("/")
def root():
    return {"status": "online", "message": "API Prediksi Banjir siap digunakan."}

@app.post("/predict")
def predict_flood(data: SensorInput):
    try:
        return jalankan_prediksi(data.tinggi_air_cm, data.curah_hujan_mm)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Terjadi kesalahan saat prediksi: {str(e)}")

@app.post("/sensor")
def receive_wokwi_sensor(data: SensorInput):
    global latest_reading
    try:
        hasil = jalankan_prediksi(data.tinggi_air_cm, data.curah_hujan_mm)
        hasil["sumber"] = "Wokwi ESP32"
        latest_reading = hasil
        return hasil
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gagal memproses data Wokwi: {str(e)}")

@app.get("/latest")
def get_latest_sensor():
    return latest_reading