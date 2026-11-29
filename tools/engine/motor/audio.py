"""Decodificação (FFmpeg) e utilidades de áudio."""
import hashlib
import subprocess

import numpy as np

SR = 44100


def decodificar(caminho: str, sr: int = SR, canais: int = 2) -> np.ndarray:
    """Decodifica qualquer formato que o FFmpeg leia em float32 [canais, amostras]."""
    out = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', caminho, '-vn', '-ac', str(canais), '-ar', str(sr), '-f', 'f32le', '-'],
        check=True, capture_output=True,
    ).stdout
    x = np.frombuffer(out, np.float32)
    return x.reshape(-1, canais).T.copy()


def impressao(caminho: str) -> str:
    """Identidade do arquivo (para o cache)."""
    h = hashlib.sha1()
    with open(caminho, 'rb') as f:
        for bloco in iter(lambda: f.read(1 << 20), b''):
            h.update(bloco)
    return h.hexdigest()[:16]
