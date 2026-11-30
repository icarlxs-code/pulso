"""Análise de cada faixa separada: eventos musicais com instante, fim, altura, força e confiança.

Voz: sílabas (ataques de consoante/vogal, retomada de voz, troca de nota), vogais sustentadas, melismas,
pausas, sequências rápidas. Bateria: bumbo, caixa, chimbal, pratos, viradas. Baixo: ataques e notas.
Outros (instrumentos/melodia): ataques, notas sustentadas, riffs/arpejos, efeitos.
Tudo com librosa (ISC) + NumPy/SciPy; altura por pYIN.
"""
import numpy as np
import librosa
from scipy.ndimage import maximum_filter1d, median_filter, uniform_filter1d

SR_A = 22050       # taxa da análise espectral
HOP = 256          # ~11,6 ms
HOP_P = 512        # pYIN, ~23 ms


def _mono(x: np.ndarray, sr: int) -> np.ndarray:
    y = x.mean(0) if x.ndim == 2 else x
    return librosa.resample(y.astype(np.float32), orig_sr=sr, target_sr=SR_A) if sr != SR_A else y.astype(np.float32)


def _picos(env: np.ndarray, rel: float, dist_s: float, piso: float) -> np.ndarray:
    """Picos acima de uma média local (adaptativo) e de um piso absoluto."""
    w = max(3, int(1.5 * SR_A / HOP))
    loc = uniform_filter1d(env, w) + 1e-9
    mx = maximum_filter1d(env, max(3, int(dist_s * SR_A / HOP)))
    ok = (env == mx) & (env > loc * rel) & (env > piso)
    return np.flatnonzero(ok)


def refinar(y44: np.ndarray, t: float, sr: int = 44100) -> float:
    """Instante do ataque na amostra: bloco de 1 ms onde a energia mais sobe (perto da estimativa)."""
    B = sr // 1000
    i0, i1 = int((t - 0.03) * sr), int((t + 0.02) * sr)
    if i0 < 6 * B or i1 >= len(y44):
        return t
    seg = y44[i0 - 6 * B:i1]
    nb = len(seg) // B
    e = (seg[:nb * B].reshape(nb, B) ** 2).sum(1) + 1e-12
    best, bk = -np.inf, -1
    peak = e.max()
    centro = 6 + (t - i0 / sr) * 1000
    for k in range(6, nb - 2):
        r = max(e[k], e[k + 1], e[k + 2]) / max(e[k - 4:k].max(), 1e-12)
        if r < 2.0:
            continue
        sc = np.log(r) + 0.7 * np.log(max(e[k], e[k + 1], e[k + 2]) / peak) - 0.02 * abs(k - centro)
        if sc > best:
            best, bk = sc, k
    return t if bk < 0 else (i0 - 6 * B + bk * B + B / 2) / sr


def _rms(y: np.ndarray) -> np.ndarray:
    return librosa.feature.rms(y=y, frame_length=1024, hop_length=HOP, center=True)[0]


def _clareza(stem_rms: np.ndarray, mix_rms: np.ndarray) -> np.ndarray:
    """Quanto a faixa aparece na mistura (0..1), suavizado em ~1 s."""
    w = int(1.0 * SR_A / HOP)
    s = uniform_filter1d(stem_rms ** 2, w)
    m = uniform_filter1d(mix_rms ** 2, w) + 1e-12
    return np.sqrt(np.clip(s / m, 0, 1))


def _f2t(i):
    return i * HOP / SR_A


