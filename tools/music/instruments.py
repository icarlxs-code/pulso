"""Instrumentos sintetizados: bateria, baixo, pads, leads, arpejos e efeitos. Retornam mono ou estéreo."""
from __future__ import annotations

import numpy as np

from dsp import (
    SR, bandpass, bright_env, env_adsr, env_exp, highpass, lowpass, midi_to_hz, n_samples, noise,
    pan, saw, sine, soft_clip, square, sweep_lowpass, triangle,
)


# ----------------------------------------------------------------------------- bateria

def kick(rng, length=0.5, f_end=46.0, f_start=150.0, punch=1.0, tau=0.22):
    n = n_samples(length)
    t = np.arange(n) / SR
    f = f_end + (f_start - f_end) * np.exp(-t / 0.028)
    body = sine(f, n) * env_exp(n, tau, attack=0.0008)
    click = highpass(noise(n_samples(0.006), rng), 2500) * np.linspace(1, 0, n_samples(0.006))
    body[: len(click)] += click * 0.35 * punch
    return soft_clip(body * 1.25, 1.4)


def snare(rng, length=0.32, tone=190.0, snappy=0.8):
    n = n_samples(length)
    t = np.arange(n) / SR
    body = (sine(tone * (1 + 0.4 * np.exp(-t / 0.01)), n) * 0.6 + sine(tone * 1.72, n) * 0.25) * env_exp(n, 0.06)
    nz = bandpass(noise(n, rng), 1200, 9000) * env_exp(n, 0.13) * snappy
    return soft_clip(body + nz, 1.2) * 0.9


def clap(rng, length=0.45):
    n = n_samples(length)
    nz = bandpass(noise(n, rng), 900, 4200)
    env = np.zeros(n)
    for k, off in enumerate([0.0, 0.011, 0.022, 0.031]):
        s = n_samples(off)
        seg = env_exp(n - s, 0.012 if k < 3 else 0.16, attack=0.0005)
        env[s:] = np.maximum(env[s:], seg * (1.0 if k == 3 else 0.85))
    return nz * env * 1.6


def hat(rng, open_=False, length=None):
    length = length or (0.42 if open_ else 0.07)
    n = n_samples(length)
    metal = sum(square(f, n) for f in (3150, 4270, 5340, 6800, 8120)) * 0.15
    nz = noise(n, rng) * 0.7 + metal
    out = highpass(nz, 7200, order=4) * env_exp(n, 0.16 if open_ else 0.018, attack=0.0008)
    return out * (0.9 if open_ else 1.0)


def shaker(rng, length=0.12):
    n = n_samples(length)
    t = np.arange(n) / SR
    env = np.clip(t / 0.018, 0, 1) * np.exp(-t / 0.035)
    return bandpass(noise(n, rng), 5500, 12000) * env * 0.9


def crash(rng, length=2.6):
    n = n_samples(length)
    metal = sum(square(f, n) for f in (2210, 3170, 4380, 5940, 7310, 9120)) * 0.08
    nz = noise(n, rng) * 0.8 + metal
    return highpass(nz, 3800, order=2) * env_exp(n, 0.75, attack=0.001) * 0.7


def tom(rng, pitch=110.0, length=0.4):
    n = n_samples(length)
    t = np.arange(n) / SR
    f = pitch * (1 + 0.5 * np.exp(-t / 0.03))
    return soft_clip(sine(f, n) * env_exp(n, 0.16) * 1.2, 1.3)


def rim(rng, length=0.08):
    n = n_samples(length)
    return (bandpass(noise(n, rng), 1600, 5200) * 0.6 + sine(1700, n) * 0.4) * env_exp(n, 0.012)


# ----------------------------------------------------------------------------- efeitos

def riser(rng, seconds, top=9000.0):
    n = n_samples(seconds)
    t = np.arange(n) / SR
    nz = noise(n, rng)
    swept = sweep_lowpass(nz, 300, top, steps=32)
    env = (t / seconds) ** 2
    tone = sine(220 * 2 ** (2.5 * t / seconds), n) * 0.15 * env
    return (swept * env * 0.6 + tone)


def impact(rng, length=1.8):
    n = n_samples(length)
    t = np.arange(n) / SR
    boom = sine(42 + 30 * np.exp(-t / 0.08), n) * env_exp(n, 0.55)
    nz = lowpass(noise(n, rng), 1800) * env_exp(n, 0.25)
    return soft_clip(boom * 1.3 + nz * 0.5, 1.3)


def downlifter(rng, seconds=1.5):
    n = n_samples(seconds)
    t = np.arange(n) / SR
    nz = sweep_lowpass(noise(n, rng), 8000, 200, steps=24)
    return nz * np.exp(-t / (seconds * 0.45)) * 0.5


