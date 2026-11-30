// Safari do iPhone: o carimbo de tempo dos toques pode vir numa base deslocada (vídeo do jogador, 30/11:
// todo toque chegava ~400 ms "no passado" e virava "toque fora da tecla"). O jogo descobre e desconta.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../../src/game/audio/AudioEngine';

function engine() {
  const a = new AudioEngine();
  // tempo da música = relógio do aparelho (s), para o teste
  (a as unknown as { songTime: (p?: number) => number }).songTime = (p?: number) => (p ?? performance.now()) / 1000;
  return a;
}

describe('relógio dos toques', () => {
  // relógio do aparelho já ligado há um tempo (como num celular), avançando 1 ms a cada leitura
  let clock = 5_000_000;
  beforeEach(() => {
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1));
  });
  it('carimbo deslocado 400 ms no passado: o toque vale na hora em que chegou (não 400 ms antes)', () => {
    const a = engine();
    for (let k = 0; k < 5; k++) {
      const now = performance.now();
      const t = a.eventSongTime(now - 400 - (k % 3) * 5);
      expect(Math.abs(t * 1000 - now)).toBeLessThan(20);
    }
    expect(a.touchClockSkewMs).toBeGreaterThan(390);
  });
  it('carimbo normal (poucos ms): usa o instante real do toque', () => {
    const a = engine();
    const now = performance.now();
    const t = a.eventSongTime(now - 3);
    expect(Math.abs(t * 1000 - (now - 3))).toBeLessThan(5);
  });
  it('carimbo no futuro ou absurdo: usa agora', () => {
    const a = engine();
    const now = performance.now();
    expect(Math.abs(a.eventSongTime(now + 900) * 1000 - now)).toBeLessThan(20);
    const b = engine();
    expect(Math.abs(b.eventSongTime(0) * 1000 - performance.now())).toBeLessThan(20);
  });
});
