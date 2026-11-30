// Banco de sincronização: cada faixa de teste tem gabarito exato. Mede detecção de ataques, batidas e
// andamento, e grava o relatório em docs/sync-report.json (lido pela documentação).
import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { matchTimes, mergeClose } from '../../src/analysis/metrics';
import { makeTestTrack, TEST_TRACK_IDS } from '../../src/analysis/testbench';
import { parseChart, validateChart } from '../../src/game/engine/chart';
import { beatToTime } from '../../src/game/engine/timing';

const report: Record<string, unknown> = {};

describe('banco de sincronização (faixas sintetizadas com gabarito)', () => {
  for (const { id } of TEST_TRACK_IDS) {
    it(id, () => {
      const tr = makeTestTrack(id);
      const t0 = performance.now();
      const a = analyze(tr.pcm, tr.sampleRate);
      const ms = performance.now() - t0;
      const truth = mergeClose(tr.events.map((e) => e.t));
      const det = a.onsets.map((o) => o.t);
      const on = matchTimes(det, truth, 0.05);
      // as notas do chart caem exatamente nos ataques detectados? (sem arredondamento perdido)
      const raw = generateChart(a, 'extreme', id);
      const chart = parseChart(raw);
      expect(validateChart(chart).filter((x) => x.level === 'error')).toEqual([]);
      // batidas: compara a grade detectada (mapa de andamento) com as batidas verdadeiras
      const beats: number[] = [];
      for (let b = -4; ; b++) {
        const t = beatToTime(chart.tempo, b);
        if (t > tr.pcm.length / tr.sampleRate) break;
        if (t >= tr.beats[0] - 0.1 && t <= tr.beats[tr.beats.length - 1] + 0.1) beats.push(t);
      }
      const bt = matchTimes(beats, fullBeats(tr), 0.07);
      // notas duplas compartilham o instante: casa pelo vizinho mais próximo (não 1:1)
      const noteTimes = mergeClose(chart.notes.filter((n) => n.kind !== 'stage').map((n) => n.t), 0.0005);
      const noteVsOnset = matchTimes(noteTimes, det, 0.002);
      const noteVsTruth = matchTimes(noteTimes, truth, 0.05);
      // tipo estimado × gabarito (um ataque pode juntar vários sons; vale se bater com algum deles)
      const allowed: Record<string, string[]> = { kick: ['kick'], bass: ['bass', 'kick'], snare: ['snare'], hihat: ['hihat'], crash: ['cymbal', 'hihat'], melody: ['melodic'] };
      let kOk = 0, kN = 0;
      for (const o of a.onsets) {
        const at = tr.events.filter((e) => Math.abs(e.t - o.t) < 0.03);
        if (!at.length) continue;
        kN++;
        if (at.some((e) => allowed[e.kind].includes(o.kind ?? ''))) kOk++;
      }
      // notas que caem em bumbo ou caixa (o chart deve seguir a bateria)
      const drumT = tr.events.filter((e) => e.kind === 'kick' || e.kind === 'snare').map((e) => e.t);
      const onDrum = chart.notes.filter((n) => n.kind !== 'stage').filter((n) => drumT.some((t) => Math.abs(t - n.t) < 0.02)).length
        / Math.max(1, chart.notes.filter((n) => n.kind !== 'stage').length);
      const row = {
        notesOnDrums: r2(onDrum),
        kindAccuracy: r2(kN ? kOk / kN : 0),
        ms: Math.round(ms),
        bpmTrue: tr.bpm,
        bpmDetected: Math.round(a.bpm * 100) / 100,
        tempoChanges: chart.tempo.changes.length,
        onsets: { recall: r2(on.recall), precision: r2(on.precision), meanAbsMs: r1(on.meanAbsMs), medianMs: r1(on.medianMs), p95AbsMs: r1(on.p95AbsMs), driftMsPerMin: r1(on.driftMsPerMin) },
        beats: { recall: r2(bt.recall), precision: r2(bt.precision), meanAbsMs: r1(bt.meanAbsMs), p95AbsMs: r1(bt.p95AbsMs) },
        notes: { count: chart.notes.length, onOnset: r2(noteVsOnset.precision), onTruth: r2(noteVsTruth.precision), meanAbsMs: r1(noteVsTruth.meanAbsMs), p95AbsMs: r1(noteVsTruth.p95AbsMs) },
      };
      report[id] = row;
      console.log(id, JSON.stringify(row));
      // critérios mínimos (medidos; ver docs/sync-engine.md)
      expect(on.recall).toBeGreaterThan(0.8);
      expect(on.precision).toBeGreaterThan(0.8);
      expect(on.p95AbsMs).toBeLessThan(10);
      expect(Math.abs(on.medianMs)).toBeLessThan(1);
      expect(Math.abs(on.driftMsPerMin)).toBeLessThan(5);
      // a tecla vai para a grade da música (até 45 ms do ataque detectado): o que vale é cair no instante
      // VERDADEIRO do som; contra o ataque detectado (que tem o próprio erro) quase todas continuam coincidindo
      expect(noteVsOnset.precision).toBeGreaterThan(0.9);
      expect(kN ? kOk / kN : 0).toBeGreaterThan(0.85);
      expect(noteVsTruth.precision).toBeGreaterThan(0.97);
      expect(noteVsTruth.p95AbsMs).toBeLessThan(5);
      // período (andamento) sempre correto; a fase só é exigida onde a métrica não é ambígua
      if (!tr.tempoVaries) expect(Math.abs(medianIbi(beats) / medianIbi(tr.allBeats) - 1)).toBeLessThan(0.01);
      if (id !== 'sincope') {
        expect(bt.recall).toBeGreaterThan(0.95);
        expect(bt.precision).toBeGreaterThan(0.95);
        expect(bt.p95AbsMs).toBeLessThan(10);
      }
    }, 60_000);
  }

  it('grava o relatório', () => {
    writeFileSync(join(process.cwd(), 'docs', 'sync-report.json'), JSON.stringify(report, null, 2) + '\n');
  });
});

/** Batidas verdadeiras incluindo as de pausa (a grade continua durante o silêncio). */
function fullBeats(tr: { allBeats: number[] }): number[] {
  return tr.allBeats;
}

function medianIbi(b: number[]): number {
  const d = b.slice(1).map((t, i) => t - b[i]).sort((x, y) => x - y);
  return d[Math.floor(d.length / 2)];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 1000) / 1000;