# ----------------------------------------------------------------------------- tonais

def bass(freq, gate, style='pluck'):
    rel = 0.06
    n = n_samples(gate + rel)
    if style == 'sub':
        body = sine(freq, n) + 0.25 * sine(freq * 2, n)
        return body * env_adsr(n, 0.005, 0.1, 0.9, rel, gate) * 0.9
    if style == 'reese':
        x = saw(freq * 0.997, n) + saw(freq * 1.004, n) + 0.6 * sine(freq, n)
        x = lowpass(x, 650, 0.9)
        return soft_clip(x * env_adsr(n, 0.01, 0.2, 0.85, rel, gate) * 0.55, 1.6)
    # pluck: serra com brilho que decai + sub
    x = saw(freq, n) * 0.7 + square(freq, n, 0.5) * 0.25
    bright = env_exp(n, 0.07)
    x = bright_env(x, 260, bright * 0.85)
    x = lowpass(x, 2200)
    sub = sine(freq, n) * 0.6
    return (x + sub) * env_adsr(n, 0.003, 0.18, 0.7, rel, gate) * 0.8


def lead(freq, gate, style='square', vibrato=True):
    rel = 0.18
    n = n_samples(gate + rel)
    t = np.arange(n) / SR
    f = np.full(n, freq)
    if vibrato:
        depth = np.clip((t - 0.16) / 0.25, 0, 1) * 0.0085
        f = f * (1 + depth * np.sin(2 * np.pi * 5.4 * t))
    if style == 'saw':
        x = saw(f, n) * 0.55 + saw(f * 1.006, n) * 0.45
    elif style == 'soft':
        x = triangle(f, n) * 0.7 + sine(f * 2, n) * 0.2
    else:
        x = square(f, n, 0.42) * 0.8 + saw(f * 0.5, n) * 0.15
    env = env_adsr(n, 0.008, 0.25, 0.78, rel, gate)
    x = bright_env(x, 1400, env_exp(n, 0.35) * 0.6 + 0.3)
    return lowpass(x, 5200) * env * 0.5


def pluck(freq, gate, bright=0.9):
    rel = 0.25
    n = n_samples(min(gate, 0.6) + rel)
    x = saw(freq, n) * 0.6 + saw(freq * 2.003, n) * 0.25
    x = bright_env(x, 500, env_exp(n, 0.09) * bright)
    return lowpass(x, 6000) * env_exp(n, 0.32, attack=0.002) * 0.6


def bell(freq, gate):
    n = n_samples(gate + 0.8)
    t = np.arange(n) / SR
    idx = 2.4 * np.exp(-t / 0.25)
    mod = np.sin(2 * np.pi * freq * 3.5 * t) * idx
    car = np.sin(2 * np.pi * freq * t + mod)
    return car * env_exp(n, 0.65, attack=0.002) * 0.4


def pad(freqs, gate, voices=5, spread=0.18, cutoff=2600.0, rng=None):
    """Pad supersaw estéreo para um acorde (lista de frequências)."""
    rel = 0.9
    n = n_samples(gate + rel)
    out = np.zeros((2, n))
    rng = rng or np.random.default_rng(7)
    for f in freqs:
        for v in range(voices):
            det = 2 ** ((spread * (v - (voices - 1) / 2) / ((voices - 1) / 2 or 1)) / 12)
            x = saw(f * det, n, phase0=rng.random())
            p = (v / (voices - 1) * 2 - 1) * 0.8 if voices > 1 else 0
            out += pan(x, p)
    out /= max(1, len(freqs) * voices) ** 0.5
    env = env_adsr(n, 0.35, 0.5, 0.8, rel, gate)
    out = np.stack([lowpass(out[0], cutoff), lowpass(out[1], cutoff)]) * env * 0.35
    return out


def stab(freqs, gate, kind='organ'):
    """Acorde curto (estilo piano/órgão de house)."""
    rel = 0.12
    n = n_samples(gate + rel)
    x = np.zeros(n)
    for f in freqs:
        if kind == 'organ':
            x += sine(f, n) * 0.6 + sine(f * 2, n) * 0.35 + sine(f * 3, n) * 0.18 + sine(f * 4.01, n) * 0.1
        else:
            x += saw(f, n) * 0.4 + square(f * 1.002, n) * 0.2
    x /= max(1, len(freqs)) ** 0.6
    env = env_adsr(n, 0.004, 0.16, 0.45, rel, gate)
    return bright_env(x, 900, env_exp(n, 0.12) * 0.9) * env * 0.55


def chord_freqs(midis):
    return [midi_to_hz(m) for m in midis]
