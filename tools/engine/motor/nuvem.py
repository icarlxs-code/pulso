"""Processa as músicas da nuvem (Supabase) com o motor.

Por padrão só SIMULA: baixa, analisa e mostra o resultado, sem gravar nada. Com --gravar, troca os charts das
músicas processadas e envia a análise (para o editor de charts). Uma música entra na fila quando os charts dela
não vieram do motor na versão atual (sem "+motor<versão>") e nunca foram corrigidos à mão ("+editado").
"""
import json
import os
import tempfile
import urllib.request

from . import VERSAO

URL = os.environ.get('SUPABASE_URL', 'https://iplntqahpsrauwfnkjdm.supabase.co')
KEY = os.environ.get('SUPABASE_KEY', 'sb_publishable_HVDDDofJfb-nhhFaRL_GFw_IeVaXwhm')
BUCKET = 'songs'


def _req(method: str, path: str, body: bytes | None = None, headers: dict | None = None):
    h = {'apikey': KEY, 'Authorization': f'Bearer {KEY}'}
    h.update(headers or {})
    r = urllib.request.Request(URL + path, data=body, method=method, headers=h)
    with urllib.request.urlopen(r, timeout=120) as resp:
        return resp.read()


def precisa(charts: dict) -> bool:
    versoes = [c.get('version', '') for c in (charts or {}).values() if isinstance(c, dict)]
    if any('+editado' in v for v in versoes):
        return False
    # voz separada no aparelho: o servidor só refaz quando o motor dele é de uma versão nova (para todas as
    # músicas ficarem com as regras novas na hora, sem esperar o celular separar a voz de novo)
    if versoes and all('+motorapp' in v for v in versoes) and all(v.split('+')[0] >= '5.6' for v in versoes):
        return False
    return not versoes or any(f'+motor{VERSAO}' not in v for v in versoes)


def removida(r: dict) -> bool:
    """Música excluída no app (marcada no banco quando a exclusão de verdade ainda não é permitida)."""
    return bool((r.get('meta') or {}).get('removida'))


def pendentes() -> int:
    """Quantas músicas esperam o motor (só a biblioteca padrão do Python: roda antes de instalar o pesado)."""
    rows = json.loads(_req('GET', '/rest/v1/songs?select=id,charts,meta&order=created_at.desc&limit=500'))
    return sum(1 for r in rows if not removida(r) and precisa(r.get('charts')))


def processar_nuvem(limite: int = 20, separador: str = 'auto', gravar: bool = False) -> None:
    from .__main__ import processar

    rows = json.loads(_req('GET', '/rest/v1/songs?select=id,charts,audio_path,meta&order=created_at.desc&limit=500'))
    fila = [r for r in rows if not removida(r) and precisa(r.get('charts'))][:limite]
    print(f'{len(rows)} músicas na nuvem; {len(fila)} para processar; {"GRAVANDO" if gravar else "simulação (nada é gravado)"}')
    for r in fila:
        ident = r['id']
        try:
            with tempfile.TemporaryDirectory() as tmp:
                audio = os.path.join(tmp, 'audio')
                with open(audio, 'wb') as f:
                    f.write(_req('GET', f'/storage/v1/object/public/{BUCKET}/{r["audio_path"]}'))
                res = processar(audio, tmp, ident, separador)
                print(ident, (r.get('meta') or {}).get('title', '?'), '-', (r.get('meta') or {}).get('artist', '?'), json.dumps(res, ensure_ascii=False))
                if not gravar:
                    continue
                charts = json.load(open(os.path.join(tmp, 'charts.json')))
                _req('POST', f'/storage/v1/object/{BUCKET}/{ident}/analise.json', open(os.path.join(tmp, 'analise.json'), 'rb').read(),
                     {'Content-Type': 'application/json', 'x-upsert': 'true'})
                # confere de novo: alguém pode ter editado à mão enquanto processávamos
                atual = json.loads(_req('GET', f'/rest/v1/songs?select=charts&id=eq.{ident}'))
                if atual and not precisa(atual[0].get('charts')):
                    print(ident, 'mudou durante o processamento; mantido como está')
                    continue
                antes = ', '.join(sorted({c.get('version', '?') for c in (atual[0].get('charts') or {}).values()})) if atual else '?'
                linhas = json.loads(_req('PATCH', f'/rest/v1/songs?id=eq.{ident}', json.dumps({'charts': charts}).encode(),
                                         {'Content-Type': 'application/json', 'Prefer': 'return=representation'}) or b'[]')
                # prova: lê de novo da nuvem (a regra de acesso pode recusar sem dar erro: 0 linhas alteradas)
                depois = json.loads(_req('GET', f'/rest/v1/songs?select=charts&id=eq.{ident}'))
                v = ', '.join(sorted({c.get('version', '?') for c in (depois[0].get('charts') or {}).values()})) if depois else '?'
                ok = bool(linhas) and f'+motor{VERSAO}' in v
                print(ident, 'GRAVADO' if ok else 'NÃO GRAVADO (a nuvem recusou a alteração)', '| antes:', antes, '| agora:', v)
                # estilo e instrumentos vão para os dados da música (o app mostra na tela da música)
                analise = json.load(open(os.path.join(tmp, 'analise.json')))
                if analise.get('estilo') and r.get('meta') is not None:
                    meta = dict(r['meta'])
                    meta['estilo'] = analise['estilo']['estilo']
                    meta['instrumentos'] = [i['nome'] for i in analise['estilo']['instrumentos']]
                    _req('PATCH', f'/rest/v1/songs?id=eq.{ident}', json.dumps({'meta': meta}).encode(),
                         {'Content-Type': 'application/json', 'Prefer': 'return=minimal'})
        except Exception as e:  # uma música com problema não para as outras
            print(ident, 'falhou:', type(e).__name__, e)
