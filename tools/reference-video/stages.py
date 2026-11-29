import json, numpy as np
ST = {'A': [0, 10.0, 25.5, 42.9, 71.9, 118.6], 'E': [0, 35, 55, 80, 125, 141], 'B': [0, 16.5, 44, 86], 'C': [0, 16, 40, 66, 78], 'D': [0, 37, 80, 115, 150], 'F': [0, 47, 60]}
for k, bounds in ST.items():
    N = json.load(open(f'{k}_notes.json'))['notes']; off = json.load(open(f'{k}_off.json'))['offset']
    an = json.load(open(f'{k}_an.json')); B = np.array(an['beats'])
    t = np.array([n['t'] for n in N]) + off
    rows = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        m = (t >= max(a, t.min())) & (t < b)
        ts = t[m]
        if len(ts) < 5: continue
        span = min(b, t.max()) - max(a, t.min())
        fine = 0
        for x in ts:
            i = np.searchsorted(B, x) - 1
            if i < 0 or i >= len(B) - 1: continue
            bp = i + (x - B[i]) / (B[i + 1] - B[i]); spb = B[i + 1] - B[i]
            if abs(bp * 2 - round(bp * 2)) / 2 * spb >= 0.03: fine += 1
        rows.append(f'{a:.0f}-{b:.0f}s: {len(ts)/span:.2f}/s, finas(semicolcheia/tercina/fora) {fine/len(ts):.2f}')
    print(k, ' | '.join(rows))
