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
    tinggi_air_cm: float = Field(..., example=150.0, description="Tinggi muka air dalam satuan sentimeter (cm)")
    curah_hujan_mm: float = Field(..., example=45.5, description="Curah hujan dalam satuan milimeter (mm)")

@app.get("/")
def root():
    return {"status": "online", "message": "API Prediksi Banjir siap digunakan."}

@app.post("/predict")
def predict_flood(data: SensorInput):
    try:
        water_level_m = data.tinggi_air_cm / 100.0
        rainfall_mm = data.curah_hujan_mm

        input_df = pd.DataFrame([{
            "Water Level (m)": water_level_m,
            "Rainfall (mm)": rainfall_mm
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
                "tinggi_air_cm": data.tinggi_air_cm,
                "tinggi_air_meter": water_level_m,
                "curah_hujan_mm": rainfall_mm
            },
            "probabilitas_persen": detail_probabilitas
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Terjadi kesalahan saat prediksi: {str(e)}")