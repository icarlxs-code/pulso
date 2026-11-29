// Trava dos charts publicados: se o conteúdo de um chart muda, a versão dele tem que mudar junto.
// Atualizar de propósito: UPDATE_CHART_LOCK=1 npx vitest run tests/unit/chart-lock.test.ts
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseChart, validateChart, type RawChart } from '../../src/game/engine/chart';

const ROOT = process.cwd();
const LOCK = join(ROOT, 'tests', 'fixtures', 'chart-lock.json');

describe('charts publicados versionados', () => {
  it('conteúdo e versão andam juntos; todos válidos', () => {
    const lock: Record<string, { version: string; hash: string }> = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, 'utf-8')) : {};
    const now: typeof lock = {};
    const songsDir = join(ROOT, 'public', 'songs');
    // só as músicas do catálogo publicado (faixas locais do jogador ficam fora)
    const cat = JSON.parse(readFileSync(join(songsDir, 'catalog.json'), 'utf-8'));
    const ids = new Set<string>((Array.isArray(cat) ? cat : cat.songs).map((x: { id: string }) => x.id));
    for (const song of readdirSync(songsDir).filter((x) => ids.has(x))) {
      for (const d of ['normal', 'hard', 'extreme']) {
        const f = join(songsDir, song, `${d}.json`);
        if (!existsSync(f)) continue;
        const raw = JSON.parse(readFileSync(f, 'utf-8')) as RawChart;
        expect(validateChart(parseChart(raw)).filter((x) => x.level === 'error')).toEqual([]);
        const hash = createHash('sha256').update(JSON.stringify({ timing: raw.timing, notes: raw.notes })).digest('hex').slice(0, 16);
        now[`${song}/${d}`] = { version: raw.version, hash };
      }
    }
    if (process.env.UPDATE_CHART_LOCK) {
      writeFileSync(LOCK, JSON.stringify(now, null, 2) + '\n');
      return;
    }
    for (const [k, v] of Object.entries(now)) {
      const old = lock[k];
      if (!old) continue;
      if (old.hash !== v.hash) {
        // mudou o chart: exige versão nova
        expect(v.version, `${k} mudou sem subir a versão`).not.toBe(old.version);
      }
    }
  });
});
