import { signature } from "./tracker.js";
import { CONFIG } from "./config.js";

// Decide QUÉ y CUÁNDO anunciar: modo individual (solo lo nuevo) o modo suma (total acumulado).
export class Reader {
  constructor({ labels, announcer }) {
    this.byId = new Map(labels.map((l) => [l.id, l]));
    this.announcer = announcer;
    this.mode = "individual"; // "individual" | "sum"
    this.reset(0);
  }

  reset(now = performance.now()) {
    this.announced = new Map();
    this.current = new Map();
    this.lastSig = "";
    this.sigSince = now;
    this.emptySince = now;
    this.lastHintAt = -Infinity;
    this.hintDelay = CONFIG.speech.hintCooldownMs;
    this.sumSpokenSig = null;
  }

  setMode(mode) {
    this.mode = mode;
    this.announced = new Map();
    this.sumSpokenSig = null;
  }

  describe(id, n, more = false) {
    const l = this.byId.get(id);
    if (!l) return "objeto desconocido";
    const bill = l.kind === "billete";
    const noun = bill ? (n === 1 ? "billete" : "billetes") : n === 1 ? "moneda" : "monedas";
    const pesos = l.value === 1 ? "peso" : "pesos";
    if (n === 1) {
      const qty = more ? (bill ? "otro" : "otra") : bill ? "un" : "una";
      return `${qty} ${noun} de ${l.value} ${pesos}`;
    }
    return `${n} ${noun}${more ? " más" : ""} de ${l.value} ${pesos}`;
  }

  total(map = this.current) {
    let sum = 0;
    for (const [id, n] of map) sum += (this.byId.get(id)?.value || 0) * n;
    return sum;
  }

  count(map = this.current) {
    let c = 0;
    for (const n of map.values()) c += n;
    return c;
  }

  // stable: Map(classId -> n) ya suavizado. detections: todas las candidatas (incluye baja confianza).
  update({ stable, detections = [], now = performance.now() }) {
    this.current = stable;
    const sig = signature(stable);
    if (sig !== this.lastSig) {
      this.lastSig = sig;
      this.sigSince = now;
    }
    const settled = now - this.sigSince >= CONFIG.speech.settleMs;

    if (stable.size === 0) {
      if (settled) {
        this.announced = new Map();
        this.sumSpokenSig = null;
      }
      this.hintWhenEmpty(now, detections);
      return;
    }

    this.emptySince = now;
    this.hintDelay = CONFIG.speech.hintCooldownMs;
    if (!settled) return;

    if (this.mode === "individual") this.readIndividual();
    else this.readSum(sig);
    this.hintDistance(now, detections);
  }

  readIndividual() {
    const phrases = [];
    for (const [id, n] of this.current) {
      const prev = this.announced.get(id) || 0;
      if (n > prev) phrases.push(this.describe(id, n - prev, prev > 0));
    }
    this.announced = new Map(this.current);
    if (phrases.length) this.announcer.speak(phrases.join(", "), { priority: "normal" });
  }

  readSum(sig) {
    if (sig === this.sumSpokenSig) return;
    this.sumSpokenSig = sig;
    const items = this.count();
    this.announcer.speak(`Total: ${this.total()} pesos, ${items} ${items === 1 ? "elemento" : "elementos"}.`, {
      priority: "normal",
    });
  }

  // Lectura completa bajo demanda (botón "Repetir").
  repeat() {
    if (this.current.size === 0) {
      this.announcer.speak("No veo billetes ni monedas.", { priority: "high" });
      return;
    }
    const parts = [...this.current].map(([id, n]) => this.describe(id, n));
    const single = this.current.size === 1 && this.count() === 1;
    const text = single ? `${parts[0]}.` : `${parts.join(", ")}. Total: ${this.total()} pesos.`;
    this.announcer.speak(text, { priority: "high" });
  }

  hintWhenEmpty(now, detections) {
    if (now - this.emptySince < CONFIG.speech.emptyHintMs) return;
    if (now - this.lastHintAt < this.hintDelay) return;
    this.lastHintAt = now;
    this.hintDelay = Math.min(this.hintDelay * 2, CONFIG.speech.hintMaxDelayMs); // evita saturar al usuario
    const uncertain = detections.some((d) => d.score < CONFIG.confidentScore);
    if (uncertain) {
      // Un error de lectura es un riesgo para la persona: se trata como alerta.
      this.announcer.speak("No estoy seguro de lo que veo. Acerca el billete o la moneda y mejora la iluminación.", {
        priority: "alert",
      });
    } else {
      this.announcer.speak("No detecto billetes ni monedas. Apunta la cámara al dinero.", { priority: "normal" });
    }
  }

  // Estimación relativa de distancia con el tamaño del cuadro respecto al encuadre.
  // Una moneda es pequeña por naturaleza, así que "acerca" solo se dice cuando además la confianza es baja.
  hintDistance(now, detections) {
    if (now - this.lastHintAt < CONFIG.speech.hintCooldownMs) return;
    const top = detections
      .filter((d) => d.score >= CONFIG.confidentScore)
      .sort((a, b) => b.score - a.score)[0];
    if (!top) return;
    const [x1, y1, x2, y2] = top.box;
    const size = Math.max(x2 - x1, y2 - y1);
    let msg = null;
    if (size >= CONFIG.distance.tooCloseFraction) msg = "Aleja un poco el dinero de la cámara.";
    else if (top.score < CONFIG.distance.lowScore && size < CONFIG.distance.tooFarFraction)
      msg = "Acerca un poco el dinero a la cámara.";
    if (msg) {
      this.lastHintAt = now;
      this.announcer.speak(msg, { priority: "normal" });
    }
  }
}
