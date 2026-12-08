// Suavizado temporal de detecciones para evitar parpadeo entre cuadros.
export class StableCounter {
  constructor({ window = 6, minVotes = 3 } = {}) {
    this.window = window;
    this.minVotes = minVotes;
    this.frames = [];
  }

  reset() {
    this.frames = [];
  }

  // detections: [{ classId, score, box }]
  push(detections) {
    const counts = new Map();
    for (const d of detections) counts.set(d.classId, (counts.get(d.classId) || 0) + 1);
    this.frames.push(counts);
    if (this.frames.length > this.window) this.frames.shift();
  }

  // Devuelve Map(classId -> cantidad estable): la cantidad que se vio en al menos minVotes cuadros.
  stable() {
    const out = new Map();
    if (this.frames.length < this.minVotes) return out;
    const ids = new Set();
    for (const f of this.frames) for (const k of f.keys()) ids.add(k);
    for (const id of ids) {
      const sorted = this.frames.map((f) => f.get(id) || 0).sort((a, b) => b - a);
      const n = sorted[this.minVotes - 1];
      if (n > 0) out.set(id, n);
    }
    return out;
  }
}

// Firma de una escena, útil para detectar cambios.
export function signature(stableMap) {
  return [...stableMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, v]) => `${k}x${v}`)
    .join("|");
}
