import { CONFIG } from "./config.js";

// Plan B: detector que ejecuta el modelo YOLOv8 exportado a ONNX con ONNX Runtime Web (WASM, local en el navegador).
// Salida esperada del modelo: [1, 4+nc, N] con cajas xywh en píxeles del tamaño de entrada y puntajes en [0,1].

function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return ua > 0 ? inter / ua : 0;
}

// Decodifica la salida cruda y aplica NMS. Devuelve cajas en píxeles del tamaño de entrada.
export function decodeYolo(data, nc, n, { minScore, iouThreshold, maxDetections }) {
  const cands = [];
  for (let i = 0; i < n; i++) {
    let best = 0;
    let cls = -1;
    for (let c = 0; c < nc; c++) {
      const s = data[(4 + c) * n + i];
      if (s > best) {
        best = s;
        cls = c;
      }
    }
    if (best < minScore) continue;
    const cx = data[i];
    const cy = data[n + i];
    const w = data[2 * n + i];
    const h = data[3 * n + i];
    cands.push({ classId: cls, score: best, box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2] });
  }
  cands.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const c of cands) {
    if (kept.length >= maxDetections) break;
    if (kept.every((k) => iou(k.box, c.box) < iouThreshold)) kept.push(c);
  }
  return kept;
}

export class OrtDetector {
  constructor(labels) {
    this.labels = labels;
    this.size = CONFIG.inputSize;
    this.session = null;
    this.backendName = "onnx-wasm";
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = this.size;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  async load() {
    ort.env.wasm.numThreads = 1; // evita requerir aislamiento de origen cruzado
    this.session = await ort.InferenceSession.create(CONFIG.onnxUrl, { executionProviders: ["wasm"] });
    // Calentamiento
    const zeros = new ort.Tensor("float32", new Float32Array(3 * this.size * this.size), [1, 3, this.size, this.size]);
    await this.session.run({ [this.session.inputNames[0]]: zeros });
  }

  async detect(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!this.session || !vw || !vh) return [];
    const S = this.size;
    const scale = Math.min(S / vw, S / vh);
    const nw = Math.round(vw * scale);
    const nh = Math.round(vh * scale);
    const padX = Math.floor((S - nw) / 2);
    const padY = Math.floor((S - nh) / 2);

    this.ctx.fillStyle = "rgb(114,114,114)";
    this.ctx.fillRect(0, 0, S, S);
    this.ctx.drawImage(video, padX, padY, nw, nh);
    const px = this.ctx.getImageData(0, 0, S, S).data;

    const plane = S * S;
    const input = new Float32Array(3 * plane);
    for (let i = 0, j = 0; i < plane; i++, j += 4) {
      input[i] = px[j] / 255;
      input[plane + i] = px[j + 1] / 255;
      input[2 * plane + i] = px[j + 2] / 255;
    }
    const out = await this.session.run({
      [this.session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, S, S]),
    });
    const t = out[this.session.outputNames[0]];
    const [, rows, n] = t.dims;
    const dets = decodeYolo(t.data, rows - 4, n, {
      minScore: CONFIG.minCandidateScore,
      iouThreshold: CONFIG.iouThreshold,
      maxDetections: CONFIG.maxDetections,
    });
    const clamp = (v) => Math.min(1, Math.max(0, v));
    return dets.map((d) => ({
      classId: d.classId,
      score: d.score,
      box: [
        clamp((d.box[0] - padX) / scale / vw),
        clamp((d.box[1] - padY) / scale / vh),
        clamp((d.box[2] - padX) / scale / vw),
        clamp((d.box[3] - padY) / scale / vh),
      ],
    }));
  }
}
