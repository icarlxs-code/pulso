"""Valida as faixas geradas: níveis, primeiro som após decodificar o MP3 e alinhamento das notas com os
ataques reais do áudio (detecção de onsets). Uso: python -I tools/music/analyze.py"""
from __future__ import annotations

import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
SONGS = os.path.join(ROOT, 'public', 'songs')


def main() -> int:
    import librosa
    cat = json.load(open(os.path.join(SONGS, 'catalog.json'), encoding='utf-8'))
    ok = True
    for m in cat['songs']:
        path = os.path.join(SONGS, m['id'], 'audio.mp3')
        y, sr = librosa.load(path, sr=44100, mono=False)
        mono = y.mean(axis=0)
        peak = float(np.abs(y).max())
        rms = 20 * np.log10(np.sqrt(np.mean(mono ** 2)) + 1e-12)
        thr = 10 ** (-30 / 20)
        first = int(np.argmax(np.abs(mono) > thr)) / sr
        onset_env = librosa.onset.onset_strength(y=mono, sr=sr, hop_length=256)
        onsets = librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, hop_length=256, units='time',
                                            backtrack=False)
        print(f"== {m['title']}: {len(mono) / sr:.1f}s pico {peak:.3f} ({20 * np.log10(peak):.1f} dBFS) "
              f"RMS {rms:.1f} dBFS, primeiro som em {first * 1000:.1f} ms (esperado {m['firstSound'] * 1000:.0f})")
        if peak > 0.999:
            print('   ! clipping')
            ok = False
        if abs(first - m['firstSound']) > 0.006:
            print('   ! primeiro som fora do lugar')
            ok = False
        for diff in ('normal', 'hard', 'extreme'):
            ch = json.load(open(os.path.join(SONGS, m['id'], f'{diff}.json'), encoding='utf-8'))
            bpm, off = ch['timing']['bpm'], ch['timing']['offset']
            times = np.array([off + n['b'] * 60 / bpm for n in ch['notes']])
            d = np.array([np.min(np.abs(onsets - t)) for t in times])
            within = np.mean(d < 0.035) * 100
            print(f"   {diff:8s} notas com ataque real a <35 ms: {within:5.1f}%  mediana {np.median(d) * 1000:5.1f} ms")
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
