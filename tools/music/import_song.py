"""Importa uma música qualquer do usuário: detecta BPM e batidas, extrai eventos (bateria, melodia, seções)
e gera os charts Normal/Difícil/Extremo com o mesmo gerador das faixas originais.

Uso: python -I tools/music/import_song.py <audio.mp3> <id> "<título>" "<artista>"
O áudio deve estar em public/songs/<id>/audio.mp3. Músicas comerciais: só para uso pessoal (não versionar).
"""
from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass, field

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import charts  # noqa: E402
from covers import cover  # noqa: E402


@dataclass
class FakeSong:
    id: str
    bpm: float
    tutorial: bool = False


@dataclass
class FakeRender:
    events: list
    sections: list
    total_beats: float
    duration: float


def analyze(path: str):
    import librosa
    y, sr = librosa.load(path, sr=44100, mono=True)
    hop = 256
    dur = len(y) / sr
    first = int(np.argmax(np.abs(y) > 0.0316)) / sr
    oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    _, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=sr, hop_length=hop, units='time', tightness=200)
    k = np.arange(len(beats))
    spb, off = np.polyfit(k, beats, 1)
    # onsets reais (percussivo e harmônico separados)
    yh, yp = librosa.effects.hpss(y)
    pen = librosa.onset.onset_strength(y=yp, sr=sr, hop_length=hop)
    hen = librosa.onset.onset_strength(y=yh, sr=sr, hop_length=hop)
    pons = librosa.onset.onset_detect(onset_envelope=pen, sr=sr, hop_length=hop, units='time', backtrack=False)
    hons = librosa.onset.onset_detect(onset_envelope=hen, sr=sr, hop_length=hop, units='time', backtrack=False, delta=0.12)
    # refino fino de BPM e fase: maximiza ataques percussivos fortes perto da grade de semicolcheias
    strong = pons
    best = (1e9, spb, off)
    for s in np.linspace(spb * 0.998, spb * 1.002, 81):
        for o in np.linspace(off - 0.03, off + 0.03, 121):
            q = (strong - o) / (s / 4)
            err = np.abs(q - np.round(q)) * (s / 4)
            sc = np.median(np.minimum(err, 0.05))
            if sc < best[0]:
                best = (sc, s, o)
    _, spb, off = best
    return dict(y=y, yp=yp, yh=yh, sr=sr, hop=hop, dur=dur, first=first, spb=spb, off=off, pons=pons, hons=hons,
                pen=pen, hen=hen)


def build_events(a: dict):
    import librosa
    y, yp, yh, sr, hop, spb, off = a['y'], a['yp'], a['yh'], a['sr'], a['hop'], a['spb'], a['off']
    beat0 = off
    while beat0 - spb > a['first'] - spb:  # batida 0 = primeira batida da grade no começo do som
        beat0 -= spb
    while beat0 < a['first'] - spb * 0.5:
        beat0 += spb
    S = np.abs(librosa.stft(yp, n_fft=2048, hop_length=hop))
    freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
    lo, mi, hi = freqs < 180, (freqs >= 180) & (freqs < 2500), freqs >= 2500
    events = []

    def beat_of(t):
        return (t - beat0) / spb

    for t in a['pons']:
        b = beat_of(t)
        q = round(b * 4) / 4
        if abs(b - q) * spb > 0.04 or q < 0:
            continue
        f = min(S.shape[1] - 1, int(t * sr / hop))
        col = S[:, max(0, f - 1):f + 2].mean(axis=1)
        e = np.array([col[lo].sum(), col[mi].sum(), col[hi].sum()]) + 1e-9
        r = e / e.sum()
        role = 'kick' if r[0] > 0.45 else 'snare' if r[1] > 0.5 else 'ohat'
        events.append({'beat': q, 't': t, 'role': role, 'midi': None, 'dur': 0.0, 'vel': 1.0})
    # melodia: altura das notas harmônicas (pyin)
    f0, voiced, _ = librosa.pyin(yh, fmin=80, fmax=1000, sr=sr, hop_length=1024)
    ft = librosa.times_like(f0, sr=sr, hop_length=1024)
    hons = list(a['hons'])
    for i, t in enumerate(hons):
        b = beat_of(t)
        q = round(b * 4) / 4
        if abs(b - q) * spb > 0.05 or q < 0:
            continue
        j = int(np.searchsorted(ft, t + 0.04))
        seg = f0[j:j + 4]
        seg = seg[~np.isnan(seg)] if seg.size else seg
        midi = int(round(librosa.hz_to_midi(np.median(seg)))) if seg.size else None
        nxt = hons[i + 1] if i + 1 < len(hons) else t + 2 * spb
        dur = min(4.0, max(0.25, (nxt - t) / spb))
        events.append({'beat': q, 't': t, 'role': 'lead', 'midi': midi, 'dur': round(dur * 4) / 4, 'vel': 1.0})
    return beat0, events


