import { CONFIG } from "./config.js";
import { Detector } from "./detector.js";
import { StableCounter } from "./tracker.js";
import { Reader } from "./reader.js";
import { Announcer } from "./announcer.js";

const $ = (id) => document.getElementById(id);
const el = {
  video: $("video"),
  overlay: $("overlay"),
  stage: $("stage"),
  placeholder: $("placeholder"),
  message: $("message"),
  info: $("info"),
  start: $("btnStart"),
  repeat: $("btnRepeat"),
  mode: $("btnMode"),
  demo: $("btnDemo"),
  rate: $("rate"),
  conf: $("conf"),
  boxes: $("showBoxes"),
  camera: $("camera"),
  capture: $("capture"),
  capClass: $("capClass"),
  capSession: $("capSession"),
  shot: $("btnShot"),
  burst: $("btnBurst"),
  capCount: $("capCount"),
};

let captureMode = false;
let burstTimer = null;
let shots = 0;
const shotCounters = {};

function takeShot() {
  if (!running || !el.video.videoWidth) {
    setMessage("Pulsa Iniciar primero para encender la cámara.");
    return;
  }
  const c = document.createElement("canvas");
  c.width = el.video.videoWidth;
  c.height = el.video.videoHeight;
  c.getContext("2d").drawImage(el.video, 0, 0);
  const cls = el.capClass.value;
  const session = (el.capSession.value || "s1").replace(/[^A-Za-z0-9]/g, "");
  const key = `${cls}__${session}`;
  shotCounters[key] = (shotCounters[key] || 0) + 1;
  const name = `${key}__${String(shotCounters[key]).padStart(3, "0")}.jpg`;
  c.toBlob(
    (blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
    "image/jpeg",
    0.92
  );
  shots += 1;
  el.capCount.textContent = `Fotos guardadas en esta sesión: ${shots} · ${cls}: ${shotCounters[key]}`;
}

function toggleBurst() {
  if (burstTimer) {
    clearInterval(burstTimer);
    burstTimer = null;
    el.burst.textContent = "Ráfaga: apagada";
    el.burst.setAttribute("aria-pressed", "false");
    return;
  }
  burstTimer = setInterval(takeShot, 800);
  el.burst.textContent = "Ráfaga: ENCENDIDA";
  el.burst.setAttribute("aria-pressed", "true");
}

function setupCapture(labels) {
  captureMode = true;
  el.capture.hidden = false;
  for (const l of labels) {
    const o = document.createElement("option");
    o.value = l.name;
    o.textContent = `${l.kind === "billete" ? "Billete" : "Moneda"} de $${l.value}`;
    el.capClass.appendChild(o);
  }
  el.shot.disabled = false;
  el.burst.disabled = false;
  el.shot.addEventListener("click", takeShot);
  el.burst.addEventListener("click", toggleBurst);
  el.capClass.addEventListener("change", () => {
    if (burstTimer) toggleBurst();
  });
}

const SETTINGS_KEY = "afv-settings-v1";
const DEMO_SCRIPT = [[9], [2], [2, 9], [2, 9, 8], [], [4], [4, 4]]; // ids de model/labels.json
const DEMO_STEP_MS = 5000;

let labelsById = new Map();
let detector = null;
let announcer, reader, counter;
let running = false;
let simulating = false;
let stream = null;
let cameraId = ""; // deviceId elegido por el usuario ("" = predeterminada)
let wakeLock = null;
let simTimer = null;
let errors = 0;
let fps = 0;
let lastInfoAt = 0;

function setMessage(text) {
  el.message.textContent = text;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.appendChild(s);
  });
}

// Prefiere TensorFlow.js local (funciona sin internet); usa el CDN solo como respaldo.
async function loadTF() {
  if (window.tf) return;
  try {
    await loadScript(CONFIG.tfLocal);
  } catch {
    /* se intenta el CDN */
  }
  if (!window.tf) await loadScript(CONFIG.tfCdn);
  if (!window.tf) throw new Error("TensorFlow.js no disponible");
}

// Primero TensorFlow.js (model/model.json). Si no está, plan B: modelo ONNX con ONNX Runtime Web (model/best.onnx).
async function loadDetector(labels) {
  try {
    await loadTF();
    const d = new Detector(labels);
    await d.load();
    return d;
  } catch (e) {
    console.warn("Modelo TensorFlow.js no disponible, se prueba ONNX:", e);
  }
  await loadScript(CONFIG.ortCdn);
  const { OrtDetector } = await import("./detector_ort.js");
  const d = new OrtDetector(labels);
  await d.load();
  return d;
}

function restoreSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    if (s.rate) el.rate.value = s.rate;
    if (s.conf) el.conf.value = s.conf;
    if (typeof s.boxes === "boolean") el.boxes.checked = s.boxes;
    if (s.camera) cameraId = s.camera;
  } catch {
    /* sin almacenamiento */
  }
  CONFIG.confidentScore = parseFloat(el.conf.value);
  CONFIG.speech.rate = parseFloat(el.rate.value);
}

function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ rate: el.rate.value, conf: el.conf.value, boxes: el.boxes.checked, camera: cameraId })
    );
  } catch {
    /* sin almacenamiento */
  }
}

function setUi(active) {
  el.start.textContent = active ? "Detener" : "Iniciar";
  el.start.setAttribute("aria-pressed", String(active));
  el.repeat.disabled = !active;
  el.placeholder.hidden = active;
  el.demo.textContent = simulating ? "Detener simulación" : "Simular";
}

async function acquireWakeLock() {
  try {
    wakeLock = (await navigator.wakeLock?.request("screen")) || null;
  } catch {
    wakeLock = null;
  }
}

// Abre la cámara elegida; si ya no existe (p. ej. se desconectó la USB), cae a la predeterminada.
async function openStream() {
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
  const withDevice = { ...size, deviceId: { exact: cameraId } };
  const byFacing = { ...size, facingMode: { ideal: "environment" } };
  if (cameraId) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: withDevice, audio: false });
    } catch (err) {
      if (err.name !== "OverconstrainedError" && err.name !== "NotFoundError") throw err;
      cameraId = "";
      saveSettings();
    }
  }
  return navigator.mediaDevices.getUserMedia({ video: byFacing, audio: false });
}

// Las etiquetas de las cámaras solo están disponibles después de conceder el permiso.
async function listCameras() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const current = stream?.getVideoTracks()[0]?.getSettings().deviceId;
    el.camera.innerHTML = "";
    devs.forEach((d, i) => {
      const o = document.createElement("option");
      o.value = d.deviceId;
      o.textContent = d.label || `Cámara ${i + 1}`;
      el.camera.appendChild(o);
    });
    if (current) el.camera.value = current;
  } catch {
    /* sin lista de cámaras */
  }
}

async function start() {
  if (running) return;
  // La voz se activa dentro del gesto del usuario (requisito de iOS/Safari).
  announcer.speak("Iniciando cámara.", { priority: "high" });
  try {
    stream = await openStream();
    await listCameras();
  } catch (err) {
    const denied = err && err.name === "NotAllowedError";
    announcer.speak(
      denied ? "Permiso de cámara denegado. Actívalo en los ajustes del navegador." : "No se pudo abrir la cámara.",
      { priority: "alert" }
    );
    return;
  }
  el.video.srcObject = stream;
  await el.video.play();
  if (!el.video.videoWidth) await new Promise((res) => (el.video.onloadedmetadata = res));
  el.stage.style.aspectRatio = `${el.video.videoWidth} / ${el.video.videoHeight}`;

  counter.reset();
  reader.reset();
  errors = 0;
  running = true;
  setUi(true);
  acquireWakeLock();
  announcer.speak(
    detector
      ? `Cámara lista. Modo ${reader.mode === "sum" ? "suma" : "individual"}.`
      : "Cámara lista. Sin modelo, solo vista previa.",
    { priority: "high" }
  );
  loop();
}

function stop() {
  running = false;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  el.video.srcObject = null;
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
  el.overlay.getContext("2d").clearRect(0, 0, el.overlay.width, el.overlay.height);
  setUi(false);
}

async function loop() {
  if (!running) return;
  const t0 = performance.now();
  try {
    // Sin modelo cargado solo hay vista previa de la cámara (útil para probar cámara y selector).
    const dets = detector ? await detector.detect(el.video) : null;
    errors = 0;
    if (dets) handle(dets);
  } catch (err) {
    console.error(err);
    errors += 1;
    if (errors >= 5) {
      announcer.speak("Error en el reconocimiento. Detengo la cámara.", { priority: "alert" });
      stop();
      return;
    }
  }
  const dt = performance.now() - t0;
  fps = fps ? fps * 0.9 + (1000 / dt) * 0.1 : 1000 / dt;
  updateInfo();
  requestAnimationFrame(loop);
}

function handle(dets) {
  const confident = dets.filter((d) => d.score >= CONFIG.confidentScore);
  counter.push(confident);
  reader.update({ stable: counter.stable(), detections: dets });
  draw(dets);
}

function updateInfo() {
  const now = performance.now();
  if (now - lastInfoAt < 1000) return;
  lastInfoAt = now;
  const backend = detector?.backendName || (window.tf ? tf.getBackend() : "-");
  el.info.textContent = `FPS: ${fps.toFixed(1)} · Backend: ${backend} · Procesamiento local`;
}

function shortLabel(l) {
  return `${l.kind === "billete" ? "B" : "M"}$${l.value}`;
}

