// Conversão entre batidas (tempo musical) e segundos, com suporte a mudanças de BPM.
import type { TempoMap } from './types';

interface Segment {
  beat: number;
  time: number;
  bpm: number;
}

/** Monta os segmentos de tempo constante (batida inicial, segundo inicial, BPM). */
function segments(map: TempoMap): Segment[] {
  const changes = [...map.changes].sort((a, b) => a.beat - b.beat);
  const segs: Segment[] = [{ beat: 0, time: map.offset, bpm: map.bpm }];
  for (const ch of changes) {
    if (ch.beat <= 0) {
      segs[0] = { beat: 0, time: map.offset, bpm: ch.bpm };
      continue;
    }
    const prev = segs[segs.length - 1];
    const time = prev.time + ((ch.beat - prev.beat) * 60) / prev.bpm;
    segs.push({ beat: ch.beat, time, bpm: ch.bpm });
  }
  return segs;
}

/** Segundo do áudio correspondente a uma batida (aceita batidas negativas, antes da batida 0). */
export function beatToTime(map: TempoMap, beat: number): number {
  const segs = segments(map);
  let seg = segs[0];
  for (const s of segs) {
    if (s.beat <= beat) seg = s;
    else break;
  }
  return seg.time + ((beat - seg.beat) * 60) / seg.bpm;
}

/** Batida correspondente a um segundo do áudio. */
export function timeToBeat(map: TempoMap, time: number): number {
  const segs = segments(map);
  let seg = segs[0];
  for (const s of segs) {
    if (s.time <= time) seg = s;
    else break;
  }
  return seg.beat + ((time - seg.time) * seg.bpm) / 60;
}

/** Duração de uma batida (s) no instante dado. */
export function secondsPerBeatAt(map: TempoMap, time: number): number {
  const segs = segments(map);
  let seg = segs[0];
  for (const s of segs) {
    if (s.time <= time) seg = s;
    else break;
  }
  return 60 / seg.bpm;
}

/**
 * Fase da batida no instante (0 logo na batida, tendendo a 1 antes da próxima).
 * Usada para pulsos visuais sincronizados com a música.
 */
export function beatPhase(map: TempoMap, time: number): number {
  const b = timeToBeat(map, time);
  return b - Math.floor(b);
}
