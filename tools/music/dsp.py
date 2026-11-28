"""Primitivas de síntese e mixagem (numpy/scipy). Tudo em float64, 44,1 kHz."""
from __future__ import annotations

import numpy as np
from scipy import signal

SR = 44100


def midi_to_hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def n_samples(seconds: float) -> int:
    return max(1, int(round(seconds * SR)))


# ----------------------------------------------------------------------------- osciladores

def _polyblep(phase: np.ndarray, dt: np.ndarray) -> np.ndarray:
    """Correção polyBLEP para descontinuidades (reduz aliasing de serra/quadrada)."""
    out = np.zeros_like(phase)
    m1 = phase < dt
    t = phase[m1] / dt[m1]
    out[m1] = t + t - t * t - 1.0
    m2 = phase > 1.0 - dt
    t = (phase[m2] - 1.0) / dt[m2]
    out[m2] = t * t + t + t + 1.0
    return out


def phase_of(freq, n: int, phase0: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    f = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,))
    dt = f / SR
    ph = (phase0 + np.cumsum(dt) - dt[0]) % 1.0
    return ph, dt


def saw(freq, n: int, phase0: float = 0.0) -> np.ndarray:
    ph, dt = phase_of(freq, n, phase0)
    return 2.0 * ph - 1.0 - _polyblep(ph, dt)


def square(freq, n: int, pw: float = 0.5, phase0: float = 0.0) -> np.ndarray:
    ph, dt = phase_of(freq, n, phase0)
    s1 = 2.0 * ph - 1.0 - _polyblep(ph, dt)
    ph2 = (ph + (1 - pw)) % 1.0
    s2 = 2.0 * ph2 - 1.0 - _polyblep(ph2, dt)
    return 0.5 * (s1 - s2)


def sine(freq, n: int, phase0: float = 0.0) -> np.ndarray:
    ph, _ = phase_of(freq, n, phase0)
    return np.sin(2 * np.pi * ph)


def triangle(freq, n: int) -> np.ndarray:
    ph, _ = phase_of(freq, n)
    return 4.0 * np.abs(ph - 0.5) - 1.0


def noise(n: int, rng: np.random.Generator) -> np.ndarray:
    return rng.uniform(-1.0, 1.0, n)


# ----------------------------------------------------------------------------- envelopes

def env_adsr(n: int, a: float, d: float, s: float, r: float, gate: float) -> np.ndarray:
    """Envelope ADSR com nota de `gate` segundos e cauda de release (`n` = total de amostras)."""
    t = np.arange(n) / SR
    e = np.empty(n)
    a = max(a, 1e-4)
    d = max(d, 1e-4)
    att = t < a
    e[att] = t[att] / a
    dec = (t >= a) & (t < a + d)
    e[dec] = 1.0 - (1.0 - s) * (t[dec] - a) / d
    sus = (t >= a + d) & (t < gate)
    e[sus] = s
    # nível no momento em que a nota solta
    if gate < a:
        lvl = gate / a
    elif gate < a + d:
        lvl = 1.0 - (1.0 - s) * (gate - a) / d
    else:
        lvl = s
    rel = t >= gate
    e[rel] = lvl * np.exp(-(t[rel] - gate) / max(r, 1e-3) * 4.0)
    return e


def env_exp(n: int, tau: float, attack: float = 0.002) -> np.ndarray:
    t = np.arange(n) / SR
    e = np.exp(-t / tau)
    if attack > 0:
        e *= np.clip(t / attack, 0, 1)
    return e


# ----------------------------------------------------------------------------- filtros

def lowpass(x: np.ndarray, cutoff: float, q: float = 0.707) -> np.ndarray:
    cutoff = min(cutoff, SR * 0.45)
    b, a = signal.iirfilter(2, cutoff / (SR / 2), btype='lowpass', ftype='butter')
    if q != 0.707:
        b, a = _biquad_lp(cutoff, q)
    return signal.lfilter(b, a, x)


def _biquad_lp(f0: float, q: float):
    w0 = 2 * np.pi * f0 / SR
    alpha = np.sin(w0) / (2 * q)
    cosw = np.cos(w0)
    b = np.array([(1 - cosw) / 2, 1 - cosw, (1 - cosw) / 2])
    a = np.array([1 + alpha, -2 * cosw, 1 - alpha])
    return b / a[0], a / a[0]


