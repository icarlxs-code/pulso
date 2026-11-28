import { parseChart, type RawChart, type RawNote } from '../../src/game/engine/chart';
import type { Difficulty } from '../../src/game/engine/types';

/** Monta um chart de teste: 120 BPM, batida 0 em 1,0 s (1 batida = 0,5 s). */
export function makeChart(notes: RawNote[], difficulty: Difficulty = 'hard', bpm = 120, offset = 1): ReturnType<typeof parseChart> {
  const raw: RawChart = {
    format: 1,
    song: 'teste',
    difficulty,
    version: '1.0.0',
    timing: { bpm, offset },
    duration: 600,
    notes,
  };
  return parseChart(raw);
}

/** Instante (s) de uma batida no chart de teste padrão. */
export const at = (beat: number, bpm = 120, offset = 1): number => offset + (beat * 60) / bpm;
