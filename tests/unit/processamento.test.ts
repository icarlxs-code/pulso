import { describe, expect, it } from 'vitest';
import { chartsUpToDate, songStatus } from '../../src/app/store';
import { GENERATOR_VERSION } from '../../src/analysis/version';
import type { SongMeta } from '../../src/data/catalog';

const cur = GENERATOR_VERSION;
const song = (version: string, processamento?: SongMeta['processamento']) =>
  ({ id: 'x', local: { charts: { normal: { version }, hard: { version }, extreme: { version } } }, processamento }) as unknown as SongMeta;
const now = 1_000_000_000;

describe('andamento do processamento', () => {
  it('charts do motor atual = pronta', () => {
    expect(chartsUpToDate({ a: { version: `${cur}+a2.1.0+motor1.7.0` } })).toBe(true);
    expect(chartsUpToDate({ a: { version: `${cur}+a2.1.0+motorapp1` } })).toBe(true);
    expect(chartsUpToDate({ a: { version: '5.5.0+a2.1.0+motor1.6.0' } })).toBe(false);
    expect(chartsUpToDate({ a: { version: '5.4.0+x+editado' } })).toBe(true);
    expect(songStatus(song(`${cur}+a+motor1.7.0`), undefined, now).estado).toBe('pronta');
  });
  it('servidor processando mostra a porcentagem e a posição', () => {
    const st = songStatus(song('5.5.0+a+motor1.6.0', { etapa: 'separando', p: 0.42, texto: 'Separando', posicao: 2, total: 5, atualizado: now - 5000 }), undefined, now);
    expect(st).toMatchObject({ estado: 'processando', p: 0.42, onde: 'servidor' });
    expect(st.texto).toContain('2 de 5');
  });
  it('rodada parada (sem notícia há minutos) não fica presa em "processando"', () => {
    const st = songStatus(song('5.5.0+a+motor1.6.0', { etapa: 'separando', p: 0.42, texto: 'S', atualizado: now - 10 * 60_000 }), undefined, now);
    expect(st.estado).toBe('aguardando');
  });
  it('na fila e aparelho', () => {
    expect(songStatus(song('5.5.0', { etapa: 'preparando', p: 0.03, texto: 'Servidor preparando', atualizado: now - 60_000 }), undefined, now).estado).toBe('fila');
    expect(songStatus(song('5.5.0'), { stage: 'Separando a voz…', p: 0.3 }, now)).toMatchObject({ estado: 'processando', onde: 'aparelho', p: 0.3 });
  });
});
