// Web Worker da voz: separa a voz da música no aparelho, acha as sílabas e as vogais esticadas e refaz os
// charts com elas (o mesmo caminho do motor do servidor, mas aqui, na hora). Mensagens:
//   entrada: { id, left, right (44,1 kHz), modelUrl }
//   saída:   { type: 'progress', stage, p } … { type: 'done', charts, backend, seconds, vogais } | { type: 'error' }
import { analyze } from '../analyzer';
import { generateChart } from '../generate';
import { mergeMotor, type MotorAnalise } from '../motor';
import { eventosVoz } from './analisar';
import { separarVoz } from './separar';

export const VOZ_MOTOR_VERSAO = 'app1';
const CACHE = 'pulso-modelos-v1';

async function baixarModelo(url: string, onP: (p: number) => void): Promise<ArrayBuffer> {
  // guardado no aparelho: baixa uma vez só (~30 MB)
  try {
    const c = await caches.open(CACHE);
    const hit = await c.match(url);
    if (hit) return await hit.arrayBuffer();
  } catch {
    // sem Cache Storage: baixa sempre
  }
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error('Não foi possível baixar o separador de voz.');
  const total = Number(r.headers.get('content-length')) || 30_000_000;
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onP(Math.min(1, got / total));
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  try {
    const c = await caches.open(CACHE);
    await c.put(url, new Response(buf.slice().buffer, { headers: { 'content-type': 'application/octet-stream' } }));
  } catch {
    // sem espaço: tudo bem, baixa de novo da próxima vez
  }
  return buf.buffer;
}

let paused = false;
let waiters: (() => void)[] = [];
const gate = () => (paused ? new Promise<void>((r) => waiters.push(r)) : Promise.resolve());

self.onmessage = async (e: MessageEvent<{ cmd?: 'pause' | 'resume'; id: string; left: Float32Array; right: Float32Array; modelUrl: string; forceWasm?: boolean }>) => {
  if (e.data.cmd) {
    // partida começou/terminou: a separação espera (não disputa o aparelho com o jogo)
    paused = e.data.cmd === 'pause';
    if (!paused) {
      const w = waiters;
      waiters = [];
      w.forEach((r) => r());
    }
    return;
  }
  const { id, left, right, modelUrl, forceWasm } = e.data;
  const post = (stage: string, p: number) => postMessage({ type: 'progress', stage, p });
  try {
    post('Preparando o separador de voz…', 0.01);
    const model = await baixarModelo(modelUrl, (p) => post('Baixando o separador de voz (uma vez só)…', 0.01 + 0.07 * p));
    post('Ouvindo a música…', 0.08);
    const n = left.length;
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) * 0.5;
    const mix = analyze(mono, 44100);
    post('Separando a voz do cantor…', 0.12);
    const ort = await import('onnxruntime-web');
    const sp = await separarVoz(left, right, model, {
      ort,
      modelUrl,
      forceWasm,
      gate,
      onProgress: (p) => post('Separando a voz do cantor…', 0.12 + 0.8 * p),
    });
    post('Achando as vogais esticadas…', 0.93);
    const eventos = eventosVoz(sp);
    const motor: MotorAnalise = { versao: VOZ_MOTOR_VERSAO, separador: `mdx-app-${sp.backend}`, eventos, viradas: [], pausasVoz: [], sequencias: [], energia: {} };
    const a = mergeMotor(mix, motor);
    post('Criando as notas com a voz…', 0.97);
    const charts = {
      normal: generateChart(a, 'normal', id),
      hard: generateChart(a, 'hard', id),
      extreme: generateChart(a, 'extreme', id),
    };
    postMessage({ type: 'done', charts, backend: sp.backend, seconds: sp.seconds, vogais: eventos.filter((x) => x.vogalLonga).length, silabas: eventos.length });
  } catch (err) {
    postMessage({ type: 'error', message: (err as Error).message || String(err) });
  }
};
