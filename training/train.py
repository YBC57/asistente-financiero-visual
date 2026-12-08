"""Entrenamiento, evaluación y exportación a TensorFlow.js (YOLOv8n).

Uso (en Google Colab con GPU o en una máquina local):
    pip install ultralytics tensorflowjs
    python train.py

Salidas:
    runs/billetes/weights/best.pt   -> pesos entrenados
    metrics.json                    -> métricas globales y por clase (para el documento)
    runs/billetes/weights/best_web_model/  -> model.json + shards .bin (copiar a ../model/)
"""
import json
from pathlib import Path

from ultralytics import YOLO

IMG_SIZE = 640
EPOCHS = 100

model = YOLO("yolov8n.pt")  # nano: el más ligero, pensado para correr en el navegador

model.train(
    data="data.yaml",
    imgsz=IMG_SIZE,
    epochs=EPOCHS,
    batch=16,
    patience=20,
    project="runs",
    name="billetes",
    # Aumentos pensados para dinero en condiciones reales:
    hsv_h=0.015,
    hsv_s=0.6,
    hsv_v=0.5,   # variaciones fuertes de iluminación
    degrees=20,  # billetes en cualquier orientación
    translate=0.1,
    scale=0.5,
    perspective=0.0005,
    fliplr=0.0,  # NO voltear: el texto y los rostros espejados no existen en la vida real
    flipud=0.0,
    mosaic=1.0,
    mixup=0.1,
)

best = Path("runs/billetes/weights/best.pt")
best_model = YOLO(str(best))

# Evaluación sobre el conjunto de validación
m = best_model.val(data="data.yaml", imgsz=IMG_SIZE)
names = best_model.names
report = {
    "precision": float(m.box.mp),
    "recall": float(m.box.mr),
    "mAP50": float(m.box.map50),
    "mAP50_95": float(m.box.map),
    "por_clase_mAP50_95": {names[i]: float(v) for i, v in enumerate(m.box.maps)},
}
Path("metrics.json").write_text(json.dumps(report, indent=2, ensure_ascii=False))
print(json.dumps(report, indent=2, ensure_ascii=False))

# Exportación a TensorFlow.js (model.json + pesos). Copiar el contenido de la carpeta resultante a ../model/
best_model.export(format="tfjs", imgsz=IMG_SIZE)
# Para el entregable móvil o para comparar tamaño/latencia:
# best_model.export(format="tflite", imgsz=IMG_SIZE, int8=True, data="data.yaml")
