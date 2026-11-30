"""Vogal esticada ("aaaaaa") vira UMA nota longa; palavras cantadas continuam sílabas.

Voz sintética (pulso glotal filtrado por formantes): 4 sílabas com consoante e vogais diferentes, depois um
"aaaa" de 2 s com vibrato (±0,6 semitom a 5,5 Hz) e ondas de volume (±25%), depois mais 3 sílabas.
Rodar: python3 -m pytest tools/engine/testes (ou python3 tools/engine/testes/test_vogal_longa.py).
"""
import os
import sys

import numpy as np
from scipy.signal import lfilter

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from motor import analise as A  # noqa: E402

SR = 44100
VOGAIS = {'a': (800, 1200, 2500), 'e': (450, 1900, 2600), 'i': (300, 2300, 3000), 'o': (500, 850, 2500), 'u': (330, 750, 2400)}


def _formantes(x, f):
    for fc, bw in zip(f, (90, 110, 160)):
        r = np.exp(-np.pi * bw / SR)
        th = 2 * np.pi * fc / SR
        x = lfilter([1 - r], [1, -2 * r * np.cos(th), r * r], x)
    return x


def _vogal(dur, midi, vogal, vib=0.0, trem=0.0):
    t = np.arange(int(dur * SR)) / SR
    f0 = 440 * 2 ** ((midi + vib * np.sin(2 * np.pi * 5.5 * t) - 69) / 12)
    ph = np.cumsum(f0) / SR
    src = 2 * (ph % 1) - 1
    y = _formantes(src, VOGAIS[vogal])
    env = np.minimum(1, t / 0.02) * np.minimum(1, (dur - t) / 0.03) * (1 + trem * np.sin(2 * np.pi * 3.1 * t))
    return y * env


def _consoante(dur=0.05):
    rng = np.random.default_rng(1)
    return rng.standard_normal(int(dur * SR)) * 0.08


def cantar():
    partes, marcas, t = [], [], 0.5
    partes.append(np.zeros(int(0.5 * SR)))
    def add(x):
        nonlocal t
        partes.append(x)
        t += len(x) / SR
    for v, p in zip('eiou', (62, 64, 65, 67)):
        add(_consoante())
        marcas.append(('silaba', t))
        add(_vogal(0.25, p, v))
    add(_consoante())
    inicio = t
    add(_vogal(2.0, 69, 'a', vib=0.6, trem=0.25))
    fim = t
    for v, p in zip('oei', (67, 65, 64)):
        add(_consoante())
        add(_vogal(0.25, p, v))
    add(np.zeros(int(0.5 * SR)))
    y = np.concatenate(partes)
    return (y / np.abs(y).max() * 0.5).astype(np.float32), inicio, fim


def test_vogal_esticada_vira_uma_nota_longa():
    y44, inicio, fim = cantar()
    import librosa
    y = librosa.resample(y44, orig_sr=SR, target_sr=A.SR_A)
    ev, _, _ = A.voz(y, y44, np.ones(len(y) // A.HOP + 10))
    longas = [e for e in ev if e.get('sustentada')]
    assert len(longas) == 1, [(round(e['t'], 2), round(e['fim'], 2)) for e in ev]
    e = longas[0]
    assert abs(e['t'] - inicio) < 0.12
    assert e['fim'] > fim - 0.2
    # nada de pedaços da vogal virando teclas soltas no meio dela
    assert not [x for x in ev if e['t'] + 0.06 < x['t'] < fim - 0.05]
    # as palavras continuam sílabas curtas
    assert len([x for x in ev if x['t'] < inicio - 0.05 and not x.get('sustentada')]) >= 3


if __name__ == '__main__':
    test_vogal_esticada_vira_uma_nota_longa()
    print('ok')
