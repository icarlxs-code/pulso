"""Treina o motor de decisão com charts de referência (teclas medidas de vídeos de jogos profissionais).

  python aprender.py --musicas A:audio:ref_notes.json:analise-motor.json ... --saida pesos.json [--validar pasta]

Cada ataque candidato (da mistura e do motor de faixas) vira um exemplo; o rótulo é 1 se a referência tem uma
tecla a até 30 ms. Regressão logística com regularização L2. --validar: para cada música, treina sem ela, gera
os charts e mede contra a referência (deixa-uma-de-fora), e compara com as regras fixas.
"""
import argparse
import json
import os
import subprocess
import tempfile

import numpy as np

from qualidade import avaliar, carregar_charts, near

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
BUILD = os.path.join(RAIZ, 'tools', 'engine', '.build')


def caracteristicas(audio, motor):
    r = subprocess.run(['node', os.path.join(BUILD, 'caracteristicas.mjs'), audio, motor], check=True, capture_output=True, text=True, cwd=RAIZ)
    return json.loads(r.stdout)


def atraso(ref_t, cand_t):
    """Atraso fixo da gravação: o que mais põe teclas da referência sobre ataques candidatos."""
    offs = np.arange(-0.4, 0.4, 0.002)
    sc = [near(ref_t + o, cand_t, 0.03)[0].mean() for o in offs]
    return float(offs[int(np.argmax(sc))])


def treinar(X, y, lam=2.0, it=60):
    w = np.zeros(X.shape[1])
    for _ in range(it):
        p = 1 / (1 + np.exp(-X @ w))
        g = X.T @ (p - y) + lam * np.r_[0, w[1:]]
        H = (X.T * (p * (1 - p))) @ X + lam * np.diag(np.r_[1e-6, np.ones(X.shape[1] - 1)])
        w -= np.linalg.solve(H, g)
    return w


def exemplos(dados, caminho):
    X, y = [], []
    for d in dados:
        c = d['feats'][caminho]
        t = np.array([e['t'] for e in c])
        f = np.array([e['f'] for e in c])
        ref = d['ref'] + d['atraso']
        m = (t >= ref.min() - 0.1) & (t <= ref.max() + 0.1)
        lab, _ = near(t[m], ref, 0.03)
        X.append(f[m])
        y.append(lab.astype(float))
    return np.vstack(X), np.concatenate(y)


def gerar(audio, motor, pesos, saida):
    env = dict(os.environ)
    if pesos is not None:
        p = os.path.join(saida, 'pesos.json')
        json.dump(pesos, open(p, 'w'))
        env['PESOS'] = p
    subprocess.run(['node', os.path.join(BUILD, 'gerar.mjs'), audio, motor, saida, 'x'], check=True, capture_output=True, env=env, cwd=RAIZ)
    return carregar_charts(os.path.join(saida, 'charts.json'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--musicas', nargs='+', required=True)
    ap.add_argument('--saida', required=True)
    ap.add_argument('--validar')
    a = ap.parse_args()
    dados = []
    for m in a.musicas:
        k, audio, refp, motor = m.split(':')
        ref = np.array(sorted(n['t'] for n in json.load(open(refp))['notes']))
        feats = caracteristicas(audio, motor)
        cand = np.array(sorted(e['t'] for e in feats['motor']))
        dados.append({'k': k, 'audio': audio, 'motor': motor, 'ref': ref, 'refjson': json.load(open(refp)), 'feats': feats, 'atraso': atraso(ref, cand)})
        print(k, 'atraso', round(dados[-1]['atraso'] * 1000), 'ms', flush=True)
    pesos = {}
    for caminho in ('motor', 'mistura'):
        X, y = exemplos(dados, caminho)
        pesos[caminho] = [round(float(v), 4) for v in treinar(X, y)]
        print(caminho, 'exemplos', len(y), 'positivos', int(y.sum()))
    json.dump(pesos, open(a.saida, 'w'))
    if not a.validar:
        return
    linhas = []
    for d in dados:
        outros = [x for x in dados if x is not d]
        pw = {}
        for caminho in ('motor', 'mistura'):
            X, y = exemplos(outros, caminho)
            pw[caminho] = [float(v) for v in treinar(X, y)]
        res = {}
        with tempfile.TemporaryDirectory(dir=a.validar) as tmp:
            for nome, motor, p in [('regras_mistura', 'nenhum', {}), ('aprendido_mistura', 'nenhum', {'mistura': pw['mistura']}),
                                   ('regras_motor', d['motor'], {}), ('aprendido_motor', d['motor'], {'motor': pw['motor']})]:
                ch = gerar(d['audio'], motor, p, tmp)
                r = avaliar(d['refjson'], ch, atraso=d['atraso'])
                res[nome] = {x: (r[x]['teclas_s'], r[x]['precisao'], r[x]['acaso'], r[x]['cobertura']) for x in ('normal', 'hard', 'extreme')}
        linhas.append((d['k'], res))
        print(d['k'], json.dumps(res), flush=True)
    json.dump(linhas, open(os.path.join(a.validar, 'validacao.json'), 'w'))


if __name__ == '__main__':
    main()
