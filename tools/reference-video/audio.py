import sys, json, numpy as np
def load(k):
    return np.fromfile(f'{k}.f32', np.float32)
def flux(x, sr=44100, n=2048, hop=256):
    win = np.hanning(n).astype(np.float32)
    frames = 1 + (len(x) - n) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(frames)[:, None]
    S = np.abs(np.fft.rfft(x[idx] * win, axis=1))
    f = np.fft.rfftfreq(n, 1 / sr)
    L = np.log1p(S * 10)
    D = np.maximum(0, np.diff(L, axis=0, prepend=L[:1]))
    bands = {'low': (30, 150), 'mid': (150, 2000), 'high': (2000, 10000), 'all': (30, 10000)}
    out = {}
    for b, (a, z) in bands.items():
        m = (f >= a) & (f < z)
        e = D[:, m].sum(axis=1)
        # normaliza pela média local (4 s)
        k = int(4 * sr / hop)
        ker = np.ones(k) / k
        loc = np.convolve(e, ker, mode='same') + 1e-9
        out[b] = e / loc
    t = (np.arange(frames) * hop + n / 2) / sr
    return t, out, S, f
def onsets(t, e, thr=1.6):
    pk = []
    for i in range(2, len(e) - 2):
        if e[i] > thr and e[i] >= e[i - 1] and e[i] > e[i + 1] and e[i] == e[max(0, i - 8):i + 9].max():
            pk.append(t[i])
    return np.array(pk)
