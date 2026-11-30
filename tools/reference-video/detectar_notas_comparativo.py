"""Detector de notas no vídeo comparativo (lado a lado: esquerda = referência, direita = HIQUESTAR).

Uso: python -I tools/reference-video/detectar_notas_comparativo.py video.mov saida.json

Para cada lado, uma fenda horizontal logo acima da zona de julgamento: cada bloco escuro que passa por ela é uma
nota (instante = borda de ataque). O tipo vem do símbolo dentro do bloco: barra horizontal fina = toque; seta =
arrastar, com a direção dada pelo lado da cabeça (onde o símbolo se abre); corpo claro depois do bloco = nota
longa (duração = tempo do corpo passando pela fenda). Geometria medida no vídeo de 480x480 (29/11/2026).
"""
import json, subprocess, sys, tempfile, os
import numpy as np
VIDEO, SAIDA = sys.argv[1], sys.argv[2]
_tmp = tempfile.mkdtemp()
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', VIDEO, '-vf', 'format=gray', '-f', 'rawvideo', os.path.join(_tmp, 'g.raw')], check=True)
_pts = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', VIDEO],
                      check=True, capture_output=True, text=True).stdout.split()
pts = np.array([float(x.strip(',')) for x in _pts if x.strip(',')])
V = np.memmap(os.path.join(_tmp, 'g.raw'), dtype=np.uint8, mode='r').reshape(-1, 480, 480)
N = min(len(V), len(pts))
SIDES={
 # slit y, centros das pistas na altura da fenda, meia largura do bloco
 'ref': dict(y=280, cx=[52,121,191], hw=30, bh=66),
 'nos': dict(y=270, cx=[294,360,425], hw=26, bh=56),
}
def frames_changed(series):
    # a referência foi gravada a 30 fps: quadros repetidos; marca quadros novos
    return np.r_[True, np.any(np.diff(series,axis=0)!=0,axis=tuple(range(1,series.ndim)))]

from PIL import Image, ImageDraw
def _arrow(angle):
    im = Image.new('L', (48, 48), 0); d = ImageDraw.Draw(im)
    d.line([(10, 24), (36, 24)], fill=255, width=6)
    d.line([(36, 24), (25, 13)], fill=255, width=6); d.line([(36, 24), (25, 35)], fill=255, width=6)
    return np.asarray(im.rotate(angle, resample=Image.BILINEAR).resize((24, 24), Image.BILINEAR), float)
def _bar():
    im = Image.new('L', (48, 48), 0); d = ImageDraw.Draw(im); d.line([(8, 24), (40, 24)], fill=255, width=5)
    return np.asarray(im.resize((24, 24), Image.BILINEAR), float)
DIRS = ['right','upRight','up','upLeft','left','downLeft','down','downRight']
TPL = [('toque', None, _bar())] + [('seta', DIRS[k], _arrow(45 * k)) for k in range(8)]
def _norm(a):
    a = a - a.mean(); n = np.linalg.norm(a); return a / n if n > 0 else a

def glyph_class(block):
    """block: recorte justo do bloco escuro (cinza). Compara o símbolo claro com os modelos."""
    h, w = block.shape
    if h < 10 or w < 10: return ('?', None, 0.0, {})
    inner = block[int(h*0.12):int(h*0.88), int(w*0.12):int(w*0.88)].astype(float)
    m = np.clip((inner - 120) / 100, 0, 1)
    if m.sum() < 8: return ('?', None, 0.0, {})
    ys, xs = np.nonzero(m > 0.3)
    # centraliza o símbolo num quadrado
    cy, cx = (ys.min()+ys.max())/2, (xs.min()+xs.max())/2
    half = max(ys.max()-ys.min(), xs.max()-xs.min())/2 + 3
    y0, y1, x0, x1 = int(cy-half), int(cy+half)+1, int(cx-half), int(cx+half)+1
    pad = np.pad(m, ((max(0,-y0), max(0,y1-m.shape[0])), (max(0,-x0), max(0,x1-m.shape[1]))))
    oy, ox = max(0,-y0), max(0,-x0)
    sq = pad[y0+oy:y1+oy, x0+ox:x1+ox]
    g = np.asarray(Image.fromarray((sq*255).astype(np.uint8)).resize((24, 24), Image.BILINEAR), float)
    gn = _norm(g)
    # forma: barra longa e fina = toque (o ponto no meio da barra não muda isso)
    from scipy import ndimage
    lab, nl = ndimage.label(m > 0.5)
    if nl:
        sizes = ndimage.sum(np.ones_like(lab), lab, range(1, nl+1))
        big = lab == (1 + int(np.argmax(sizes)))
        by, bx = np.nonzero(big)
        bh_, bw_ = by.max()-by.min()+1, bx.max()-bx.min()+1
        if bh_ <= 0.36 * bw_ and bw_ >= 0.3 * m.shape[1]:
            return ('toque', None, round(float(1 - bh_/bw_), 2), {'asp': round(float(bh_/bw_), 2)})
    # direção da seta: só o símbolo (pixels mais claros, maior componente); eixo principal e lado da cabeça
    # (a ponta da seta é onde o símbolo se abre mais para os lados)
    lab2, nl2 = ndimage.label(inner > 200)
    if nl2 == 0: return ('?', None, 0.0, {})
    sizes2 = ndimage.sum(np.ones_like(lab2), lab2, range(1, nl2+1))
    sym = lab2 == (1 + int(np.argmax(sizes2)))
    gy, gx = np.nonzero(sym)
    if len(gy) < 10: return ('?', None, 0.0, {})
    Pm = np.stack([gx - gx.mean(), gy - gy.mean()], 1).astype(float)
    ev, evec = np.linalg.eigh(Pm.T @ Pm / len(Pm))
    ax = evec[:, 1]
    t = Pm @ ax; perp = Pm @ np.array([-ax[1], ax[0]])
    q1, q3 = np.percentile(t, 25), np.percentile(t, 75)
    s_lo = np.abs(perp[t <= q1]).mean() if (t <= q1).sum() > 2 else 0
    s_hi = np.abs(perp[t >= q3]).mean() if (t >= q3).sum() > 2 else 0
    head = ax if s_hi > s_lo else -ax
    ang = np.degrees(np.arctan2(-head[1], head[0]))
    k = int(np.round(ang / 45)) % 8
    conf = abs(s_hi - s_lo) / (max(s_hi, s_lo) + 1e-6)
    return ('seta', DIRS[k], round(float(conf), 2), {'ang': round(float(ang))})