function draw(dets) {
  const c = el.overlay;
  const w = el.stage.clientWidth;
  const h = el.stage.clientHeight;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  if (!el.boxes.checked) return;
  ctx.lineWidth = 3;
  ctx.font = "bold 14px system-ui, sans-serif";
  for (const d of dets) {
    const l = labelsById.get(d.classId);
    const [x1, y1, x2, y2] = d.box;
    const ok = d.score >= CONFIG.confidentScore;
    const color = ok ? "#00e676" : "#ffca28";
    ctx.strokeStyle = color;
    ctx.strokeRect(x1 * w, y1 * h, (x2 - x1) * w, (y2 - y1) * h);
    const text = `${l ? shortLabel(l) : "?"} ${Math.round(d.score * 100)}%`;
    const tw = ctx.measureText(text).width + 8;
    const ty = Math.max(0, y1 * h - 20);
    ctx.fillStyle = color;
    ctx.fillRect(x1 * w, ty, tw, 20);
    ctx.fillStyle = "#000";
    ctx.fillText(text, x1 * w + 4, ty + 15);
  }
}

// Simulación: alimenta el lector con detecciones falsas para probar la voz sin modelo ni cámara.
function toggleSimulation() {
  if (simulating) {
    clearInterval(simTimer);
    simulating = false;
    counter.reset();
    reader.reset();
    setUi(running);
    setMessage("Simulación detenida.");
    return;
  }
  if (running) stop();
  simulating = true;
  counter.reset();
  reader.reset();
  setUi(false);
  el.demo.textContent = "Detener simulación";
  announcer.speak("Simulación iniciada.", { priority: "high" });
  const t0 = performance.now();
  simTimer = setInterval(() => {
    const step = Math.floor((performance.now() - t0) / DEMO_STEP_MS) % DEMO_SCRIPT.length;
    const dets = DEMO_SCRIPT[step].map((id, i) => ({
      classId: id,
      score: 0.9,
      box: [0.1 + 0.25 * i, 0.3, 0.3 + 0.25 * i, 0.65],
    }));
    handle(dets);
  }, 100);
}

function toggleMode() {
  const next = reader.mode === "individual" ? "sum" : "individual";
  reader.setMode(next);
  el.mode.textContent = next === "sum" ? "Modo: suma" : "Modo: individual";
  el.mode.setAttribute("aria-pressed", String(next === "sum"));
  announcer.speak(next === "sum" ? "Modo suma." : "Modo individual.", { priority: "high" });
}

function wire() {
  el.start.addEventListener("click", () => (running ? stop() : start()));
  el.repeat.addEventListener("click", () => reader.repeat());
  el.mode.addEventListener("click", toggleMode);
  el.demo.addEventListener("click", toggleSimulation);
  el.rate.addEventListener("input", () => {
    announcer.rate = parseFloat(el.rate.value);
    saveSettings();
  });
  el.conf.addEventListener("input", () => {
    CONFIG.confidentScore = parseFloat(el.conf.value);
    saveSettings();
  });
  el.boxes.addEventListener("change", saveSettings);
  el.camera.addEventListener("change", () => {
    cameraId = el.camera.value;
    saveSettings();
    if (running) {
      stop();
      start();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (captureMode && e.code === "Space") {
      e.preventDefault();
      takeShot();
      return;
    }
    if (e.key === "r" || e.key === "R") reader.repeat();
    if (e.key === "m" || e.key === "M") toggleMode();
  });
  // Por privacidad y batería, la cámara se apaga si la app pasa a segundo plano.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && running) stop();
  });
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW:", e));
}

async function init() {
  registerServiceWorker();
  restoreSettings();
  const labels = await (await fetch(CONFIG.labelsUrl)).json();
  labelsById = new Map(labels.map((l) => [l.id, l]));
  announcer = new Announcer({
    lang: CONFIG.speech.lang,
    rate: CONFIG.speech.rate,
    onSpeak: (text) => setMessage(text),
  });
  reader = new Reader({ labels, announcer });
  counter = new StableCounter(CONFIG.smoothing);
  wire();

  if (new URLSearchParams(location.search).has("demo")) el.demo.hidden = false;
  if (new URLSearchParams(location.search).has("captura")) setupCapture(labels);

  try {
    setMessage("Cargando modelo…");
    detector = await loadDetector(labels);
    el.start.disabled = false;
    setMessage("Listo. Pulsa Iniciar y apunta la cámara al dinero.");
  } catch (err) {
    console.error(err);
    el.demo.hidden = false;
    detector = null;
    el.start.disabled = false; // vista previa de cámara sin detección
    setMessage("Modelo no encontrado (model/model.json). Iniciar muestra solo la cámara; Simular prueba la voz.");
  }
}

init();
