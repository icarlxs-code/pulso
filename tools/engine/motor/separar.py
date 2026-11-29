"""Separação em faixas: voz, bateria, baixo e outros.

Dois motores, o melhor disponível é usado:
  - Demucs (htdemucs, MIT): o mais preciso. Precisa de PyTorch e dos pesos (baixados de dl.fbaipublicfiles.com).
  - MDX-Net da KUIELab (MIT), em ONNX: quatro modelos de ~30 MB, roda só com onnxruntime. Usado quando o Demucs
    não está instalado ou os pesos não podem ser baixados.
As faixas ficam em cache (por impressão do arquivo), então cada música é separada uma vez só.
"""
import os

import numpy as np

from .audio import SR

FAIXAS = ('vocals', 'drums', 'bass', 'other')
# n_fft de cada modelo MDX-Net (KUIELab, desafio MDX 2021); dim_f = 2048, dim_t = 512, hop = 1024
MDX_NFFT = {'vocals': 6144, 'drums': 4096, 'bass': 16384, 'other': 8192}
MDX_URL = 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/kuielab_a_{}.onnx'


def pasta_modelos() -> str:
    p = os.environ.get('MOTOR_MODELOS', os.path.join(os.path.expanduser('~'), '.cache', 'pulso-motor'))
    os.makedirs(p, exist_ok=True)
    return p


def separar(x: np.ndarray, motor: str = 'auto') -> tuple[dict[str, np.ndarray], str]:
    """x: [2, n] a 44,1 kHz. Devolve ({faixa: [2, n]}, nome do motor)."""
    if motor in ('auto', 'demucs'):
        try:
            return _demucs(x), 'demucs-htdemucs'
        except Exception as e:  # sem torch/pesos: cai para o MDX
            if motor == 'demucs':
                raise
            print(f'[separar] Demucs indisponível ({type(e).__name__}: {e}); usando MDX-Net ONNX')
    return _mdx(x), 'mdx-net-kuielab'


def _demucs(x: np.ndarray) -> dict[str, np.ndarray]:
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    model = get_model('htdemucs')
    model.eval()
    wav = torch.from_numpy(x).float()
    ref = wav.mean(0)
    wav = (wav - ref.mean()) / (ref.std() + 1e-8)
    with torch.no_grad():
        out = apply_model(model, wav[None], device='cpu', shifts=1, split=True, overlap=0.25, progress=False)[0]
    out = out * (ref.std() + 1e-8) + ref.mean()
    return {name: out[i].numpy() for i, name in enumerate(model.sources)}


def _baixar(faixa: str) -> str:
    import urllib.request

    p = os.path.join(pasta_modelos(), f'kuielab_a_{faixa}.onnx')
    if not os.path.exists(p):
        tmp = p + '.part'
        urllib.request.urlretrieve(MDX_URL.format(faixa), tmp)
        os.replace(tmp, p)
    return p


def _mdx(x: np.ndarray) -> dict[str, np.ndarray]:
    import onnxruntime as ort

    out = {}
    for faixa in FAIXAS:
        sess = ort.InferenceSession(_baixar(faixa), providers=['CPUExecutionProvider'])
        out[faixa] = _mdx_um(sess, x, MDX_NFFT[faixa])
    return out


def _mdx_um(sess, x: np.ndarray, n_fft: int, dim_f: int = 2048, dim_t: int = 512, hop: int = 1024) -> np.ndarray:
    """Inferência de um modelo MDX-Net (TFC-TDF) por blocos com sobreposição."""
    from scipy.signal import get_window

    win = get_window('hann', n_fft, fftbins=True).astype(np.float32)
    chunk = hop * (dim_t - 1)
    trim = n_fft // 2
    gen = chunk - 2 * trim
    n = x.shape[1]
    pad = gen - n % gen
    mix = np.concatenate([np.zeros((2, trim), np.float32), x, np.zeros((2, pad + trim), np.float32)], axis=1)
    saida = np.zeros_like(mix)
    for i in range(0, n + pad, gen):
        seg = mix[:, i:i + chunk]
        spec = _stft(seg, n_fft, hop, win)[:, :dim_f, :dim_t]
        inp = np.concatenate([spec.real, spec.imag], axis=0)[None].astype(np.float32)
        # canais: [esq real, dir real, esq imag, dir imag]
        inp = np.stack([inp[0, 0], inp[0, 1], inp[0, 2], inp[0, 3]])[None]
        pred = sess.run(None, {'input': inp})[0][0]
        z = pred[:2] + 1j * pred[2:]
        full = np.zeros((2, n_fft // 2 + 1, dim_t), np.complex64)
        full[:, :dim_f] = z
        y = _istft(full, n_fft, hop, win, chunk)
        saida[:, i + trim:i + trim + gen] = y[:, trim:trim + gen]
    return saida[:, trim:trim + n]


def _stft(seg: np.ndarray, n_fft: int, hop: int, win: np.ndarray) -> np.ndarray:
    pad = n_fft // 2
    s = np.pad(seg, ((0, 0), (pad, pad)), mode='reflect')
    frames = 1 + (s.shape[1] - n_fft) // hop
    idx = np.arange(n_fft)[None, :] + hop * np.arange(frames)[:, None]
    return np.fft.rfft(s[:, idx] * win, axis=2).transpose(0, 2, 1)


def _istft(spec: np.ndarray, n_fft: int, hop: int, win: np.ndarray, length: int) -> np.ndarray:
    frames = spec.shape[2]
    y = np.fft.irfft(spec.transpose(0, 2, 1), n=n_fft, axis=2) * win
    out = np.zeros((2, n_fft + hop * (frames - 1)), np.float32)
    norm = np.zeros(out.shape[1], np.float32)
    for f in range(frames):
        out[:, f * hop:f * hop + n_fft] += y[:, f]
        norm[f * hop:f * hop + n_fft] += win ** 2
    out /= np.maximum(norm, 1e-8)
    pad = n_fft // 2
    return out[:, pad:pad + length]
