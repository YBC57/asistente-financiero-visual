// Pruebas de la lógica de lectura (sin cámara ni modelo). Ejecutar: npm test
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { StableCounter } from "../js/tracker.js";
import { Reader } from "../js/reader.js";
import { CONFIG } from "../js/config.js";

const labels = JSON.parse(await readFile(new URL("../model/labels.json", import.meta.url), "utf8"));

function setup() {
  let t = 0;
  const said = [];
  const announcer = { speak: (text, o) => said.push({ text, priority: o?.priority || "normal" }) };
  const counter = new StableCounter(CONFIG.smoothing);
  const reader = new Reader({ labels, announcer });
  reader.reset(0);
  // ids: 2 = billete 100, 4 = billete 500, 8 = moneda 5, 9 = moneda 10
  function feed(ids, ms, score = 0.9, box = [0.4, 0.4, 0.5, 0.5]) {
    for (let i = 0; i < Math.round(ms / 100); i++) {
      t += 100;
      const dets = ids.map((classId) => ({ classId, score, box }));
      counter.push(dets.filter((d) => d.score >= CONFIG.confidentScore));
      reader.update({ stable: counter.stable(), detections: dets, now: t });
    }
  }
  return { said, feed, reader };
}

// 1. Modo individual: anuncia solo lo nuevo, una vez.
{
  const { said, feed } = setup();
  feed([9], 1500);
  assert.deepEqual(said.map((s) => s.text), ["una moneda de 10 pesos"]);
  feed([9], 3000); // misma escena: no repite
  assert.equal(said.length, 1);
  feed([9, 2], 1500);
  assert.equal(said.at(-1).text, "un billete de 100 pesos");
  feed([9, 2, 2], 1500);
  assert.equal(said.at(-1).text, "otro billete de 100 pesos");
  console.log("ok  individual: anuncia solo lo nuevo");
}

// 2. Si el dinero sale y vuelve a entrar, se anuncia de nuevo.
{
  const { said, feed } = setup();
  feed([9], 1500);
  feed([], 1500);
  feed([9], 1500);
  assert.equal(said.length, 2);
  console.log("ok  reaparición: vuelve a anunciar");
}

// 3. Un cuadro aislado (ruido) no genera anuncio.
{
  const { said, feed } = setup();
  feed([], 1000);
  feed([9], 100);
  feed([], 1500);
  assert.equal(said.length, 0);
  console.log("ok  suavizado: ignora detecciones de un solo cuadro");
}

// 4. Modo suma.
{
  const { said, feed, reader } = setup();
  reader.setMode("sum");
  feed([9, 2], 1500);
  assert.match(said.at(-1).text, /Total: 110 pesos, 2 elementos/);
  feed([9, 2], 3000);
  assert.equal(said.length, 1);
  feed([9, 2, 4], 1500);
  assert.match(said.at(-1).text, /Total: 610 pesos, 3 elementos/);
  console.log("ok  suma: total correcto y sin repeticiones");
}

// 5. Repetir lectura bajo demanda.
{
  const { said, feed, reader } = setup();
  feed([8, 8, 2], 1500);
  reader.repeat();
  const last = said.at(-1);
  assert.equal(last.priority, "high");
  assert.match(last.text, /Total: 110 pesos/);
  console.log("ok  repetir: lectura completa con prioridad alta");
}

// 6. Avisos sin detecciones: espaciados con retroceso para no saturar.
{
  const { said, feed } = setup();
  feed([], 60000);
  const hints = said.filter((s) => s.text.startsWith("No detecto"));
  assert.ok(hints.length >= 2 && hints.length <= 4, `avisos inesperados: ${hints.length}`);
  console.log(`ok  avisos de escena vacía: ${hints.length} en 60 s (retroceso exponencial)`);
}

// 7. Baja confianza: se trata como alerta, no como lectura.
{
  const { said, feed } = setup();
  feed([9], 10000, 0.35);
  const alerts = said.filter((s) => s.priority === "alert");
  assert.ok(alerts.length >= 1);
  assert.ok(!said.some((s) => s.text.includes("moneda de 10")));
  console.log("ok  baja confianza: alerta y nunca se anuncia una denominación dudosa");
}

// 8. Pista de distancia: demasiado cerca.
{
  const { said, feed } = setup();
  feed([2], 3000, 0.9, [0.02, 0.02, 0.98, 0.98]);
  assert.ok(said.some((s) => s.text.startsWith("Aleja")));
  console.log("ok  distancia: pide alejar cuando el cuadro llena el encuadre");
}

console.log("\nTodas las pruebas pasaron.");
