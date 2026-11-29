"""Ícones do app HIQUESTAR (PNG) desenhados com Pillow: fundo em gradiente vivo + a tecla com o "H".
Uso: python -I tools/brand/make_icons.py
"""
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[2] / 'public' / 'icons'


def grad(size, c0, c1, c2):
    im = Image.new('RGB', (size, size))
    px = im.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * size)
            a, b, k = (c0, c1, t * 2) if t < 0.5 else (c1, c2, (t - 0.5) * 2)
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * k) for i in range(3))
    return im


def icon(size, maskable=False):
    S = size * 4  # supersampling
    bg = grad(S, (255, 62, 165), (138, 43, 226), (255, 140, 40)).convert('RGBA')
    # anéis suaves no fundo
    rings = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(rings)
    for r in range(int(S * 0.3), int(S * 0.9), int(S * 0.08)):
        d.ellipse([S / 2 - r, S * 0.55 - r, S / 2 + r, S * 0.55 + r], outline=(255, 255, 255, 28), width=max(2, S // 160))
    bg = Image.alpha_composite(bg, rings)
    pad = 0.2 if maskable else 0.12
    x0, y0, x1, y1 = S * pad, S * (pad + 0.02), S * (1 - pad), S * (1 - pad + 0.02)
    w = x1 - x0
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([x0, y0 + w * 0.05, x1, y1 + w * 0.05], radius=w * 0.22, fill=(0, 0, 0, 120))
    layer = layer.filter(ImageFilter.GaussianBlur(S * 0.02))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([x0, y0, x1, y1], radius=w * 0.22, fill=(13, 15, 20, 255))
    d.rounded_rectangle([x0, y0, x1, y1], radius=w * 0.22, outline=(70, 76, 90, 255), width=max(2, int(w * 0.018)))
    # hastes do H
    bw = w * 0.16
    for cx in (x0 + w * 0.27, x0 + w * 0.73):
        d.rounded_rectangle([cx - bw / 2, y0 + w * 0.18, cx + bw / 2, y1 - w * 0.16], radius=bw / 2, fill=(255, 255, 255, 255))
    # barra de luz com brilho
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cy = (y0 + y1) / 2 - w * 0.02
    gd.rounded_rectangle([x0 + w * 0.12, cy - w * 0.07, x1 - w * 0.12, cy + w * 0.07], radius=w * 0.07, fill=(255, 62, 165, 230))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.025))
    layer = Image.alpha_composite(layer, glow)
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([x0 + w * 0.14, cy - w * 0.035, x1 - w * 0.14, cy + w * 0.035], radius=w * 0.035, fill=(255, 255, 255, 255))
    im = Image.alpha_composite(bg, layer)
    return im.resize((size, size), Image.LANCZOS).convert('RGB')


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    icon(192).save(OUT / 'icon-192.png')
    icon(512).save(OUT / 'icon-512.png')
    icon(512, maskable=True).save(OUT / 'maskable-512.png')
    icon(180).save(OUT / 'apple-touch-icon.png')
    print('ícones gerados em', OUT)
