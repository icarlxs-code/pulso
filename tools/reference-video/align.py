import sys, json, numpy as np
sys.path.insert(0, 'tools')
from audio import load, flux, onsets
res = {}
for k in sys.argv[1:]:
    notes = json.load(open(f'{k}_notes.json'))['notes']
    nt = np.array([n['t'] for n in notes])
    x = load(k)
    t, fl, S, f = flux(x)
    on = {b: onsets(t, fl[b]) for b in fl}
    def frac(o, b, tol=0.025):
        O = on[b]
        if len(O) == 0: return 0
        i = np.searchsorted(O, nt + o)
        d = np.minimum(np.abs(O[np.clip(i, 0, len(O) - 1)] - (nt + o)), np.abs(O[np.clip(i - 1, 0, len(O) - 1)] - (nt + o)))
        return float((d <= tol).mean())
    offs = np.arange(-0.35, 0.35, 0.002)
    sc = np.array([frac(o, 'all') for o in offs])
    best = float(offs[sc.argmax()])
    chance = float(np.median(sc))
    row = {'notes': len(nt), 'span': float(nt[-1] - nt[0]), 'offset_ms': round(best * 1000), 'all': round(float(sc.max()), 3), 'chance_all': round(chance, 3)}
    for b in ('low', 'mid', 'high'):
        s2 = np.array([frac(o, b) for o in offs])
        row[b] = round(frac(best, b), 3)
        row['chance_' + b] = round(float(np.median(s2)), 3)
        row['best_off_' + b] = round(float(offs[s2.argmax()]) * 1000)
    res[k] = row
    print(k, row)
    json.dump({'offset': best}, open(f'{k}_off.json', 'w'))
