import sys, json, numpy as np
from collections import Counter
for k in sys.argv[1:]:
    N = json.load(open(f'{k}_notes.json'))['notes']; off = json.load(open(f'{k}_off.json'))['offset']
    an = json.load(open(f'{k}_an.json'))
    B = np.array(an['beats']); O = an['onsets']; ot = np.array([o['t'] for o in O])
    nt = np.array([n['t'] for n in N]) + off
    def beatpos(t):
        i = np.searchsorted(B, t) - 1
        if i < 0 or i >= len(B) - 1: return None
        return i + (t - B[i]) / (B[i + 1] - B[i]), B[i + 1] - B[i]
    sub = Counter(); kinds = Counter(); allk = Counter(o['kind'] for o in O)
    matched = 0; errs = []
    # posição na grade: subdivisão mais simples a menos de 30 ms
    for t in nt:
        bp = beatpos(t)
        if bp is None: continue
        b, spb = bp
        lab = 'fora'
        for div, name in ((1, 'batida'), (2, 'colcheia'), (4, 'semicolcheia'), (3, 'tercina')):
            q = b * div
            if abs(q - round(q)) / div * spb < 0.03: lab = name; break
        sub[lab] += 1
        i = np.searchsorted(ot, t)
        best = None
        for j in (i - 1, i):
            if 0 <= j < len(ot) and abs(ot[j] - t) < 0.03 and (best is None or abs(ot[j] - t) < abs(ot[best] - t)): best = j
        if best is not None:
            matched += 1; kinds[O[best]['kind']] += 1; errs.append((ot[best] - t) * 1000)
    tot = sum(sub.values())
    # acaso: grade de pontos aleatórios
    rng = np.random.default_rng(1); rs = Counter()
    for t in rng.uniform(nt.min(), nt.max(), 3000):
        bp = beatpos(t)
        if bp is None: continue
        b, spb = bp; lab = 'fora'
        for div, name in ((1, 'batida'), (2, 'colcheia'), (4, 'semicolcheia'), (3, 'tercina')):
            q = b * div
            if abs(q - round(q)) / div * spb < 0.03: lab = name; break
        rs[lab] += 1
    rt = sum(rs.values())
    print(f'== {k} bpm {an["bpm"]:.1f} estável={an["steady"]}')
    print('   grade (teclas):', {x: round(sub[x] / tot, 2) for x in ('batida', 'colcheia', 'semicolcheia', 'tercina', 'fora')}, ' acaso:', {x: round(rs[x] / rt, 2) for x in ('batida', 'colcheia', 'semicolcheia', 'tercina', 'fora')})
    ak = sum(allk.values())
    print(f'   teclas com ataque do áudio a ≤30 ms: {matched / len(nt):.2f};  erro mediano {np.median(errs):.1f} ms, p90 |erro| {np.percentile(np.abs(errs), 90):.0f} ms')
    print('   tipo do som sob a tecla vs. todos os ataques:', {x: f'{kinds[x] / max(1, matched):.2f}/{allk[x] / ak:.2f}' for x in ('kick', 'snare', 'hihat', 'cymbal', 'bass', 'melodic', 'other')})