def bateria(y: np.ndarray, y44: np.ndarray, clar: np.ndarray) -> tuple[list, list]:
    S = np.abs(librosa.stft(y, n_fft=1024, hop_length=HOP))
    f = librosa.fft_frequencies(sr=SR_A, n_fft=1024)
    env = librosa.onset.onset_strength(S=librosa.amplitude_to_db(S, ref=np.max), sr=SR_A, hop_length=HOP)
    p95 = np.percentile(env, 95) + 1e-9
    idx = _picos(env, 1.6, 0.05, p95 * 0.15)
    bands = {'low': f < 150, 'mid': (f >= 150) & (f < 3000), 'high': f >= 5000}
    P = {k: (S[m] ** 2).sum(0) for k, m in bands.items()}
    ev = []
    for i in idx:
        a, b = max(0, i - 4), i - 1
        d = {k: max(0.0, P[k][i:i + 5].mean() - P[k][a:b + 1].mean() if b >= a else P[k][i:i + 5].mean()) for k in P}
        tot = sum(d.values()) + 1e-12
        lo, mi, hi = d['low'] / tot, d['mid'] / tot, d['high'] / tot
        # duração do agudo (prato soa muito mais que o chimbal)
        h = P['high'][i:i + int(0.8 * SR_A / HOP)]
        dec = (np.argmax(h < h.max() * 0.2) if (h < h.max() * 0.2).any() else len(h)) * HOP / SR_A
        if lo > 0.45:
            tipo = 'kick'
        elif hi > 0.55:
            tipo = 'cymbal' if dec > 0.35 else 'hihat'
        else:
            tipo = 'snare'
        t = refinar(y44, _f2t(i))
        forca = float(min(1.0, env[i] / p95))
        ev.append({'t': t, 'fonte': 'drums', 'tipo': tipo, 'forca': forca * float(0.4 + 0.6 * clar[min(i, len(clar) - 1)]),
                   'confianca': float(min(1.0, 0.4 + 0.6 * forca)), 'bandas': (1 if lo > 0.25 else 0) | (2 if mi > 0.25 else 0) | (4 if hi > 0.25 else 0)})
    # viradas: 4+ golpes (sem chimbal) com até 0,14 s entre eles
    viradas = []
    golpes = [e for e in ev if e['tipo'] in ('snare', 'kick')]
    k = 0
    while k < len(golpes):
        j = k
        while j + 1 < len(golpes) and golpes[j + 1]['t'] - golpes[j]['t'] <= 0.14:
            j += 1
        if j - k >= 3:
            viradas.append({'inicio': golpes[k]['t'], 'fim': golpes[j]['t']})
            for e in golpes[k:j + 1]:
                e['virada'] = True
        k = j + 1
    return ev, viradas


def _pitch(y: np.ndarray, fmin: float, fmax: float):
    f0, voiced, prob = librosa.pyin(y, fmin=fmin, fmax=fmax, sr=SR_A, frame_length=2048, hop_length=HOP_P, fill_na=np.nan)
    t = librosa.times_like(f0, sr=SR_A, hop_length=HOP_P)
    midi = librosa.hz_to_midi(f0)
    return t, midi, voiced, prob


def _amostra(tp: np.ndarray, v: np.ndarray, t0: float, t1: float) -> np.ndarray:
    m = (tp >= t0) & (tp < t1)
    return v[m]


