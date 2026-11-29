"""Estilo musical e instrumentos, com um modelo treinado (PANNs CNN14, MIT, treinado no AudioSet do Google:
527 classes de som, entre elas estilos de música e instrumentos).

O ritmo sozinho não basta para dizer o estilo (testado em 7 músicas conhecidas: errou quase todas), então
quem decide é o modelo, ouvindo seis trechos de 10 s espalhados pela música. Estilos brasileiros que o
AudioSet não tem como classe (forró, pagode) saem das pistas de instrumento (sanfona, pandeiro, cavaquinho)
junto com "música latino-americana". K-pop não dá para separar de pop pelo som (testado: o modelo chamou pop
americano de "música da Ásia" e não reconheceu o K-pop de verdade), então vira Pop. A lista de instrumentos junta o
modelo e a energia das faixas separadas.

Precisa de torch, torchlibrosa e panns-inference; os pesos (~330 MB, zenodo) e a lista de classes são
baixados na primeira vez. Sem eles, devolve None e o resto do motor segue normalmente.
"""
import os
import urllib.request

import numpy as np

CKPT_URL = 'https://zenodo.org/record/3987831/files/Cnn14_mAP%3D0.431.pth?download=1'

# grupos de classes do AudioSet → estilo do Pulso
ESTILOS = {
    'eletronica': ('Eletrônica', ['Electronic music', 'Electronic dance music', 'House music', 'Techno', 'Trance music',
                                  'Electronica', 'Drum and bass', 'Disco', 'Ambient music']),
    'dubstep': ('Dubstep', ['Dubstep']),
    'hiphop': ('Hip hop / rap', ['Hip hop music', 'Rapping']),
    'rock': ('Rock', ['Rock music', 'Punk rock', 'Grunge', 'Progressive rock', 'Rock and roll', 'Psychedelic rock']),
    'metal': ('Metal', ['Heavy metal']),
    'pop': ('Pop', ['Pop music']),
    'jazz': ('Jazz', ['Jazz', 'Swing music']),
    'funk': ('Funk', ['Funk']),
    'reggae': ('Reggae', ['Reggae', 'Ska']),
    'classica': ('Clássica', ['Classical music', 'Opera']),
    'latina': ('Latina', ['Music of Latin America', 'Salsa music', 'Flamenco']),
    'country': ('Country / sertanejo', ['Country', 'Bluegrass']),
    'rnb': ('R&B / soul', ['Rhythm and blues', 'Soul music']),
    'blues': ('Blues', ['Blues']),
    'gospel': ('Gospel', ['Christian music', 'Gospel music']),
}

# classes de instrumento → nome em português
INSTRUMENTOS = [
    ('voz', ['Singing', 'Male singing', 'Female singing', 'Choir', 'Rapping', 'Vocal music']),
    ('bateria', ['Drum kit', 'Drum', 'Snare drum', 'Bass drum', 'Drum machine']),
    ('baixo', ['Bass guitar', 'Double bass']),
    ('guitarra', ['Electric guitar', 'Guitar']),
    ('violão', ['Acoustic guitar', 'Strum']),
    ('piano', ['Piano', 'Electric piano']),
    ('teclado / sintetizador', ['Synthesizer', 'Keyboard (musical)', 'Sampler']),
    ('órgão', ['Organ', 'Hammond organ', 'Electronic organ']),
    ('sanfona', ['Accordion']),
    ('pandeiro', ['Tambourine']),
    ('cavaquinho', ['Ukulele', 'Mandolin']),
    ('violino / cordas', ['Violin, fiddle', 'Bowed string instrument', 'String section', 'Cello']),
    ('sopros', ['Saxophone', 'Trumpet', 'Brass instrument', 'Trombone', 'Flute', 'Wind instrument, woodwind instrument']),
    ('percussão', ['Percussion', 'Bongo', 'Conga', 'Timbales', 'Shaker', 'Cowbell', 'Maraca']),
]


def _pasta() -> str:
    p = os.environ.get('MOTOR_MODELOS', os.path.join(os.path.expanduser('~'), '.cache', 'pulso-motor'))
    os.makedirs(p, exist_ok=True)
    return p


_MODELO = None


def _carregar():
    global _MODELO
    if _MODELO is not None:
        return _MODELO
    import torch
    from panns_inference.config import labels  # baixa a lista de classes do AudioSet na primeira vez
    from panns_inference.models import Cnn14

    ck = os.path.join(_pasta(), 'Cnn14_mAP=0.431.pth')
    if not os.path.exists(ck) or os.path.getsize(ck) < 3e8:
        tmp = ck + '.part'
        urllib.request.urlretrieve(CKPT_URL, tmp)
        os.replace(tmp, ck)
    m = Cnn14(sample_rate=32000, window_size=1024, hop_size=320, mel_bins=64, fmin=50, fmax=14000, classes_num=len(labels))
    sd = torch.load(ck, map_location='cpu', weights_only=False)
    m.load_state_dict(sd['model'])
    m.eval()
    _MODELO = (m, list(labels))
    return _MODELO


