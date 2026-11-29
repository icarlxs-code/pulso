import sys, json, numpy as np
for k in sys.argv[1:]:
    d = json.load(open(f'{k}_notes.json'))
    N = d['notes']
    t = np.array([n['t'] for n in N]); L = np.array([n['lane'] for n in N]); dt = np.array([n['dt'] for n in N])
    # fases pela velocidade (dt12 local): degraus
    steps = []
    prev = dt[0]
    for i in range(1, len(dt)):
        if dt[i] < prev * 0.965 and (not steps or t[i] - steps[-1][0] > 5):
            steps.append((round(float(t[i]), 1), round(float(prev / dt[i]), 3)))
        prev = dt[i]
    bounds = [t[0]] + [s[0] for s in steps] + [t[-1]]
    dens = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        m = (t >= a) & (t < b)
        dens.append(round(float(m.sum() / max(1e-3, b - a)), 2))
    vis = [round(float(x * d['k'] * 1.0), 3) for x in sorted(set(np.round(dt, 3)))[:1]]
    # pares simultâneos e intervalos
    sim = 0; ioi = []
    for i in range(1, len(t)):
        g = t[i] - t[i - 1]
        if g < 0.035: sim += 1
        else: ioi.append(g)
    ioi = np.array(ioi)
    same = []
    for l in range(3):
        tl = t[L == l]
        same += list(np.diff(tl))
    same = np.array(same)
    # transições de pista
    tr = {'mesma': 0, 'vizinha': 0, 'salto': 0}
    for i in range(1, len(t)):
        if t[i] - t[i - 1] < 0.035: continue
        dl = abs(int(L[i]) - int(L[i - 1]))
        tr[['mesma', 'vizinha', 'salto'][dl]] += 1
    print(f'== {k}: teclas {len(t)} em {t[-1]-t[0]:.0f}s ({len(t)/(t[-1]-t[0]):.2f}/s); pares simultâneos {sim}')
    print('   aceleração por fase (instante, fator):', steps, ' densidade por trecho (teclas/s):', dens)
    print('   velocidade relativa final/inicial:', round(float(dt[:20].mean() / dt[-20:].mean()), 3))
    print('   intervalo entre teclas p5/p25/p50 (ms):', [int(np.percentile(ioi, q) * 1000) for q in (5, 25, 50)], ' mesma pista p2/p10/p50:', [int(np.percentile(same, q) * 1000) for q in (2, 10, 50)])
    print('   pistas:', {kk: round(v / sum(tr.values()), 2) for kk, v in tr.items()}, ' uso por pista:', [int((L == l).sum()) for l in range(3)])
    h, e = np.histogram(ioi, bins=30, range=(0, 0.75))
    print('   histograma de intervalos (25 ms):', ' '.join(f'{int(a*1000)}:{b}' for a, b in zip(e, h) if b >= max(3, h.max() * 0.08)))
