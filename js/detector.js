import { CONFIG } from "./config.js";

// Detector de objetos con TensorFlow.js. Espera un modelo YOLOv8 exportado a TF.js
// (salida [1, 4+nc, N] o [1, N, 4+nc], con cajas en formato xywh y puntajes ya en [0,1]).
// Todo el procesamiento ocurre en el dispositivo.
export class Detector {
  constructor(labels) {
    this.labels = labels;
    this.model = null;
    this.size = CONFIG.inputSize;
  }

  async load() {
    const ok = await tf.setBackend("webgl").catch(() => false);
    if (!ok) await tf.setBackend("cpu");
    await tf.ready();
    this.model = await tf.loadGraphModel(CONFIG.modelUrl);
    // Calentamiento: compila los shaders para que el primer cuadro real no se retrase.
    const warm = this.model.predict(tf.zeros([1, this.size, this.size, 3]));
    (Array.isArray(warm) ? warm : [warm]).forEach((t) => t.dispose());
  }

  // Devuelve [{ classId, score, box:[x1,y1,x2,y2] }] con cajas normalizadas (0..1) respecto al cuadro de video.
  async detect(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!this.model || !vw || !vh) return [];

    const S = this.size;
    const scale = Math.min(S / vw, S / vh);
    const nw = Math.round(vw * scale);
    const nh = Math.round(vh * scale);
    const padX = Math.floor((S - nw) / 2);
    const padY = Math.floor((S - nh) / 2);

    const t = tf.tidy(() => {
      const img = tf.cast(tf.browser.fromPixels(video), "float32");
      const resized = tf.image.resizeBilinear(img, [nh, nw]);
      // letterbox con gris 114, igual que el preprocesamiento de entrenamiento de YOLO
      const padded = tf.pad(resized, [[padY, S - nh - padY], [padX, S - nw - padX], [0, 0]], 114);
      const input = padded.div(255).expandDims(0);

      let out = this.model.predict(input);
      if (Array.isArray(out)) out = out[0];
      let pred = out.squeeze([0]);
      if (pred.shape[0] < pred.shape[1]) pred = pred.transpose(); // -> [N, 4+nc]

      const nc = pred.shape[1] - 4;
      const [cx, cy, w, h] = tf.split(pred.slice([0, 0], [-1, 4]), 4, 1);
      const cls = pred.slice([0, 4], [-1, nc]);
      const x1 = cx.sub(w.div(2));
      const y1 = cy.sub(h.div(2));
      const x2 = cx.add(w.div(2));
      const y2 = cy.add(h.div(2));
      return {
        boxes: tf.concat([y1, x1, y2, x2], 1), // formato esperado por NMS: [y1,x1,y2,x2]
        scores: cls.max(1),
        classes: cls.argMax(1),
      };
    });

    try {
      // NMS independiente de la clase: una moneda sobre un billete casi no se solapa (IoU bajo).
      const idx = await tf.image.nonMaxSuppressionAsync(
        t.boxes,
        t.scores,
        CONFIG.maxDetections,
        CONFIG.iouThreshold,
        CONFIG.minCandidateScore
      );
      if (idx.size === 0) {
        idx.dispose();
        return [];
      }
      const bT = tf.gather(t.boxes, idx);
      const sT = tf.gather(t.scores, idx);
      const cT = tf.gather(t.classes, idx);
      const [b, s, c] = await Promise.all([bT.array(), sT.data(), cT.data()]);
      [idx, bT, sT, cT].forEach((x) => x.dispose());

      // Algunas exportaciones entregan coordenadas normalizadas y otras en píxeles del tamaño de entrada.
      let maxAbs = 0;
      for (const r of b) for (const v of r) maxAbs = Math.max(maxAbs, Math.abs(v));
      const k = maxAbs <= 2 ? S : 1;
      const clamp = (v) => Math.min(1, Math.max(0, v));

      return b.map((r, i) => {
        const [y1, x1, y2, x2] = r.map((v) => v * k);
        return {
          classId: c[i],
          score: s[i],
          box: [
            clamp((x1 - padX) / scale / vw),
            clamp((y1 - padY) / scale / vh),
            clamp((x2 - padX) / scale / vw),
            clamp((y2 - padY) / scale / vh),
          ],
        };
      });
    } finally {
      t.boxes.dispose();
      t.scores.dispose();
      t.classes.dispose();
    }
  }
}
