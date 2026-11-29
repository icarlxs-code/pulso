import { describe, expect, it } from 'vitest';
import { dedupeSongs, normTitle, sameSong } from '../../src/data/dedupe';
import type { SongMeta } from '../../src/data/catalog';

const s = (id: string, title: string, duration: number, artist = 'Minha música', version = '4.0.0'): SongMeta =>
  ({ id, title, artist, duration, local: { charts: { normal: { version }, hard: { version }, extreme: { version } } } }) as unknown as SongMeta;

describe('músicas repetidas', () => {
  it('reconhece o mesmo título com nome de arquivo diferente e mesma duração', () => {
    expect(normTitle('Sweet Home Alabama (1).mp3')).toBe(normTitle('sweet home alabama'));
    expect(normTitle('Música - Official Video')).toBe('musica');
    expect(sameSong(s('a', 'Sweet Home Alabama', 283.1), s('b', 'sweet_home alabama (2)', 283.4))).toBe(true);
    expect(sameSong(s('a', 'Sweet Home Alabama', 283.1), s('b', 'Sweet Home Alabama (2)', 283.4))).toBe(true);
    expect(sameSong(s('a', 'Sweet Home Alabama', 283.1), s('b', 'Sweet Home Alabama', 250))).toBe(false);
    expect(sameSong(s('a', 'Hello', 200, 'Adele'), s('b', 'Hello', 200, 'Lionel Richie'))).toBe(false);
  });
  it('a lista fica sem repetidas e mantém a cópia corrigida à mão', () => {
    const out = dedupeSongs([s('a', 'X', 100), s('b', 'X (1)', 100.5, 'Minha música', '4.0.0+editado'), s('c', 'Y', 90)]);
    expect(out.map((x) => x.id)).toEqual(['b', 'c']);
  });
});
