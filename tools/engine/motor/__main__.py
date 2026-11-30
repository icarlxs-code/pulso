"""Linha de comando do motor.

  python -m motor analisar <audio> --saida <pasta> [--id ID] [--separador auto|demucs|mdx]
      separa as faixas, analisa e gera os charts (charts.json, analise.json, analise-motor.json)
  python -m motor nuvem [--limite N] [--gravar]
      processa as músicas da nuvem cujos charts ainda não vieram do motor; sem --gravar só simula
"""
import argparse
import json
import os
import subprocess
import sys
import time

from . import VERSAO, cache
from .analise import analisar
from .audio import decodificar, impressao
from .separar import separar

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
GERAR = os.path.join(RAIZ, 'tools', 'engine', '.build', 'gerar.mjs')


def empacotar() -> None:
    """Empacota o gerador do jogo (TypeScript) para rodar no Node."""
    subprocess.run(['npx', 'rolldown', 'tools/engine/gerar.ts', '--platform', 'node', '--format', 'esm', '-o', GERAR],
                   cwd=RAIZ, check=True, capture_output=True)


def processar(audio: str, saida: str, ident: str, separador: str = 'auto', etapa=None) -> dict:
    """`etapa(nome, duracao_s, em_cache)`: avisa em que parte está (o app mostra a porcentagem)."""
    etapa = etapa or (lambda *a: None)
    os.makedirs(saida, exist_ok=True)
    t0 = time.time()
    x = decodificar(audio)
    dur = x.shape[1] / 44100
    chave = impressao(audio)
    faixas = None
    nome_sep = None
    nomes = {'auto': ['demucs-htdemucs', 'mdx-net-kuielab'], 'demucs': ['demucs-htdemucs'], 'mdx': ['mdx-net-kuielab']}[separador]
    for nome in nomes:
        faixas = cache.carregar(f'{chave}-{nome}')
        if faixas is not None:
            nome_sep = nome
            break
    etapa('separando', dur, faixas is not None)
    if faixas is None:
        faixas, nome_sep = separar(x, separador if separador in ('demucs', 'mdx') else 'auto')
        cache.salvar(f'{chave}-{nome_sep}', faixas)
    t1 = time.time()
    etapa('analisando', dur, False)
    n = min(x.shape[1], *(v.shape[1] for v in faixas.values()))
    an = analisar({k: v[:, :n] for k, v in faixas.items()}, x[:, :n])
    an['versao'] = VERSAO
    an['separador'] = nome_sep
    # estilo e instrumentos (modelo treinado no AudioSet + energia das faixas separadas)
    from .estilo import classificar, energia_faixas
    ef = energia_faixas(faixas)
    an['energiaFaixas'] = {k: round(v, 4) for k, v in ef.items()}
    est = classificar(x[:, :n], 44100, ef)
    if est:
        an['estilo'] = est
    p = os.path.join(saida, 'analise-motor.json')
    with open(p, 'w') as f:
        json.dump(an, f)
    t2 = time.time()
    etapa('gerando', dur, False)
    if not os.path.exists(GERAR):
        empacotar()
    r = subprocess.run(['node', GERAR, audio, p, saida, ident], cwd=RAIZ, check=True, capture_output=True, text=True)
    res = json.loads(r.stdout.strip().splitlines()[-1])
    res.update({'separacao_s': round(t1 - t0, 1), 'analise_s': round(t2 - t1, 1), 'total_s': round(time.time() - t0, 1), 'separador': nome_sep})
    if est:
        res['estilo'] = f"{est['estilo']['nome']} ({est['estilo']['confianca']:.0%}; 2º {est['estilo']['segundo']})"
        res['instrumentos'] = ', '.join(i['nome'] for i in est['instrumentos'])
        res['tags'] = ', '.join(f"{t['classe']} {t['p']:.2f}" for t in est['tags'][:6])
    return res


def main() -> None:
    ap = argparse.ArgumentParser(prog='motor')
    sub = ap.add_subparsers(dest='cmd', required=True)
    a = sub.add_parser('analisar')
    a.add_argument('audio')
    a.add_argument('--saida', required=True)
    a.add_argument('--id', default='musica')
    a.add_argument('--separador', default='auto', choices=['auto', 'demucs', 'mdx'])
    n = sub.add_parser('nuvem')
    n.add_argument('--limite', type=int, default=20)
    n.add_argument('--separador', default='auto', choices=['auto', 'demucs', 'mdx'])
    n.add_argument('--gravar', action='store_true', help='grava os charts e a análise na nuvem (sem isso, só simula)')
    args = ap.parse_args()
    if args.cmd == 'analisar':
        print(json.dumps(processar(args.audio, args.saida, args.id, args.separador), ensure_ascii=False))
    else:
        from .nuvem import processar_nuvem
        processar_nuvem(args.limite, args.separador, args.gravar)


if __name__ == '__main__':
    sys.exit(main())
