// Configuración central. Los valores se pueden ajustar sin tocar el resto del código.
export const CONFIG = {
  modelUrl: "model/model.json",
  labelsUrl: "model/labels.json",
  inputSize: 640,

  // El detector devuelve todo lo que supere minCandidateScore.
  // Solo lo que supere confidentScore se cuenta y se anuncia; lo demás sirve para avisos de "no estoy seguro".
  minCandidateScore: 0.25,
  confidentScore: 0.5,
  iouThreshold: 0.45,
  maxDetections: 30,

  // Suavizado temporal: un objeto cuenta si aparece en al menos minVotes de los últimos `window` cuadros.
  smoothing: { window: 6, minVotes: 3 },

  speech: {
    lang: "es-MX",
    rate: 1.0,
    settleMs: 700, // la escena debe permanecer estable este tiempo antes de anunciar
    emptyHintMs: 8000, // tiempo sin detecciones antes del primer aviso
    hintCooldownMs: 9000, // separación mínima entre avisos de ayuda (con retroceso exponencial)
    hintMaxDelayMs: 60000,
  },

  // Estimación relativa de distancia a partir del tamaño del cuadro respecto al encuadre.
  distance: { tooCloseFraction: 0.92, tooFarFraction: 0.12, lowScore: 0.65 },

  // Plan B: si no hay modelo TensorFlow.js, se usa el modelo ONNX con ONNX Runtime Web.
  onnxUrl: "model/best.onnx",
  ortCdn: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js",

  tfLocal: "vendor/tf.min.js",
  tfCdn: "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js",
};
