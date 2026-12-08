// Salida auditiva y háptica con prioridades:
//  - normal: se encola (máx. 3 mensajes; si hay más, se descarta el más antiguo)
//  - high:   interrumpe lo que se esté diciendo
//  - alert:  interrumpe + vibración + tono de aviso (errores y lecturas dudosas)
export class Announcer {
  constructor({ lang = "es-MX", rate = 1, onSpeak = null } = {}) {
    this.lang = lang;
    this.rate = rate;
    this.onSpeak = onSpeak;
    this.queue = [];
    this.speaking = false;
    this.current = null;
    this.voice = null;
    this.audioCtx = null;
    this.supported = typeof window !== "undefined" && "speechSynthesis" in window;
    if (this.supported) {
      this.pickVoice();
      window.speechSynthesis.onvoiceschanged = () => this.pickVoice();
    }
  }

  pickVoice() {
    const voices = window.speechSynthesis.getVoices();
    const want = this.lang.toLowerCase();
    const norm = (v) => v.lang.replace("_", "-").toLowerCase();
    this.voice = voices.find((v) => norm(v) === want) || voices.find((v) => norm(v).startsWith("es")) || null;
  }

  speak(text, { priority = "normal" } = {}) {
    if (this.onSpeak) this.onSpeak(text, priority);
    if (priority !== "normal") {
      this.queue.length = 0;
      this.current = null;
      this.speaking = false;
      if (this.supported) window.speechSynthesis.cancel();
    }
    if (priority === "alert") {
      this.vibrate([200, 100, 200]);
      this.beep();
    }
    if (!this.supported) return;
    this.queue.push(text);
    if (this.queue.length > 3) this.queue.shift();
    this.next();
  }

  next() {
    if (this.speaking || this.queue.length === 0) return;
    const u = new SpeechSynthesisUtterance(this.queue.shift());
    u.lang = this.lang;
    u.rate = this.rate;
    if (this.voice) u.voice = this.voice;
    this.speaking = true;
    this.current = u;
    const done = () => {
      if (this.current !== u) return; // ya fue cancelado por un mensaje prioritario
      this.speaking = false;
      this.current = null;
      this.next();
    };
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.speak(u);
  }

  vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch {
      /* no disponible */
    }
  }

  beep() {
    try {
      this.audioCtx = this.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const ctx = this.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } catch {
      /* sin audio */
    }
  }
}
