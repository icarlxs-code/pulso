"""Renderiza uma música (songs.py) em áudio estéreo e numa lista de eventos musicais com tempo exato."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

import instruments as ins
from dsp import (
    SR, delay, highpass, limiter, make_ir, midi_to_hz, n_samples, pan, reverb, sidechain_gain, soft_clip,
)
from songs import Section, Song, chord_midis, degree_to_midi

# Instante (s) da batida 0 no arquivo de áudio. A primeira batida tem um golpe seco (prato + bumbo)
# que o jogo usa para medir o atraso do decodificador de MP3 de cada navegador.
OFFSET = 0.25
TAIL = 3.0

# Padrões de bateria: 16 passos por compasso -> lista de (passo, velocidade)
DRUMS: dict[str, dict[str, list[tuple[int, float]]]] = {
    'four': {'kick': [(0, 1), (4, .9), (8, 1), (12, .9)], 'hat': [(2, .5), (6, .5), (10, .5), (14, .5)]},
    'house_lite': {'kick': [(0, 1), (4, 1), (8, 1), (12, 1)], 'hat': [(2, .6), (6, .6), (10, .6), (14, .6)],
                   'shaker': [(s, .35 + .2 * (s % 2)) for s in range(16)]},
    'house': {'kick': [(0, 1), (4, 1), (8, 1), (12, 1)], 'clap': [(4, 1), (12, 1)],
              'ohat': [(2, .7), (6, .7), (10, .7), (14, .7)],
              'hat': [(s, .25 + .25 * (s % 2)) for s in range(16)], 'shaker': [(s, .3) for s in range(1, 16, 2)]},
    'synth_lite': {'kick': [(0, 1), (8, 1)], 'hat': [(s, .45) for s in range(0, 16, 2)]},
    'synth': {'kick': [(0, 1), (8, 1), (10, .7)], 'snare': [(4, 1), (12, 1)],
              'hat': [(s, .35 + .2 * ((s // 2) % 2)) for s in range(0, 16, 2)], 'ohat': [(14, .5)]},
    'dnb_lite': {'kick': [(0, 1), (10, .9)], 'hat': [(s, .35) for s in range(0, 16, 2)]},
    'dnb': {'kick': [(0, 1), (10, 1)], 'snare': [(4, 1), (12, 1), (15, .35)],
            'hat': [(s, .25 + .2 * (s % 2)) for s in range(16)], 'ohat': [(6, .45)]},
    'pop': {'kick': [(0, 1), (6, .8), (8, 1)], 'snare': [(4, 1), (12, 1)],
            'hat': [(s, .45) for s in range(0, 16, 2)]},
    'break_lite': {'hat': [(s, .3) for s in range(2, 16, 4)], 'rim': [(6, .5), (14, .5)]},
    'none': {},
}

# Padrões de baixo: (passo, duração em passos, intervalo em semitons sobre a fundamental)
BASS: dict[str, list[tuple[int, int, int]]] = {
    'offbeat': [(2, 2, 0), (6, 2, 12), (10, 2, 0), (14, 2, 12)],
    'eighths': [(s, 2, 12 if s % 4 == 2 else 0) for s in range(0, 16, 2)],
    'pop': [(0, 4, 0), (6, 2, 0), (8, 4, 7), (12, 4, 0)],
    'sub_long': [(0, 15, 0)],
    'reese': [(0, 6, 0), (6, 4, 0), (10, 6, 3)],
}

STAB_STEPS = [(3, 2), (6, 2), (10, 2), (14, 1)]


@dataclass
class RenderResult:
    audio: np.ndarray  # (2, n) float
    events: list[dict]
    sections: list[dict]
    duration: float
    total_beats: float


def render_song(song: Song) -> RenderResult:
    rng = np.random.default_rng(song.seed)
    spb = 60.0 / song.bpm
    step = spb / 4
    total_beats = sum(s.bars * 4 for s in song.sections)
    duration = OFFSET + total_beats * spb + TAIL
    n = n_samples(duration)

    drums = np.zeros((2, n))
    bassb = np.zeros((2, n))
    music = np.zeros((2, n))
    fx = np.zeros((2, n))
    rev_send = np.zeros((2, n))
    dly_send = np.zeros((2, n))
    events: list[dict] = []
    kick_times: list[float] = []
    sections_out: list[dict] = []

    def at(beat: float) -> float:
        return OFFSET + beat * spb

    def add(bus: np.ndarray, beat: float, sig: np.ndarray, gain=1.0, p=0.0, rev=0.0, dly=0.0):
        s = n_samples(at(beat))
        st = pan(sig, p) if sig.ndim == 1 else sig
        e = min(n, s + st.shape[1])
        if s >= n:
            return
        chunk = st[:, : e - s] * gain
        bus[:, s:e] += chunk
        if rev:
            rev_send[:, s:e] += chunk * rev
        if dly:
            dly_send[:, s:e] += chunk * dly

    def ev(beat, role, sec, midi=None, dur=0.0, vel=1.0):
        events.append({'beat': round(beat, 4), 't': round(at(beat), 5), 'role': role, 'midi': midi,
                       'dur': round(dur, 4), 'vel': round(vel, 3), 'section': sec})

    # Sons de bateria pré-renderizados (variações leves por velocidade).
    kick_s = ins.kick(rng, f_end=44 if song.bass_style == 'reese' else 48)
    snare_s = ins.snare(rng)
    clap_s = ins.clap(rng)
    hat_s = ins.hat(rng)
    ohat_s = ins.hat(rng, open_=True)
    shaker_s = ins.shaker(rng)
    crash_s = ins.crash(rng)
    rim_s = ins.rim(rng)
    impact_s = ins.impact(rng)

    # Golpe inicial de sincronização (batida 0): bumbo + prato.
    add(drums, 0, kick_s, 0.9)

    beat_cursor = 0.0
    hat_flip = False
    for si, sec in enumerate(song.sections):
        sb = beat_cursor
        sections_out.append({'name': sec.name, 'startBeat': sb, 'bars': sec.bars, 'energy': sec.energy,
                             'chart': sec.chart, 'stage': sec.stage, 'motif': sec.motif})
        roll_bars = 2 if (('roll' in sec.fx_out) and sec.bars >= 8) else (1 if 'roll' in sec.fx_out else 0)
        # respiro: a última batida da seção fica sem bateria/baixo quando a próxima tem nota de fase
        nxt = song.sections[si + 1] if si + 1 < len(song.sections) else None
        breath = nxt is not None and nxt.stage

        if 'crash' in sec.fx_in:
            add(drums, sb, crash_s, 0.55, 0, rev=0.25)
            ev(sb, 'crash', si)
        if 'impact' in sec.fx_in:
            add(fx, sb, ins.impact(rng), 0.8, 0, rev=0.2)
            ev(sb, 'impact', si)
        if 'downlift' in sec.fx_in:
            add(fx, sb, ins.downlifter(rng, 2 * spb * 2), 0.6, 0, rev=0.3)
        if 'riser' in sec.fx_out:
            rb = max(2, min(4, sec.bars // 2))
            rs = sb + (sec.bars - rb) * 4
            add(fx, rs, ins.riser(rng, rb * 4 * spb), 0.55, 0, rev=0.3)
            ev(rs, 'riser', si, dur=rb * 4)

        for b in range(sec.bars):
            bb = sb + b * 4
            chord = sec.chords[b % len(sec.chords)]
            last_bar = b == sec.bars - 1
            in_roll = b >= sec.bars - roll_bars and roll_bars > 0

            # ---------------- bateria
            pattern = DRUMS[sec.drums]
            if in_roll:
                k = b - (sec.bars - roll_bars)
                subdiv = [4, 8, 16, 16][min(3, k * 2 + (1 if roll_bars == 1 else 0))]
                stride = 16 // subdiv
                for s in range(0, 16, stride):
                    if breath and last_bar and s >= 12:
                        break
                    vel = 0.45 + 0.55 * (s / 16 + k) / roll_bars
                    add(drums, bb + s / 4, snare_s, 0.55 * vel, 0, rev=0.18)
                    ev(bb + s / 4, 'snare', si, vel=vel)
                for s in (0, 4, 8, 12):
                    if breath and last_bar and s >= 12:
                        break
                    add(drums, bb + s / 4, kick_s, 0.85)
                    kick_times.append(at(bb + s / 4))
                    ev(bb + s / 4, 'kick', si)
            else:
                for role, hits in pattern.items():
                    for s, vel in hits:
                        beat = bb + s / 4
                        if breath and last_bar and s >= 12:
                            continue
                        if role == 'kick':
                            add(drums, beat, kick_s, 0.95 * vel)
                            kick_times.append(at(beat))
                        elif role == 'snare':
                            add(drums, beat, snare_s, 0.62 * vel, 0, rev=0.2)
                        elif role == 'clap':
                            add(drums, beat, clap_s, 0.5 * vel, 0, rev=0.22)
                        elif role == 'hat':
                            hat_flip = not hat_flip
                            add(drums, beat, hat_s, 0.22 * vel, 0.25 if hat_flip else -0.25)
                        elif role == 'ohat':
                            add(drums, beat, ohat_s, 0.2 * vel, 0.3, rev=0.1)
                        elif role == 'shaker':
                            add(drums, beat, shaker_s, 0.14 * vel, -0.35)
                        elif role == 'rim':
                            add(drums, beat, rim_s, 0.35 * vel, 0.2, rev=0.3)
                        if role in ('kick', 'snare', 'clap', 'ohat', 'rim'):
                            ev(beat, role, si, vel=vel)

            # ---------------- baixo
            if sec.bass and not in_roll:
                root = degree_to_midi(song, chord, -1 if song.root >= 55 else 0)
                while root > 45:
                    root -= 12
                style = song.bass_style if sec.bass != 'sub_long' else 'sub'
                for s, d, iv in BASS[sec.bass]:
                    if breath and last_bar and s + d > 12:
                        d = max(1, 12 - s)
                        if s >= 12:
                            continue
                    m = root + iv
                    sig = ins.bass(midi_to_hz(m), d * step * 0.92, style)
                    add(bassb, bb + s / 4, sig, 0.62 if style != 'sub' else 0.7)
                    ev(bb + s / 4, 'bass', si, midi=m, dur=d / 4)

            # ---------------- pad
            if 'pad' in sec.layers:
                gate = 4 * spb if not (breath and last_bar) else 3 * spb
                cm = chord_midis(song, chord, 0, seventh=True)
                sig = ins.pad(ins.chord_freqs(cm), gate, rng=rng)
                add(music, bb, sig, 0.55, rev=0.35)
                ev(bb, 'pad', si, midi=cm[0], dur=gate / spb)

            # ---------------- stabs
            if 'stab' in sec.layers and not in_roll:
                cm = chord_midis(song, chord, 1)
                for s, d in STAB_STEPS:
                    if breath and last_bar and s >= 12:
                        continue
                    sig = ins.stab(ins.chord_freqs(cm), d * step, 'organ' if song.id != 'brasa' else 'saw')
                    add(music, bb + s / 4, sig, 0.42, rev=0.18)
                    ev(bb + s / 4, 'stab', si, midi=cm[0], dur=d / 4)

            # ---------------- arpejo
            if 'arp' in sec.layers:
                cm = chord_midis(song, chord, 1, seventh=True) + chord_midis(song, chord, 2)
                order = cm + cm[::-1][1:-1]
                sub = 2 if sec.name == 'break' else 1
                for k, s in enumerate(range(0, 16, sub)):
                    if breath and last_bar and s >= 12:
                        break
                    m = order[k % len(order)]
                    sig = ins.pluck(midi_to_hz(m), step * sub * 0.9)
                    add(music, bb + s / 4, sig, 0.24, 0.45 if k % 2 else -0.45, rev=0.15, dly=0.2)
                    ev(bb + s / 4, 'arp', si, midi=m, dur=sub / 4, vel=0.6)

            # ---------------- sino
            if 'bell' in sec.layers:
                cm = chord_midis(song, chord, 2)
                for s, m in ((0, cm[0]), (8, cm[2])):
                    add(music, bb + s / 4, ins.bell(midi_to_hz(m), 2 * spb), 0.3, 0.2, rev=0.45, dly=0.25)
                    ev(bb + s / 4, 'bell', si, midi=m, dur=2)

            # ---------------- pluck (contratempo)
            if 'pluck' in sec.layers:
                cm = chord_midis(song, chord, 1)
                for k, s in enumerate((2, 6, 10, 14)):
                    if breath and last_bar and s >= 12:
                        continue
                    m = cm[k % 3]
                    add(music, bb + s / 4, ins.pluck(midi_to_hz(m), step * 2), 0.22, -0.3, rev=0.15)

        # ---------------- melodia (motivos de 2 compassos)
        if 'lead' in sec.layers and sec.motif:
            motif = song.motifs[sec.motif]
            pairs = sec.bars // 2
            for p in range(pairs):
                for k, (nb, dur, deg) in enumerate(motif):
                    beat = sb + p * 8 + nb
                    bar_idx = p * 2 + (1 if nb >= 4 else 0)
                    chord = sec.chords[bar_idx % len(sec.chords)]
                    # cadência: última nota do grupo de 8 compassos fica mais longa
                    d = dur
                    if p % 4 == 3 and k == len(motif) - 1:
                        d = max(dur, 8 - nb)
                    end_beat = sb + sec.bars * 4
                    if nxt is not None and nxt.stage:
                        end_beat -= 1  # respiro antes da nota de fase
                    if beat >= end_beat:
                        continue
                    d = min(d, end_beat - beat)
                    variation = 1 if (p % 2 == 1 and deg in (2, 4) and k % 3 == 0) else 0
                    m = degree_to_midi(song, chord + deg + variation, 1)
                    while m > song.root + 31:
                        m -= 12
                    while m < song.root + 10:
                        m += 12
                    sig = ins.lead(midi_to_hz(m), d * spb * 0.95, song.lead_style)
                    add(music, beat, sig, 0.5, 0.05, rev=0.2, dly=0.28)
                    ev(beat, 'lead', si, midi=m, dur=d)

        beat_cursor += sec.bars * 4

    # golpe final
    add(drums, beat_cursor, crash_s, 0.5, 0, rev=0.3)
    add(drums, beat_cursor, kick_s, 0.9)
    ev(beat_cursor, 'end', len(song.sections) - 1)

    # ---------------- mixagem
    sc_deep = sidechain_gain(n, kick_times, 0.55, 0.14)
    sc_soft = sidechain_gain(n, kick_times, 0.3, 0.12)
    music *= sc_deep
    bassb *= sc_soft
    ir = make_ir(2.6, rng, damp=5200, decay=3.2)
    dly = delay(dly_send, 0.75 * spb, 0.42, taps=5)
    mix = drums * 1.0 + bassb * 0.95 + music * 0.9 + fx * 0.7
    mix += reverb(rev_send + dly * 0.4, ir) * 0.55 + dly * 0.5
    mix = np.stack([highpass(mix[0], 28), highpass(mix[1], 28)])
    # normaliza antes do limitador para ~-14 dB RMS
    rms = np.sqrt(np.mean(mix ** 2)) + 1e-9
    mix *= 10 ** (-13.5 / 20) / rms
    mix = soft_clip(mix, 1.15)
    mix = limiter(mix, ceiling=0.93)
    # fade-out da cauda
    fade = n_samples(TAIL)
    mix[:, -fade:] *= np.linspace(1, 0, fade) ** 2
    events.sort(key=lambda e: (e['beat'], e['role']))
    return RenderResult(mix, events, sections_out, duration, total_beats)
