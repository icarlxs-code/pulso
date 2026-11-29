# Rastreia as teclas descendo em cada pista (borda inferior do bloco escuro) e os clarões de acerto.
# Uso: python -I track.py video W H fps y1 y2 ypad lanesAtY1(x0,x1,x2) lanesAtPad(x0,x1,x2) out.json [t0 t1]
import sys, json, subprocess, numpy as np
video, W, H, fps = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4])
y1, y2, ypad = int(sys.argv[5]), int(sys.argv[6]), int(sys.argv[7])
LA = [float(v) for v in sys.argv[8].split(',')]
LP = [float(v) for v in sys.argv[9].split(',')]
out = sys.argv[10]
t0 = float(sys.argv[11]) if len(sys.argv) > 11 else 0
t1 = float(sys.argv[12]) if len(sys.argv) > 12 else 1e9
def lane_x(l, y):
    a = (y - y1) / (ypad - y1)
    return LA[l] + (LP[l] - LA[l]) * a
def lane_w(y):
    a = (y - y1) / (ypad - y1)
    wa = (LA[2] - LA[0]) / 2; wp = (LP[2] - LP[0]) / 2
    return wa + (wp - wa) * a
ylo, yhi = y1 - 140, ypad + 10
ys = np.arange(ylo, yhi)
# colunas de cada pista em cada linha (faixa central de 50% da largura)
cols = []
for l in range(3):
    xs = []
    for y in ys:
        c = lane_x(l, y); w = lane_w(y) * 0.25
        xs.append((int(round(c - w)), int(round(c + w))))
    cols.append(xs)
CA = [np.array([a for a, b in cols[l]]) for l in range(3)]
CB = [np.array([b for a, b in cols[l]]) for l in range(3)]
cmd = ['ffmpeg', '-v', 'error', '-ss', str(t0), '-i', video, '-t', str(min(t1 - t0, 1e6)), '-f', 'rawvideo', '-pix_fmt', 'gray', '-']
p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
fsz = W * H
profiles = [[] for _ in range(3)]
cells = [[] for _ in range(3)]
times = []
k = 0
while True:
    buf = p.stdout.read(fsz)
    if len(buf) < fsz: break
    fr = np.frombuffer(buf, np.uint8).reshape(H, W).astype(np.float32)
    cs = np.concatenate([np.zeros((H, 1), np.float32), fr.cumsum(axis=1)], axis=1)
    for l in range(3):
        A_, B_ = CA[l], CB[l]
        prof = (cs[ys, B_] - cs[ys, A_]) / (B_ - A_)
        profiles[l].append(prof.astype(np.float32))
        cx = int(lane_x(l, ypad)); cw = int(lane_w(ypad) * 0.3)
        cells[l].append(float(fr[ypad - 20:ypad + 20, cx - cw:cx + cw].mean()))
    times.append(t0 + k / fps)
    k += 1
p.wait()
np.savez_compressed(out, profiles=np.array(profiles), cells=np.array(cells), times=np.array(times), ys=ys, meta=np.array([y1, y2, ypad, fps]))
print('frames', k)