def highpass(x: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    b, a = signal.butter(order, cutoff / (SR / 2), btype='highpass')
    return signal.lfilter(b, a, x)


def bandpass(x: np.ndarray, lo: float, hi: float, order: int = 2) -> np.ndarray:
    b, a = signal.butter(order, [lo / (SR / 2), min(hi, SR * 0.45) / (SR / 2)], btype='bandpass')
    return signal.lfilter(b, a, x)


def bright_env(x: np.ndarray, low_cut: float, env: np.ndarray, q: float = 0.9) -> np.ndarray:
    """Filtro que "abre e fecha": mistura a versão escura com a original segundo o envelope."""
    dark = lowpass(x, low_cut, q)
    return dark + np.clip(env, 0, 1) * (x - dark)


def sweep_lowpass(x: np.ndarray, f_start: float, f_end: float, steps: int = 24) -> np.ndarray:
    """Filtro passa-baixa que varre a frequência ao longo do sinal (para riser/build)."""
    n = len(x)
    out = np.zeros(n)
    edges = np.linspace(0, n, steps + 1).astype(int)
    freqs = np.geomspace(f_start, f_end, steps)
    zi = None
    for k in range(steps):
        b, a = _biquad_lp(freqs[k], 0.9)
        seg = x[edges[k]:edges[k + 1]]
        if zi is None:
            zi = signal.lfilter_zi(b, a) * 0
        y, zi = signal.lfilter(b, a, seg, zi=zi)
        out[edges[k]:edges[k + 1]] = y
    return out


# ----------------------------------------------------------------------------- efeitos

def make_ir(seconds: float, rng: np.random.Generator, damp: float = 6000.0, decay: float = 3.0) -> np.ndarray:
    """Resposta ao impulso sintética estéreo (ruído com decaimento exponencial, escurecida)."""
    n = n_samples(seconds)
    t = np.arange(n) / SR
    env = np.exp(-t * decay / seconds * 2.2)
    ir = np.stack([noise(n, rng) * env, noise(n, rng) * env])
    ir = np.stack([lowpass(ir[0], damp), lowpass(ir[1], damp)])
    ir[:, : n_samples(0.012)] *= np.linspace(0, 1, n_samples(0.012))  # pré-delay suave
    ir /= np.sqrt((ir ** 2).sum(axis=1, keepdims=True))
    return ir


def reverb(stereo: np.ndarray, ir: np.ndarray) -> np.ndarray:
    n = stereo.shape[1]
    out = np.zeros((2, n + ir.shape[1] - 1))
    for c in range(2):
        out[c] = signal.fftconvolve(stereo[c], ir[c])
    return out[:, :n]


def delay(stereo: np.ndarray, seconds: float, feedback: float, taps: int = 4, pingpong: bool = True) -> np.ndarray:
    n = stereo.shape[1]
    d = n_samples(seconds)
    out = np.zeros_like(stereo)
    g = 1.0
    for k in range(1, taps + 1):
        g *= feedback
        sh = d * k
        if sh >= n:
            break
        if pingpong and k % 2 == 1:
            out[0, sh:] += g * stereo[1, : n - sh]
            out[1, sh:] += g * stereo[0, : n - sh]
        else:
            out[:, sh:] += g * stereo[:, : n - sh]
    return out


def pan(mono: np.ndarray, p: float) -> np.ndarray:
    """p em -1 (esquerda) .. 1 (direita), lei de potência constante."""
    ang = (p + 1) * np.pi / 4
    return np.stack([mono * np.cos(ang), mono * np.sin(ang)])


def sidechain_gain(n: int, kick_times: list[float], depth: float, release: float) -> np.ndarray:
    """Ganho que "abaixa" no instante de cada bumbo e volta em `release` segundos."""
    g = np.ones(n)
    rel = n_samples(release * 3)
    curve = 1 - depth * np.exp(-np.arange(rel) / SR / release)
    att = n_samples(0.004)
    curve[:att] = np.minimum(curve[:att], 1 - depth * np.linspace(0, 1, att))
    for kt in kick_times:
        s = n_samples(kt)
        if s >= n:
            continue
        e = min(n, s + rel)
        g[s:e] = np.minimum(g[s:e], curve[: e - s])
    return g


def soft_clip(x: np.ndarray, drive: float = 1.0) -> np.ndarray:
    return np.tanh(x * drive) / np.tanh(drive)


def limiter(stereo: np.ndarray, ceiling: float = 0.93, lookahead: float = 0.004, release: float = 0.08) -> np.ndarray:
    """Limitador de pico com antecipação: nunca passa do teto."""
    from scipy.ndimage import maximum_filter1d
    peak = np.max(np.abs(stereo), axis=0)
    la = n_samples(lookahead)
    peak = maximum_filter1d(peak, size=2 * la + 1)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    # suaviza a recuperação (o ganho só sobe devagar)
    a = np.exp(-1.0 / (release * SR))
    smooth = signal.lfilter([1 - a], [1, -a], need - 1.0) + 1.0
    gain = np.minimum(need, smooth)
    out = stereo * gain
    return np.clip(out, -ceiling, ceiling)


def rms_db(x: np.ndarray) -> float:
    return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)
