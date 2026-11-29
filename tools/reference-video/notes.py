# A partir dos perfis: bordas inferiores dos blocos, cruzamentos de y1 e y2, clarões, e instante de
# chegada de cada tecla na zona de acerto (calibrado pelos clarões).
import sys, json, numpy as np
d = np.load(sys.argv[1]); out = sys.argv[2]
P, C, T, ys = d['profiles'], d['cells'], d['times'], d['ys']
y1, y2, ypad, fps = d['meta']
y1, y2 = int(y1), int(y2)
iy = lambda y: int(y - ys[0])
def edges(pr):
    e = []
    for i in range(6, len(pr) - 9):
        if pr[i] < 100 <= pr[i + 1] and pr[i - 5:i].mean() < 75:
            j = i + 1
            while j < len(pr) and pr[j] > 100: j += 1
            R = j - i - 1; M = pr[i + 1:j].max() if j > i + 1 else 0
            # barra luminosa no meio do bloco: fina e muito clara -> não é borda de bloco
            if R < 18 and (M >= 215 or R < 3): continue
            if R >= 18 and pr[i + 3:i + 9].mean() <= 130: continue
            fr = (100 - pr[i]) / max(1e-3, pr[i + 1] - pr[i])
            e.append(ys[0] + i + fr)
    return e
res = {'cross': [], 'flash': []}
for l in range(3):
    E = [edges(P[l, f]) for f in range(len(T))]
    # trilhas: cada borda é ligada à mesma borda no quadro seguinte (desce sempre)
    tracks = []  # listas de (t, y)
    open_ = {}
    for f in range(len(T)):
        nxt = {}
        used = set()
        for e in sorted(E[f]):
            # continua a trilha cuja última posição está logo acima
            best = None
            for tid, (ly, lt) in open_.items():
                if tid in used: continue
                dy = e - ly
                if 1 <= dy <= 70 and (best is None or dy < best[1]): best = (tid, dy)
            if best:
                tid = best[0]; used.add(tid)
                tracks[tid].append((T[f], e)); nxt[tid] = (e, T[f])
            else:
                tracks.append([(T[f], e)]); nxt[len(tracks) - 1] = (e, T[f])
        open_ = nxt
    for tr in tracks:
        if len(tr) < 2: continue
        def cross(ysx):
            for (ta, ya), (tb, yb) in zip(tr[:-1], tr[1:]):
                if ya < ysx <= yb: return ta + (ysx - ya) / (yb - ya) * (tb - ta)
            return None
        c1, c2 = cross(y1), cross(y2)
        if c2 is None: continue
        res['cross'].append({'lane': l, 't2': float(c2), 'dt12': None if c1 is None else float(c2 - c1)})
    c = C[l]
    for f in range(1, len(c)):
        if c[f] > 225 and c[f] - c[f - 1] > 35:
            res['flash'].append({'lane': l, 't': float(T[f])})
res['cross'].sort(key=lambda x: x['t2'])
dts = np.array([x['dt12'] for x in res['cross'] if x['dt12'] is not None])
print('cruzamentos', len(res['cross']), 'clarões', len(res['flash']), 'dt12 mediana', np.median(dts) if len(dts) else None)
# calibração: chegada = t2 + k*dt12, k pela mediana dos clarões
ks = []
fl = {l: np.array(sorted(x['t'] for x in res['flash'] if x['lane'] == l)) for l in range(3)}
for x in res['cross']:
    if x['dt12'] is None: continue
    f = fl[x['lane']]
    nxt = f[(f > x['t2']) & (f < x['t2'] + 0.6)]
    if len(nxt): ks.append((nxt.min() - x['t2']) / x['dt12'])
ks = np.array(ks)
k = float(np.median(ks)) if len(ks) else 1.0
print('k mediano', k, 'iqr', np.percentile(ks, 25) if len(ks) else None, np.percentile(ks, 75) if len(ks) else None, 'n', len(ks))
med = float(np.median(dts))
for x in res['cross']:
    x['arrive'] = x['t2'] + k * (x['dt12'] if x['dt12'] is not None and abs(x['dt12'] - med) < 0.25 * med else med)
res['k'] = k
res['dt12_median'] = med
json.dump(res, open(out, 'w'))
