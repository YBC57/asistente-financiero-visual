# Entrenamiento del modelo

Este paso es el que **falta para que la app detecte dinero real**: el repositorio incluye todo el código de la aplicación, pero el modelo (`model/model.json` + archivos `.bin`) lo generan ustedes con su propio dataset.

## 1. Dataset

1. Busquen datasets públicos de moneda mexicana (Roboflow Universe, Kaggle) y revisen su licencia antes de usarlos.
2. Capturen un dataset propio. Variedad mínima recomendada para cada denominación:
   - Fondos distintos (mesa clara, oscura, madera, tela, mano).
   - Luz natural, focos cálidos y fríos, sombras.
   - Billetes doblados, arrugados, parcialmente tapados; anverso y reverso.
   - Monedas nuevas, desgastadas y brillantes; varias monedas juntas.
   - Escenas mixtas (varios billetes y monedas en el mismo cuadro).
3. Etiqueten con cuadros ajustados (Roboflow, CVAT o LabelImg) usando **las 11 clases de `data.yaml`**, en ese orden. Anverso y reverso van en la misma clase: la persona necesita la denominación, no el lado.
4. Cuiden el balance: una clase con pocas imágenes será la que más falle. Apunten a cantidades similares por clase.
5. Dividan en `train` / `val` / `test` (por ejemplo 70/20/10) **separando por sesión de captura**, no por foto, para no inflar las métricas con fotos casi idénticas.

Estructura esperada:

```
training/dataset/
  images/{train,val,test}/*.jpg
  labels/{train,val,test}/*.txt   # formato YOLO: clase cx cy w h (normalizados)
```

## 2. Entrenar, evaluar y exportar

```bash
pip install ultralytics tensorflowjs
cd training
python train.py
```

Genera `metrics.json` (precision, recall, mAP@50, mAP@50-95 y mAP por clase) y la carpeta `runs/billetes/weights/best_web_model/`.

## 3. Instalar el modelo en la app

Copien **todo el contenido** de `best_web_model/` (`model.json` y los `group*-shard*.bin`) a `../model/`. No cambien `labels.json`: su orden debe coincidir con `data.yaml`.

Pruebas rápidas: `npm run serve` y abran `http://localhost:8000`.

## Notas para el documento técnico

- **Por qué YOLOv8n:** buen equilibrio entre precisión y velocidad; el formato de salida es simple de decodificar en el navegador. Compárenlo con EfficientDet-Lite o SSD MobileNet y reporten el trade-off (mAP vs. FPS vs. tamaño).
- **Por qué sin volteo horizontal:** el volteo crea imágenes que no existen en la realidad y puede confundir denominaciones.
- **Qué reportar:** mAP por clase, matriz de confusión (revisen en especial billete $20 vs. moneda $20 y billetes de colores parecidos), FPS en el celular real que usarán y tamaño del modelo.
- Si el celular va lento, prueben `imgsz=416` en `train.py` y `inputSize: 416` en `js/config.js` (deben coincidir).
