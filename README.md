# Asistente Financiero Visual

PWA que usa **TensorFlow.js** para reconocer billetes ($20, $50, $100, $200, $500, $1,000) y monedas ($1, $2, $5, $10, $20) mexicanos con la cámara y anunciar su denominación en voz alta. Pensada para personas con discapacidad visual. Proyecto final de Inteligencia Artificial — modalidad **Web / PWA**.

> **Estado:** la aplicación está completa y probada en su lógica de lectura. El **modelo entrenado no está incluido**: se genera con el dataset del equipo siguiendo [`training/README.md`](training/README.md) y se copia a `model/`.

## Cómo funciona

```
Cámara ──► Detector (TF.js, local) ──► StableCounter ──► Reader ──► Announcer
 getUserMedia   YOLOv8n + NMS           suavizado         decide       voz es-MX
                                        temporal          qué y        + vibración
                                                          cuándo       + tono
```

| Módulo | Responsabilidad |
|---|---|
| `js/detector.js` | Preprocesa el cuadro (letterbox 640×640), ejecuta el modelo, aplica NMS y devuelve cajas normalizadas. |
| `js/tracker.js` | Suavizado temporal: un objeto cuenta solo si aparece en ≥3 de los últimos 6 cuadros. Elimina parpadeo y falsos positivos de un cuadro. |
| `js/reader.js` | Modo **individual** (anuncia solo lo nuevo) o **suma** (total acumulado), espera a que la escena se estabilice, avisos con retroceso exponencial y pistas de distancia. |
| `js/announcer.js` | Voz con prioridades `normal` / `high` / `alert`; las alertas interrumpen, vibran y suenan un tono. |
| `js/app.js` | Interfaz, ciclo de video, ajustes, simulación. |
| `sw.js` | Service worker: funciona sin conexión después de la primera carga. |

**Privacidad:** el video nunca sale del dispositivo. La inferencia es local y la cámara se apaga si la app pasa a segundo plano.

### Decisiones de diseño (para el análisis de trade-offs)

- **Una clase por denominación (11 clases), no por lado.** Reduce la confusión y el costo de etiquetado; el usuario necesita el valor, no si es anverso o reverso.
- **Solo se anuncia lo que supera la confianza mínima** (ajustable, 0.5 por defecto). Entre 0.25 y ese umbral el sistema **no adivina**: lanza una alerta de "no estoy seguro". Un monto equivocado es peor que ninguno.
- **Estimación de distancia relativa**, no en centímetros: se usa el tamaño del cuadro frente al encuadre ("aleja" si llena la imagen; "acerca" solo si además la confianza es baja, porque una moneda es pequeña por naturaleza).
- **Control de saturación:** un anuncio por cambio de escena, cola máxima de 3 mensajes, avisos de ayuda cada vez más espaciados y botón **Repetir** para lectura completa bajo demanda.
- **Voz + háptica + tono** solo en alertas críticas (error de cámara, lectura dudosa).

## Ejecutar en local

1. (Recomendado, para uso sin internet) descargar TensorFlow.js:
   ```bash
   curl -L https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js -o vendor/tf.min.js
   ```
   Si no existe, la app lo carga desde el CDN como respaldo.
2. Colocar el modelo exportado (`model.json` + `.bin`) en `model/`.
3. Servir la carpeta:
   ```bash
   npm run serve        # o: python3 -m http.server 8000
   ```
4. Abrir `http://localhost:8000` (la cámara solo funciona en `localhost` o HTTPS).

**Probar sin modelo:** abrir `http://localhost:8000/?demo` y pulsar **Simular** para ensayar voz, modos y avisos con detecciones falsas.

**Pruebas automáticas** de la lógica de lectura: `npm test`.

## Desplegar (URL pública con PWA)

GitHub Pages sirve HTTPS, necesario para cámara y service worker: *Settings → Pages → Deploy from branch → main / root*. Los archivos del modelo (`.bin`) deben subirse al repositorio (cada shard pesa menos de 4 MB). En el celular: abrir la URL y elegir *Agregar a pantalla de inicio*.

## Estructura

```
index.html  manifest.webmanifest  sw.js
css/        estilos accesibles (alto contraste, botones grandes)
js/         config, detector, tracker, reader, announcer, app
model/      labels.json (+ aquí va model.json y los .bin)
vendor/     tf.min.js (opcional, para uso 100% sin conexión)
training/   data.yaml, train.py y guía de dataset/entrenamiento
tests/      pruebas de la lógica de lectura
docs/       protocolo de pruebas con usuarios
```

## Accesibilidad

Botones de al menos 72 px, contraste alto, foco visible, `aria-label` en controles, atajos de teclado (`R` repetir, `M` cambiar modo) y respeto de `prefers-reduced-motion`. El texto en pantalla es para acompañantes; la región de mensajes usa `aria-live="off"` para no duplicar la voz de la app cuando hay un lector de pantalla activo.

## Limitaciones y seguridad

- Es una **herramienta de apoyo**, no un sustituto de verificar montos importantes por otro medio.
- La exactitud depende del dataset: sin ejemplos de una condición (luz tenue, billetes desgastados) el modelo fallará en ella.
- Puede haber confusión entre el billete y la moneda de $20 si el dataset es pobre; revisar la matriz de confusión.
- Realizar pruebas siguiendo [`docs/protocolo-pruebas.md`](docs/protocolo-pruebas.md): entorno controlado, consentimiento informado y sin dinero de alto valor en público.
- Vibración háptica: Android/Chrome. iOS no la soporta en la web.

## Trabajo futuro

Texto y vibración configurables por el usuario, cuantización int8 del modelo, estimación de distancia en cm con tamaños físicos medidos, reconocimiento de billetes de series anteriores, y versión nativa con TFLite.
