import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readTags } from '../../src/data/media-tags';
import { dominantHues, themeFromHues } from '../../src/data/palette';

describe('metadados do arquivo e cor do álbum', () => {
  it('lê título, artista e capa de um MP3 com ID3', () => {
    const b = readFileSync('tests/fixtures/media/com-capa.mp3');
    const t = readTags(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    expect(t.title).toBe('Floresta Teste');
    expect(t.artist).toBe('Banda Verde');
    expect(t.cover?.type).toMatch(/image\/(jpeg|jpg)/);
    expect(t.cover!.size).toBeGreaterThan(500);
  });
  it('lê título, artista e capa de um FLAC', () => {
    const b = readFileSync('tests/fixtures/media/com-capa.flac');
    const t = readTags(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    expect(t.title).toBe('Teste FLAC');
    expect(t.artist).toBe('Banda Verde');
    expect(t.cover!.size).toBeGreaterThan(500);
  });
  it('capa verde → cenário verde; preto e branco → neutro', () => {
    const px = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < px.length; i += 4) { px[i] = 31; px[i + 1] = 170; px[i + 2] = 60; px[i + 3] = 255; }
    const d = dominantHues(px);
    expect(d.hue).toBeGreaterThan(110);
    expect(d.hue).toBeLessThan(150);
    const th = themeFromHues(d);
    const g = parseInt(th.glow.slice(3, 5), 16), r = parseInt(th.glow.slice(1, 3), 16);
    expect(g).toBeGreaterThan(r);
    const gray = new Uint8ClampedArray(64 * 64 * 4).fill(128);
    expect(themeFromHues(dominantHues(gray)).name).toBe('album');
    expect(dominantHues(gray).colorful).toBe(false);
  });
});
