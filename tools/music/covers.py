"""Capas geradas por código (arte própria): gradiente do tema, anéis, ondas e um símbolo por música."""
from __future__ import annotations

import math

from PIL import Image, ImageDraw, ImageFilter


def _hex(c: str) -> tuple[int, int, int]:
    c = c.lstrip('#')
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def _mix(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def cover(theme: dict, symbol: str, size: int = 512, ss: int = 2) -> Image.Image:
    S = size * ss
    bg, bg2, acc, glow = _hex(theme['bg']), _hex(theme['bg2']), _hex(theme['accent']), _hex(theme['glow'])
    img = Image.new('RGB', (S, S), bg)
    px = img.load()
    cx, cy = S * 0.5, S * 0.62
    maxr = math.hypot(S, S) * 0.62
    for y in range(0, S, 2):
        for x in range(0, S, 2):
            r = math.hypot(x - cx, y - cy) / maxr
            col = _mix(bg2, bg, min(1.0, r ** 0.8))
            px[x, y] = col
            if x + 1 < S:
                px[x + 1, y] = col
            if y + 1 < S:
                px[x, y + 1] = col
                if x + 1 < S:
                    px[x + 1, y + 1] = col
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # anéis concêntricos (sulcos de disco)
    for k in range(1, 14):
        r = S * 0.06 * k
        a = int(70 * (1 - k / 14))
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(*glow, a), width=max(2, ss * 2))
    # símbolo
    w = ss * 10
    if symbol == 'wave':
        pts = [(x, cy - S * 0.18 + math.sin(x / S * math.pi * 6) * S * 0.07) for x in range(0, S, ss * 4)]
        d.line(pts, fill=(*acc, 255), width=w, joint='curve')
        pts2 = [(x, cy - S * 0.05 + math.sin(x / S * math.pi * 6 + 1.4) * S * 0.05) for x in range(0, S, ss * 4)]
        d.line(pts2, fill=(*glow, 170), width=w // 2, joint='curve')
    elif symbol == 'sun':
        r = S * 0.2
        d.ellipse([cx - r, cy - S * 0.34 - r, cx + r, cy - S * 0.34 + r], fill=(*acc, 235))
        for k in range(6):
            yy = cy - S * 0.3 + k * S * 0.035
            d.rectangle([cx - r * 1.1, yy, cx + r * 1.1, yy + S * 0.012 * (1 + k * 0.4)], fill=(*_hex(theme['bg']), 255))
        for k in range(9):
            yy = cy + k * k * S * 0.006
            d.line([(0, yy), (S, yy)], fill=(*glow, 150), width=ss * 2)
    elif symbol == 'flame':
        pts = []
        for t in range(0, 361, 6):
            a = math.radians(t)
            rr = S * 0.2 * (1 + 0.35 * math.sin(a * 3) * (0.5 - 0.5 * math.cos(a)))
            pts.append((cx + math.sin(a) * rr * 0.75, cy - S * 0.12 - (math.cos(a)) * rr * 1.25))
        d.polygon(pts, fill=(*acc, 230))
        r = S * 0.08
        d.ellipse([cx - r, cy - S * 0.08 - r, cx + r, cy - S * 0.08 + r], fill=(*_hex(theme['bar']), 255))
    else:  # 'pulse'
        base = cy - S * 0.1
        pts = [(S * 0.08, base), (S * 0.34, base), (S * 0.42, base - S * 0.2), (S * 0.5, base + S * 0.16),
               (S * 0.58, base - S * 0.08), (S * 0.64, base), (S * 0.92, base)]
        d.line(pts, fill=(*acc, 255), width=w, joint='curve')
    glowl = layer.filter(ImageFilter.GaussianBlur(ss * 14))
    img = Image.alpha_composite(img.convert('RGBA'), glowl)
    img = Image.alpha_composite(img, layer)
    return img.convert('RGB').resize((size, size), Image.LANCZOS)


SYMBOLS = {'aurora': 'pulse', 'neon': 'wave', 'mare': 'sun', 'brasa': 'flame'}
