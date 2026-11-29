"""Relatório de qualidade de um chart contra um chart de referência (teclas medidas de um vídeo, ou um chart
revisado à mão).

  python qualidade.py --ref ref_notes.json --chart charts.json [--motor analise-motor.json] [--nome X]
      [--outro-chart charts_navegador.json] [--fases 0,10,25.5,...]

ref_notes.json: {"notes": [{"t": s, "lane": 0..2}, ...]} (saída de tools/reference-video/arrive.py).
O atraso fixo entre imagem e som da gravação é estimado (±0,4 s) pelo melhor alinhamento.
Métricas por dificuldade: teclas/s, % das nossas teclas a ≤40 ms de uma tecla da referência (e o acaso),
% da referência coberta, erro mediano e p90 dos pares, de que faixa vieram as nossas teclas e a precisão de
cada uma, notas longas (quantas e duração mediana), densidade por fase.
"""
import argparse
import json

import numpy as np

TOL = 0.04


def near(a, b, tol=TOL):
    if len(b) == 0:
        return np.zeros(len(a), bool), np.full(len(a), np.inf)
    i = np.searchsorted(b, a)
    d1 = np.abs(b[np.clip(i, 0, len(b) - 1)] - a)
    d0 = np.abs(b[np.clip(i - 1, 0, len(b) - 1)] - a)
    d = np.minimum(d0, d1)
    s = np.where(d0 < d1, b[np.clip(i - 1, 0, len(b) - 1)] - a, b[np.clip(i, 0, len(b) - 1)] - a)
    return d <= tol, s


def avaliar(ref, charts, motor=None, fases=None, rng=None, atraso=None):
    rng = rng or np.random.default_rng(0)
    ref0 = np.array(sorted(n['t'] for n in ref['notes']))
    ext = np.array(sorted(n['t'] for n in charts['extreme']['_notes'] if n['k'] != 'stage'))
    offs = np.arange(-0.4, 0.4, 0.002)
    o = atraso if atraso is not None else offs[int(np.argmax([near(ext, ref0 + x)[0].mean() for x in offs]))]
    refv = ref0 + o
    fonte_t = None
    if motor and motor.get('fontes'):  # analise.json do gerar.mjs: fonte de cada ataque usado
        fonte_t = (np.array([f[0] for f in motor['fontes']]), [f[1] for f in motor['fontes']])
    elif motor:
        ev = sorted(motor['eventos'], key=lambda e: e['t'])
        fonte_t = (np.array([e['t'] for e in ev]), [e['fonte'] for e in ev])
    out = {'atraso_ms': round(float(o) * 1000)}
    for d in ('normal', 'hard', 'extreme'):
        ns = [n for n in charts[d]['_notes'] if n['k'] != 'stage']
        q = np.array(sorted(n['t'] for n in ns))
        lo, hi = max(refv.min(), q.min()), min(refv.max(), q.max())
        m = (q >= lo) & (q <= hi)
        qq = q[m]
        rr = refv[(refv >= lo) & (refv <= hi)]
        ok, err = near(qq, rr)
        cov, _ = near(rr, qq)
        acaso = float(np.mean([near(qq, rr + s)[0].mean() for s in rng.uniform(0.06, 0.6, 40)]))
        r = {
            'teclas_s': round(len(qq) / (hi - lo), 2),
            'ref_teclas_s': round(len(rr) / (hi - lo), 2),
            'precisao': round(float(ok.mean()), 3),
            'acaso': round(acaso, 3),
            'cobertura': round(float(cov.mean()), 3),
            'erro_mediano_ms': round(float(np.median(err[ok])) * 1000, 1) if ok.any() else None,
            'erro_p90_ms': round(float(np.percentile(np.abs(err[ok]), 90)) * 1000, 1) if ok.any() else None,
        }
        holds = [n for n in ns if n['k'] == 'hold']
        r['notas_longas'] = len(holds)
        r['longa_mediana_s'] = round(float(np.median([n['e'] - n['t'] for n in holds])), 2) if holds else 0
        if fonte_t is not None:
            ft, fs = fonte_t
            src = []
            for t in qq:
                i = int(np.argmin(np.abs(ft - t)))
                src.append(str(fs[i]) if abs(ft[i] - t) < 0.003 else 'mix')
            src = np.array(src)
            r['fontes'] = {s: {'parte': round(float((src == s).mean()), 3), 'precisao': round(float(ok[src == s].mean()), 3)}
                           for s in sorted(set(src))}
        if fases:
            dens = []
            for a, b in zip(fases[:-1], fases[1:]):
                k = (q >= a) & (q < b)
                kr = (refv >= a) & (refv < b)
                dens.append((round(k.sum() / (b - a), 2), round(kr.sum() / (b - a), 2)))
            r['densidade_fases'] = dens
        out[d] = r
    return out


def carregar_charts(p):
    """charts.json do motor (RawChart com batidas) -> instantes em segundos."""
    c = json.load(open(p))
    for d, raw in list(c.items()):
        if isinstance(raw, list):  # já em segundos: [{t, k, l, e?}]
            c[d] = {'_notes': raw}
            continue
        if '_notes' in raw:
            continue
        tm = raw['timing']
        segs = [(0.0, tm['offset'], tm['bpm'])]
        for ch in sorted(tm.get('changes', []), key=lambda x: x['beat']):
            b0, t0, bpm = segs[-1]
            segs.append((ch['beat'], t0 + (ch['beat'] - b0) * 60 / bpm, ch['bpm']))

        def bt(b):
            s = segs[0]
            for x in segs:
                if x[0] <= b:
                    s = x
            return s[1] + (b - s[0]) * 60 / s[2]
        raw['_notes'] = [{'t': bt(n['b']), 'k': n['k'], 'l': n['l'], **({'e': bt(n['e'])} if 'e' in n else {})} for n in raw['notes']]
    return c


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--ref', required=True)
    ap.add_argument('--chart', required=True)
    ap.add_argument('--motor')
    ap.add_argument('--fases')
    a = ap.parse_args()
    fases = [float(x) for x in a.fases.split(',')] if a.fases else None
    print(json.dumps(avaliar(json.load(open(a.ref)), carregar_charts(a.chart), json.load(open(a.motor)) if a.motor else None, fases), ensure_ascii=False, indent=1))