def vogais_longas(y: np.ndarray, tp: np.ndarray, midi: np.ndarray, prob: np.ndarray, minimo: float = 0.55) -> list:
    """Vogal esticada ("aaaaaa"): voz contínua com o mesmo timbre, sem consoante no meio, por `minimo` s ou mais.

    O detector de sílabas quebrava essas vogais em vários pedaços (o vibrato e as pequenas ondas de volume
    pareciam ataques novos). Aqui a vogal só termina quando a voz some, quando o timbre muda (consoante ou
    outra vogal: salto no MFCC) ou quando o volume cai de verdade (menos de 40% do pico recente). Vibrato e
    deslize de altura não quebram: a nota longa acompanha a voz (e vira curva se ela subir ou descer).
    Devolve [(inicio, fim, altura_inicio, altura_fim)].
    """
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=HOP_P)[0]
    n = min(len(rms), len(tp), len(prob))
    if n < 10:
        return []
    rms = rms[:n]
    mf = librosa.feature.mfcc(y=y, sr=SR_A, n_mfcc=14, n_fft=2048, hop_length=HOP_P)[1:, :n]
    mf = mf / (np.linalg.norm(mf, axis=0, keepdims=True) + 1e-9)
    flux = np.zeros(n)
    flux[2:] = 1 - np.sum(mf[:, 2:] * mf[:, :-2], axis=0)
    ref = np.percentile(rms[rms > 0], 95) + 1e-9 if (rms > 0).any() else 1.0
    m = midi[:n]
    voz_on = (prob[:n] > 0.25) & (rms > ref * 0.1) & ~np.isnan(m)
    if voz_on.sum() < 20:
        return []
    lim = float(np.percentile(flux[voz_on], 80))
    out = []
    i = 0
    while i < n:
        if not voz_on[i]:
            i += 1
            continue
        j, ruim, pk, k = i, 0, rms[i], i + 1
        while k < n:
            pk = max(pk * 0.995, rms[k])
            quebra = (not voz_on[k]) or flux[k] > lim or rms[k] < pk * 0.4
            ruim = ruim + 1 if quebra else 0
            # voz forte com vibrato: a altura "pisca"; enquanto o volume segue forte, aguenta mais quadros
            forte = rms[k] > pk * 0.5
            if ruim >= (4 if forte else 2):
                break
            if not quebra:
                j = k
            k += 1
        if (j - i) * HOP_P / SR_A >= minimo:
            seg = m[i:j + 1]
            seg = median_filter(np.nan_to_num(seg, nan=float(np.nanmedian(seg))), 5)
            q = max(1, len(seg) // 3)
            out.append((float(tp[i]), float(tp[j]), float(np.median(seg[:q])), float(np.median(seg[-q:]))))
        i = max(j, i) + 1
    return out


def voz(y: np.ndarray, y44: np.ndarray, clar: np.ndarray) -> tuple[list, list, dict]:
    rms = _rms(y)
    if rms.max() < 1e-4:
        return [], [], {}
    ref = np.percentile(rms[rms > 0], 95) + 1e-9
    ativo = rms > ref * 0.12
    # até ~2 kHz (Dó 7): nota aguda esticada (belting, falsete) — antes ia até 1 kHz e a nota mais alta ficava de fora
    tp, midi, voiced, prob = _pitch(y, 80, 2000)
    # (a) ataques espectrais na faixa da voz
    env = librosa.onset.onset_strength(y=y, sr=SR_A, hop_length=HOP, fmax=5000)
    p95 = np.percentile(env, 95) + 1e-9
    cand = {int(i): float(env[i] / p95) for i in _picos(env, 1.4, 0.06, p95 * 0.12) if ativo[i]}
    origem = {i: 'ataque' for i in cand}
    # (b) voz voltando (sem voz → com voz)
    vp = np.interp(np.arange(len(rms)) * HOP / SR_A, tp, prob)
    for i in np.flatnonzero((vp[1:] > 0.5) & (vp[:-1] <= 0.5)) + 1:
        if ativo[min(i + 2, len(ativo) - 1)] and int(i) not in cand:
            cand[int(i)] = 0.5
            origem[int(i)] = 'voz'
    # (c) troca de nota sustentada (melisma ou nova sílaba sem consoante)
    mf = np.interp(np.arange(len(rms)) * HOP / SR_A, tp, np.nan_to_num(midi, nan=0.0))
    w = int(0.07 * SR_A / HOP)
    for i in range(w, len(mf) - w):
        a, b = mf[i - w:i], mf[i:i + w]
        if (a > 0).all() and (b > 0).all() and abs(np.median(b) - np.median(a)) > 1.2 and np.std(b) < 0.5:
            if not any(abs(i - c) < w for c in cand):
                cand[i] = 0.35
                origem[i] = 'nota'  # troca de nota sem consoante: melisma (várias notas na mesma vogal)
    # (d) vale de energia dentro da voz (consoante entre sílabas)
    sm = uniform_filter1d(rms, 3)
    for i in range(3, len(sm) - 3):
        if sm[i] < sm[i - 3:i + 4].max() * 0.55 and sm[i] == sm[i - 3:i + 4].min() and ativo[i]:
            j = i + int(np.argmax(sm[i:i + 6]))
            if not any(abs(j - c) < w for c in cand):
                cand[j] = 0.3
                origem[j] = 'consoante'
    idx = sorted(cand)
    # junta candidatos a menos de 70 ms
    pts = []
    for i in idx:
        if pts and (i - pts[-1][0]) * HOP / SR_A < 0.07:
            if cand[i] > pts[-1][1]:
                pts[-1] = (pts[-1][0], cand[i])
            continue
        pts.append((i, cand[i]))
    ev = []
    for n, (i, s) in enumerate(pts):
        t0 = _f2t(i)
        nxt = _f2t(pts[n + 1][0]) if n + 1 < len(pts) else t0 + 2.0
        # fim: próxima sílaba, ou a voz some (energia < 30% do pico da sílaba ou sem voz por 80 ms)
        j = i
        pk = rms[i:i + 4].max()
        lim = int(nxt * SR_A / HOP)
        falta = 0
        while j < min(lim, len(rms) - 1):
            j += 1
            if rms[j] < pk * 0.3:
                break
            falta = falta + 1 if vp[j] < 0.3 else 0
            if falta * HOP / SR_A > 0.08:
                break
        t1 = _f2t(j)
        dur = t1 - t0
        notas = _amostra(tp, midi, t0, t1)
        notas = notas[~np.isnan(notas)] if len(notas) else notas
        alt = float(np.median(notas)) if len(notas) else None
        # estabilidade com folga de vibrato (±0,8 semitom): vogal segurada com vibrato continua sustentada
        estab = float(np.mean(np.abs(notas - alt) < 0.8)) if len(notas) and alt is not None else 0.0
        faixa = float(np.ptp(notas)) if len(notas) > 2 else 0.0
        alt_fim = float(np.median(notas[-max(1, len(notas) // 3):])) if len(notas) >= 3 else alt
        t = refinar(y44, t0)
        ev.append({
            't': t, 'fim': t1, 'fonte': 'vocals', 'tipo': 'vocal',
            'forca': float(min(1.0, (0.5 * min(1.0, s) + 0.5 * pk / ref)) * (0.4 + 0.6 * clar[min(i, len(clar) - 1)])),
            'confianca': float(min(1.0, 0.3 + 0.4 * min(1.0, s) + 0.3 * (np.mean(_amostra(tp, prob, t0, t1)) if len(notas) else 0))),
            'altura': alt, 'alturaFim': alt_fim, 'estabilidade': estab, 'duracao': dur,
            'sustentada': bool(dur >= 0.45 and estab >= 0.5),
            'melisma': bool(origem.get(i) == 'nota' or (faixa > 2.0 and dur >= 0.3 and estab < 0.55)),
            'silaba': True,
            '_origem': origem.get(i, 'ataque'),
        })
    # vogal que continua em outra nota sem consoante (melisma/deslize) é a mesma nota longa: junta, e a nota
    # longa guarda para onde a voz foi (vira curva no chart)
    juntos = []
    for e in ev:
        p = juntos[-1] if juntos else None
        if p is not None and e['_origem'] == 'nota' and e['t'] - p['fim'] < 0.04 and p.get('altura') is not None:
            p['fim'] = e['fim']
            p['duracao'] = p['fim'] - p['t']
            p['alturaFim'] = e.get('alturaFim') or e.get('altura') or p.get('alturaFim')
            p['sustentada'] = bool(p['duracao'] >= 0.45)
            p['melisma'] = True
            continue
        juntos.append(e)
    ev = juntos
    # falsete / nota aguda segurada: as notas mais altas do cantor (15% de cima) seguradas por 0,35 s ou mais
    alturas = [e['altura'] for e in ev if e.get('altura') is not None]
    if len(alturas) >= 10:
        agudo = float(np.percentile(alturas, 85))
        for e in ev:
            if e.get('altura') is not None and e['altura'] >= agudo and e['duracao'] >= 0.35 and e['estabilidade'] >= 0.4:
                e['sustentada'] = True
                e['falsete'] = True
    # notas sustentadas medidas direto na altura (pYIN): voz afinada contínua (lacunas de até ~0,1 s) na mesma
    # nota (até 1,5 semitom, vibrato incluído), a partir de 0,42 s — o mínimo de nota longa no Extremo. Medido na
    # seresta do jogador: pega as vogais esticadas que o critério de timbre perdia.
    rms_p = librosa.feature.rms(y=y, frame_length=2048, hop_length=HOP_P)[0]
    nP = min(len(rms_p), len(tp))
    refp = np.percentile(rms_p[:nP][rms_p[:nP] > 0], 95) + 1e-9 if (rms_p[:nP] > 0).any() else 1.0
    onp = (prob[:nP] > 0.3) & (rms_p[:nP] > 0.1 * refp) & ~np.isnan(midi[:nP])
    extra = []
    i = 0
    while i < nP:
        if not onp[i]:
            i += 1
            continue
        j, k, g, buf = i, i + 1, 0, [midi[i]]
        while k < nP and g <= 4:
            if onp[k]:
                if abs(midi[k] - np.median(buf[-10:])) > 1.5:
                    break
                j, g = k, 0
                buf.append(midi[k])
            else:
                g += 1
            k += 1
        if tp[j] - tp[i] >= 0.42:
            q = max(1, len(buf) // 3)
            extra.append((float(tp[i]), float(tp[j]) + 0.05, float(np.median(buf[:q])), float(np.median(buf[-q:]))))
        i = j + 1
    vl = vogais_longas(y, tp, midi, prob)
    for x in extra:
        if not any(x[0] < b and x[1] > a for a, b, _, _ in vl):
            vl.append(x)
    # vogal esticada ("aaaaaa") = UMA nota longa do começo ao fim: a sílaba que a abre vai até o fim da vogal
    # e os pedaços que o detector de sílabas criou dentro dela (vibrato, ondas de volume) saem
    for v0, v1, a0, a1 in sorted(vl):
        dono = None
        for e in ev:
            if v0 - 0.3 <= e['t'] <= v0 + 0.12 and (dono is None or abs(e['t'] - v0) < abs(dono['t'] - v0)):
                dono = e
        if dono is None:
            dono = {'t': refinar(y44, v0), 'fonte': 'vocals', 'tipo': 'vocal', 'forca': 0.5, 'confianca': 0.6,
                    'silaba': True, '_origem': 'vogal'}
            ev.append(dono)
        dono.update({'fim': v1, 'duracao': v1 - dono['t'], 'altura': a0, 'alturaFim': a1, 'estabilidade': 1.0,
                     'sustentada': True, 'vogalLonga': True})
        dono['confianca'] = max(dono.get('confianca', 0.5), 0.6)
        ev[:] = [e for e in ev if e is dono or not (dono['t'] + 0.06 < e['t'] < v1 - 0.02)]
    ev.sort(key=lambda e: e['t'])
    for e in ev:
        e.pop('_origem', None)
    # sequências de sílabas rápidas
    for a in range(len(ev) - 2):
        if ev[a + 2]['t'] - ev[a]['t'] < 0.42:
            for e in ev[a:a + 3]:
                e['rapida'] = True
    # pausas da voz (silêncio de 0,35 s ou mais entre trechos cantados)
    pausas = []
    k = 0
    while k < len(ativo):
        if not ativo[k]:
            j = k
            while j < len(ativo) and not ativo[j]:
                j += 1
            if (j - k) * HOP / SR_A >= 0.35:
                pausas.append({'inicio': _f2t(k), 'fim': _f2t(j)})
            k = j
        else:
            k += 1
    return ev, pausas, {'tp': tp, 'midi': midi}


def instrumento(y: np.ndarray, y44: np.ndarray, clar: np.ndarray, fonte: str, fmin: float, fmax: float) -> tuple[list, list]:
    rms = _rms(y)
    if rms.max() < 1e-4:
        return [], []
    ref = np.percentile(rms[rms > 0], 95) + 1e-9
    env = librosa.onset.onset_strength(y=y, sr=SR_A, hop_length=HOP)
    p95 = np.percentile(env, 95) + 1e-9
    idx = _picos(env, 1.5, 0.06, p95 * 0.15)
    tp, midi, voiced, prob = _pitch(y, fmin, fmax)
    flat = librosa.feature.spectral_flatness(y=y, hop_length=HOP)[0]
    ev = []
    for n, i in enumerate(idx):
        t0 = _f2t(i)
        nxt = _f2t(idx[n + 1]) if n + 1 < len(idx) else t0 + 3
        pk = rms[i:i + 5].max()
        j = i
        while j < min(int(nxt * SR_A / HOP), len(rms) - 1) and rms[j] >= pk * 0.35:
            j += 1
        t1 = _f2t(j)
        notas = _amostra(tp, midi, t0 + 0.02, min(t1, t0 + 0.25))
        notas = notas[~np.isnan(notas)] if len(notas) else notas
        alt = float(np.median(notas)) if len(notas) >= 2 else None
        todas = _amostra(tp, midi, t0, t1)
        todas = todas[~np.isnan(todas)] if len(todas) else todas
        estab = float(np.mean(np.abs(todas - alt) < 0.6)) if alt is not None and len(todas) else 0.0
        efeito = bool(flat[i:i + 5].mean() > 0.3 and alt is None)
        forca = float(min(1.0, env[i] / p95))
        tipo = 'bass' if fonte == 'bass' else ('other' if efeito else 'melodic')
        ev.append({
            't': refinar(y44, t0), 'fim': t1, 'fonte': fonte, 'tipo': tipo,
            'forca': forca * float(0.4 + 0.6 * clar[min(i, len(clar) - 1)]),
            'confianca': float(min(1.0, 0.35 + 0.45 * forca + (0.2 if alt is not None else 0))),
            'altura': alt, 'estabilidade': estab, 'duracao': t1 - t0,
            'sustentada': bool(t1 - t0 >= 0.5 and estab >= 0.5), 'efeito': efeito,
        })
    # riffs e arpejos: 4+ ataques com intervalo regular (±20%) de até 0,3 s
    seqs = []
    k = 0
    while k < len(ev) - 3:
        d0 = ev[k + 1]['t'] - ev[k]['t']
        j = k + 1
        while j + 1 < len(ev) and d0 <= 0.3 and abs((ev[j + 1]['t'] - ev[j]['t']) - d0) <= 0.2 * d0:
            j += 1
        if j - k >= 3 and d0 <= 0.3:
            alts = [e['altura'] for e in ev[k:j + 1] if e['altura'] is not None]
            mud = sum(1 for a, b in zip(alts, alts[1:]) if abs(a - b) > 0.5)
            tipo = 'arpejo' if alts and mud >= len(alts) * 0.6 else 'riff'
            seqs.append({'inicio': ev[k]['t'], 'fim': ev[j]['t'], 'tipo': tipo, 'fonte': fonte})
            for e in ev[k:j + 1]:
                e['sequencia'] = tipo
            k = j
        else:
            k += 1
    return ev, seqs


def envelope(y: np.ndarray, hz: int = 20) -> list:
    """Energia da faixa a 20 Hz (para o editor), 0..1."""
    r = _rms(y)
    n = int(len(r) * HOP / SR_A * hz)
    t = np.arange(n) / hz
    v = np.interp(t, np.arange(len(r)) * HOP / SR_A, r)
    m = v.max() + 1e-9
    return [round(float(a / m), 3) for a in v]


def analisar(faixas: dict[str, np.ndarray], mix: np.ndarray, sr: int = 44100) -> dict:
    """faixas/mix: [2, n] a 44,1 kHz. Devolve o dicionário de análise (JSON)."""
    ym = _mono(mix, sr)
    mix_rms = _rms(ym)
    out = {'eventos': [], 'viradas': [], 'pausasVoz': [], 'sequencias': [], 'energia': {}}
    for nome, x in faixas.items():
        y = _mono(x, sr)
        y44 = x.mean(0).astype(np.float32)
        r = _rms(y)
        n = min(len(r), len(mix_rms))
        clar = _clareza(r[:n], mix_rms[:n])
        if nome == 'drums':
            ev, vir = bateria(y, y44, clar)
            out['viradas'] += vir
        elif nome == 'vocals':
            ev, pausas, _ = voz(y, y44, clar)
            out['pausasVoz'] = pausas
        elif nome == 'bass':
            ev, seq = instrumento(y, y44, clar, 'bass', 30, 400)
            out['sequencias'] += seq
        else:
            ev, seq = instrumento(y, y44, clar, 'other', 80, 2000)
            out['sequencias'] += seq
        out['eventos'] += ev
        out['energia'][nome] = envelope(y)
    out['energia']['mix'] = envelope(ym)
    out['eventos'].sort(key=lambda e: e['t'])
    for e in out['eventos']:
        for k, v in list(e.items()):
            if isinstance(v, float):
                e[k] = round(v, 5)
    return out
