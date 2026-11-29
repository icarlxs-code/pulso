# Chegada de cada tecla na zona de acerto, com a velocidade local (muda nas fases) e a calibração pelos clarões.
import sys, json, numpy as np
r = json.load(open(sys.argv[1])); out = sys.argv[2]
cr = r['cross']
good = [c for c in cr if c['dt12'] is not None]
# velocidade local: mediana móvel do dt12 "curto" (mesma nota nas duas linhas)
allv = np.array([c['dt12'] for c in good])
base = np.percentile(allv, 30)
short = [(c['t2'], c['dt12']) for c in good if c['dt12'] < base * 1.35]
ts = np.array([a for a, b in short]); vs = np.array([b for a, b in short])
def local_dt(t):
    m = (ts > t - 4) & (ts < t + 1)
    if m.sum() < 3: m = (ts > t - 12) & (ts < t + 6)
    return float(np.median(vs[m])) if m.sum() else float(np.median(vs))
fl = {l: np.array(sorted(x['t'] for x in r['flash'] if x['lane'] == l)) for l in range(3)}
ks = []
for c in cr:
    d = local_dt(c['t2'])
    f = fl[c['lane']]
    n = f[(f > c['t2'] + 0.8 * d) & (f < c['t2'] + 4.5 * d)]
    if len(n): ks.append((n.min() - c['t2']) / d)
ks = np.array(ks)
h, e = np.histogram(ks, bins=60, range=(0, 6))
k = float(e[h.argmax()] + 0.05)
sel = ks[np.abs(ks - k) < 0.5]
k = float(np.median(sel))
print('k', round(k, 3), 'n', len(sel), 'de', len(ks), 'dispersão (ms em dt=0.11)', round(float(np.std(sel)) * 110, 1))
notes = []
for c in cr:
    d = local_dt(c['t2'])
    notes.append({'lane': c['lane'], 't': c['t2'] + k * d, 'dt': d})
notes.sort(key=lambda x: x['t'])
# junta duplicatas (mesma pista a menos de 60 ms)
ded = []
for n in notes:
    if any(m['lane'] == n['lane'] and abs(m['t'] - n['t']) < 0.06 for m in ded[-6:]): continue
    ded.append(n)
json.dump({'k': k, 'notes': ded, 'flash': r['flash']}, open(out, 'w'))
print('teclas', len(ded))
