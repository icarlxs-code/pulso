"""Cache das faixas separadas (por impressão do arquivo e motor de separação)."""
import os

import numpy as np


def pasta_cache() -> str:
    p = os.environ.get('MOTOR_CACHE', os.path.join(os.path.expanduser('~'), '.cache', 'pulso-motor', 'faixas'))
    os.makedirs(p, exist_ok=True)
    return p


def carregar(chave: str) -> dict[str, np.ndarray] | None:
    p = os.path.join(pasta_cache(), chave + '.npz')
    if not os.path.exists(p):
        return None
    z = np.load(p)
    return {k: z[k].astype(np.float32) for k in z.files}


def salvar(chave: str, faixas: dict[str, np.ndarray]) -> None:
    p = os.path.join(pasta_cache(), chave + '.npz')
    np.savez(p, **{k: v.astype(np.float16) for k, v in faixas.items()})