def classificar(mix: np.ndarray, sr: int, energia_faixas: dict[str, float] | None = None) -> dict | None:
    """mix: [2, n] ou [n]. Devolve {estilo, instrumentos, tags} ou None se o modelo não estiver disponível.

    Qualquer falha aqui só tira o estilo da música: os charts e a análise seguem normalmente.
    """
    try:
        return _classificar(mix, sr, energia_faixas)
    except Exception as e:  # sem torch/pesos ou erro no modelo: o motor segue sem estilo
        print(f'[estilo] não foi possível classificar ({type(e).__name__}: {e})')
        return None


def _classificar(mix: np.ndarray, sr: int, energia_faixas: dict[str, float] | None) -> dict | None:
    import librosa
    import torch

    modelo, labels = _carregar()
    y = mix.mean(0) if mix.ndim == 2 else mix
    y = librosa.resample(y.astype(np.float32), orig_sr=sr, target_sr=32000)
    n = len(y)
    seg = 32000 * 10
    if n < seg:
        y = np.pad(y, (0, seg - n))
        n = seg
    starts = [int((n - seg) * f) for f in (0.1, 0.25, 0.4, 0.55, 0.7, 0.85)]
    lote = np.stack([y[s:s + seg] for s in starts])
    with torch.no_grad():
        out = modelo(torch.from_numpy(lote), None)['clipwise_output'].numpy()
    prob = out.mean(0)
    ix = {lb: i for i, lb in enumerate(labels)}
    p = lambda nomes: float(max((prob[ix[n]] for n in nomes if n in ix), default=0.0))  # noqa: E731
    # estilo
    sc = {k: p(v[1]) for k, v in ESTILOS.items()}
    acc, latin = p(['Accordion']), p(['Music of Latin America'])
    perc = max(p(['Tambourine']), p(['Ukulele', 'Mandolin']), p(['Percussion']))
    sc['forro'] = acc * 1.6 + 0.4 * latin if acc > 0.08 else 0.0
    # samba/pagode sai no AudioSet como "salsa" + "música latino-americana" (medido: Sou Pagodeiro, salsa 0,43 e
    # América Latina 0,24); com esse sinal forte, para o público do jogo pagode é o palpite mais provável
    salsa = p(['Salsa music'])
    sc['pagode'] = (max(salsa, latin) * 1.12 + perc * 0.5) if latin > 0.12 and acc < 0.08 else 0.0
    nomes = {k: v[0] for k, v in ESTILOS.items()} | {'forro': 'Forró', 'pagode': 'Pagode / samba'}
    ordem = sorted(sc, key=lambda k: -sc[k])
    best, second = ordem[0], ordem[1]
    conf = float(min(1.0, sc[best] / 0.4) * min(1.0, (sc[best] - sc[second]) / max(0.05, sc[best]) * 2))
    # instrumentos: modelo + faixas separadas (energia)
    inst = []
    for nome, classes in INSTRUMENTOS:
        v = p(classes)
        if nome == 'voz' and energia_faixas:
            v = max(v, 0.35 if energia_faixas.get('vocals', 0) > 0.08 else 0)
        if nome == 'bateria' and energia_faixas:
            v = max(v, 0.35 if energia_faixas.get('drums', 0) > 0.1 else 0)
        if nome == 'baixo' and energia_faixas:
            v = max(v, 0.3 if energia_faixas.get('bass', 0) > 0.06 else 0)
        if v >= 0.12:
            inst.append({'nome': nome, 'p': round(v, 3)})
    # a faixa "outros" (tudo que não é voz, bateria e baixo) tem energia: diga qual é o instrumento dela, mesmo
    # que na mistura o modelo dê pouca chance (guitarra distorcida no metal, cavaquinho no pagode)
    if energia_faixas and energia_faixas.get('other', 0) > 0.12:
        nomes_inst = {n for n, _ in INSTRUMENTOS}
        ja = {i['nome'] for i in inst}
        cand = [(n, p(c)) for n, c in INSTRUMENTOS if n in nomes_inst - ja - {'voz', 'bateria', 'baixo', 'percussão'}]
        if cand:
            n, v = max(cand, key=lambda x: x[1])
            if v >= 0.01:
                inst.append({'nome': n, 'p': round(max(v, 0.12), 3)})
    inst.sort(key=lambda d: -d['p'])
    top = np.argsort(-prob)[:12]
    return {
        'estilo': {'id': best, 'nome': nomes[best], 'confianca': round(conf, 2), 'segundo': nomes[second]},
        'instrumentos': inst,
        'tags': [{'classe': labels[i], 'p': round(float(prob[i]), 3)} for i in top],
    }


def energia_faixas(faixas: dict[str, np.ndarray]) -> dict[str, float]:
    """Parte de cada faixa separada na energia total (0..1)."""
    e = {k: float((v.astype(np.float32) ** 2).mean()) for k, v in faixas.items()}
    tot = sum(e.values()) + 1e-12
    return {k: v / tot for k, v in e.items()}
