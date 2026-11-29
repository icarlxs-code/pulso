"""Ícones do app a partir da logo HIQUESTAR enviada pelo usuário (tools/brand/logo.png).
Uso: python -I tools/brand/make_icons.py"""
from pathlib import Path
from PIL import Image
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'public' / 'icons'
src = Image.open(ROOT / 'tools' / 'brand' / 'logo.png').convert('RGB')
W, H = src.size
sym = src.crop((int(W * 0.23), int(H * 0.16), int(W * 0.77), int(H * 0.73)))  # só o "H"

def icon(size, pad):
    im = Image.new('RGB', (size, size), (0, 0, 0))
    k = int(size * (1 - 2 * pad))
    s = sym.resize((k, int(k * sym.height / sym.width)), Image.LANCZOS)
    im.paste(s, ((size - s.width) // 2, (size - s.height) // 2))
    return im

OUT.mkdir(parents=True, exist_ok=True)
icon(192, 0.16).save(OUT / 'icon-192.png')
icon(512, 0.16).save(OUT / 'icon-512.png')
icon(512, 0.24).save(OUT / 'maskable-512.png')
icon(180, 0.16).save(OUT / 'apple-touch-icon.png')
print('ok')