def sections_from(a, beat0, total_beats):
    import librosa
    y, sr = a['y'], a['sr']
    bar = 4 * a['spb']
    nbars = int(total_beats // 4)
    rms = librosa.feature.rms(y=y, hop_length=512)[0]
    rt = librosa.times_like(rms, sr=sr, hop_length=512)
    en = np.array([rms[(rt >= beat0 + i * bar) & (rt < beat0 + (i + 1) * bar)].mean() if i < nbars else 0 for i in range(nbars)])
    en = en / (en.max() + 1e-9)
    # fronteiras: maiores mudanças de energia em blocos de 4 compassos, espaçadas >= 8 compassos
    cand = []
    for b in range(8, nbars - 8, 4):
        cand.append((abs(en[b:b + 4].mean() - en[b - 4:b].mean()), b))
    chosen = []
    for d, b in sorted(cand, reverse=True):
        if len(chosen) >= 4:
            break
        if all(abs(b - c) >= 8 for c in chosen):
            chosen.append(b)
    chosen.sort()
    starts = [0] + chosen
    secs = []
    for i, s in enumerate(starts):
        e = starts[i + 1] if i + 1 < len(starts) else nbars
        secs.append({'name': ['intro', 'verse', 'drop', 'break', 'drop2', 'outro'][min(i, 5)], 'startBeat': s * 4.0,
                     'bars': e - s, 'energy': float(np.clip(en[s:e].mean() * 1.15, 0.3, 1.0)), 'chart': 'mix',
                     'stage': i > 0, 'motif': None})
    return secs


def main():
    path, sid, title, artist = sys.argv[1:5]
    a = analyze(path)
    beat0, events = build_events(a)
    total_beats = float(np.floor((a['dur'] - beat0 - 1.0) / a['spb']))
    secs = sections_from(a, beat0, total_beats)
    for s in secs[1:]:
        events.append({'beat': s['startBeat'], 't': 0, 'role': 'crash', 'midi': None, 'dur': 0, 'vel': 1})
    for e in events:
        sec = 0
        for i, s in enumerate(secs):
            if e['beat'] >= s['startBeat']:
                sec = i
        e['section'] = sec
    events = [e for e in events if e['beat'] < total_beats - 0.5]
    events.sort(key=lambda e: (e['beat'], e['role']))
    bpm = 60.0 / a['spb']
    song = FakeSong(sid, bpm)
    render = FakeRender(events, secs, total_beats, a['dur'])
    d = os.path.dirname(path)
    meta_charts = {}
    for diff in ('normal', 'hard', 'extreme'):
        ch = charts.generate(song, render, diff)
        ch['timing']['offset'] = round(beat0, 5)
        ch['timing']['bpm'] = round(bpm, 4)
        json.dump(ch, open(os.path.join(d, f'{diff}.json'), 'w'), separators=(',', ':'))
        print('  ' + charts.summarize(ch, a['spb']))
        meta_charts[diff] = {'file': f'{diff}.json', 'notes': len(ch['notes']), 'version': '1.0.0'}
    theme = {'name': 'import', 'bg': '#1a1030', 'bg2': '#9d174d', 'accent': '#f472b6', 'hit': '#f9a8d4',
             'bar': '#fce7f3', 'glow': '#ec4899'}
    cover(theme, 'wave').save(os.path.join(d, 'cover.webp'), quality=88)
    meta = {'id': sid, 'title': title, 'artist': artist, 'genre': 'Importada', 'bpm': round(bpm, 2), 'duration': round(a['dur'], 3),
            'offset': round(beat0, 5), 'firstSound': round(a['first'], 4), 'description': 'Música importada pelo jogador. Batidas detectadas automaticamente.',
            'theme': theme, 'unlockStars': 0, 'tutorial': False, 'cover': 'cover.webp',
            'audio': {'file': 'audio.mp3', 'codec': 'mp3', 'bitrateKbps': 192, 'sampleRate': 44100, 'channels': 2, 'bytes': os.path.getsize(path)},
            'charts': meta_charts,
            'license': {'status': 'uso pessoal', 'type': 'Arquivo do próprio jogador', 'notes': 'Não distribuir.'},
            'credits': artist}
    json.dump(meta, open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    cat_p = os.path.join(d, '..', 'catalog.json')
    cat = json.load(open(cat_p, encoding='utf-8'))
    cat['songs'] = [s for s in cat['songs'] if s['id'] != sid]
    cat['songs'].insert(0, meta)
    json.dump(cat, open(cat_p, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'BPM {bpm:.3f}  batida 0 em {beat0:.4f}s  duração {a["dur"]:.1f}s  seções {[s["startBeat"] for s in secs]}')


if __name__ == '__main__':
    main()