out = {}
for side, g in SIDES.items():
    y = g['y']; evs = []
    for L, cx in enumerate(g['cx']):
        box = V[:, y-3:y+4, cx-g['hw']:cx+g['hw']].astype(np.int16)
        darkf = (box < 70).mean((1,2))
        whitef = (box > 225).mean((1,2))
        new = frames_changed(box) if side=='ref' else np.ones(N,bool)
        f = 0
        while f < N:
            if darkf[f] > 0.55:
                f0 = f
                while f < N and darkf[f] > 0.4: f += 1
                f1 = min(f, N-1)  # fim do bloco escuro
                if f1 - f0 < 3: continue
                # instante: borda de ataque (início do escuro) = nota passando pela fenda
                t_lead = pts[f0]
                # quadro em que o bloco inteiro está dentro da janela (centro do bloco mais perto do centro)
                best = None
                for fm in range(max(0, f0-6), min(N, f1+6)):
                    win = V[fm, y-70:y+70, cx-g['hw']-6:cx+g['hw']+6].astype(np.int16)
                    col = (win < 70).mean(1) > 0.3
                    rows = np.flatnonzero(col)
                    if len(rows) < 8: continue
                    # componente de linhas escuras mais perto do centro (y=70); o símbolo branco no meio do bloco
                    # não pode partir o bloco em dois
                    runs = np.split(rows, np.flatnonzero(np.diff(rows) > 8) + 1)
                    r = min(runs, key=lambda r: abs((r[0]+r[-1])/2 - 70))
                    if r[0] <= 2 or r[-1] >= 137 or len(r) < g['bh']*0.7: continue
                    c = abs((r[0]+r[-1])/2 - 70)
                    if best is None or c < best[0]: best = (c, fm, r[0], r[-1])
                if best is None:
                    fm = (f0+f1)//2
                    crop = V[fm, y-g['bh']//2-6:y+g['bh']//2+6, cx-g['hw']-8:cx+g['hw']+8].astype(np.int16)
                else:
                    _, fm, r0, r1 = best
                    rows = V[fm, y-70+r0:y-70+r1+1, cx-g['hw']-12:cx+g['hw']+12].astype(np.int16)
                    cols = np.flatnonzero((rows < 70).mean(0) > 0.3)
                    if len(cols) > 5:
                        crop = rows[:, cols[0]:cols[-1]+1]
                    else:
                        crop = rows
                kind, d, conf, feats = glyph_class(crop)
                feats['quadro'] = int(fm)
                # nota longa: depois do bloco, a pista fica clara (corpo da barra) por 0,2 s ou mais
                k = f1; 
                while k < N and whitef[k] > 0.55: k += 1
                hold = pts[min(k,N-1)] - pts[f1] if k < N else 0
                evs.append({'t': round(float(t_lead),3), 'lane': L, 'tipo': kind, 'dir': d, 'conf': conf,
                            'bloco_s': round(float(pts[f1]-pts[f0]),3), 'corpo_s': round(float(hold),3), **feats})
            else:
                f += 1
    evs.sort(key=lambda e: e['t'])
    out[side] = evs
json.dump(out, open(SAIDA, 'w'), indent=1)
for side in out:
    e = out[side]
    tipos = {}
    for x in e: tipos[x['tipo']] = tipos.get(x['tipo'],0)+1
    longas = sum(1 for x in e if x['corpo_s'] >= 0.2)
    print(side, len(e), tipos, 'longas(corpo>=0,2s):', longas)
