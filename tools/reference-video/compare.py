# Compara o chart gerado pelo Pulso (a partir do áudio do vídeo) com as teclas da referência.
# Entrada: <k>_notes.json (teclas medidas) e <k>_gen.json (charts gerados: {normal,hard,extreme: [{t,k}]}).
# Saída: % das nossas teclas que caem a até 40 ms de uma tecla da referência, o acaso (deslocamentos
# aleatórios) e quanto da referência fica coberto.
import sys, json, numpy as np
def near(a, b, tol=0.04):
    i = np.searchsorted(b, a)
    dd = np.minimum(np.abs(b[np.clip(i, 0, len(b) - 1)] - a), np.abs(b[np.clip(i - 1, 0, len(b) - 1)] - a))
    return dd <= tol
rng = np.random.default_rng(0)
for k in sys.argv[1:]:
    ref0 = np.array(sorted(n['t'] for n in json.load(open(f'{k}_notes.json'))['notes']))
    g = json.load(open(f'{k}_gen.json'))
    ext = np.array(sorted(n['t'] for n in g['extreme'] if n['k'] != 'stage'))
    # atraso entre imagem e som da gravação: o que mais alinha (constante por vídeo)
    offs = np.arange(-0.4, 0.4, 0.002)
    o = offs[int(np.argmax([near(ext, ref0 + x).mean() for x in offs]))]
    ref = ref0 + o
    out = [f'{k}: atraso da gravação {o * 1000:+.0f} ms']
    for d in ('normal', 'hard', 'extreme'):
        q = np.array(sorted(n['t'] for n in g[d] if n['k'] != 'stage'))
        lo, hi = max(ref.min(), q.min()), min(ref.max(), q.max())
        qq = q[(q >= lo) & (q <= hi)]; rr = ref[(ref >= lo) & (ref <= hi)]
        ch = np.mean([near(qq, rr + s).mean() for s in rng.uniform(0.06, 0.6, 60)])
        out.append(f'{d} {len(qq) / (hi - lo):.2f}/s batem {near(qq, rr).mean():.0%} (acaso {ch:.0%}) cobre {near(rr, qq).mean():.0%}')
    print(' | '.join(out))
