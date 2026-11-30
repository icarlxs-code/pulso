"""Processa as músicas da nuvem (Supabase) com o motor.

Por padrão só SIMULA: baixa, analisa e mostra o resultado, sem gravar nada. Com --gravar, troca os charts das
músicas processadas e envia a análise (para o editor de charts). Uma música entra na fila quando os charts dela
não vieram do motor na versão atual (sem "+motor<versão>") e nunca foram corrigidos à mão ("+editado").
"""
import json
import os
import tempfile
import threading
import time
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


# ------------------------------------------------------------------ andamento (o app mostra ao vivo)
# meta.processamento = {etapa, p (0..1), texto, posicao, total, atualizado (ms), motor}. O app lê isso a cada
# poucos segundos enquanto há música processando. Etapas e a fatia da barra de cada uma:
FAIXAS = {
    'baixando': (0.08, 0.12),
    'separando': (0.12, 0.62),
    'analisando': (0.62, 0.88),
    'gerando': (0.88, 0.96),
    'gravando': (0.96, 0.99),
}
TEXTOS = {
    'fila': 'Na fila do servidor',
    'preparando': 'Servidor preparando o motor',
    'baixando': 'Baixando a música',
    'separando': 'Separando voz, bateria, baixo e instrumentos',
    'analisando': 'Analisando ritmo, groove e voz',
    'gerando': 'Criando as notas',
    'gravando': 'Gravando no banco',
    'pronta': 'Pronta com o motor novo',
    'erro': 'Falhou no servidor',
}


def marcar(ident: str, etapa: str, p: float, extra: dict | None = None, **campos) -> None:
    """Grava o andamento na meta da música (lê a meta atual antes, para não apagar nada)."""
    try:
        r = json.loads(_req('GET', f'/rest/v1/songs?select=meta&id=eq.{ident}'))
        if not r or r[0].get('meta') is None or removida(r[0]):
            return
        meta = dict(r[0]['meta'])
        meta['processamento'] = {'etapa': etapa, 'p': round(max(0.0, min(1.0, p)), 3), 'texto': TEXTOS.get(etapa, etapa),
                                 'atualizado': int(time.time() * 1000), 'motor': VERSAO, **campos}
        if extra:
            meta.update(extra)
        _req('PATCH', f'/rest/v1/songs?id=eq.{ident}', json.dumps({'meta': meta}).encode(),
             {'Content-Type': 'application/json', 'Prefer': 'return=minimal'})
    except Exception as e:  # o andamento nunca atrapalha o processamento
        print(ident, 'aviso: andamento não gravado:', type(e).__name__, e)


class Andamento:
    """Avança a barra dentro da etapa pelo tempo esperado e grava a cada poucos segundos."""

    def __init__(self, ident: str, posicao: int, total: int):
        self.ident, self.posicao, self.total = ident, posicao, total
        self.etapa, self.t0, self.esperado = 'baixando', time.time(), 5.0
        self._fim = threading.Event()
        self._lock = threading.Lock()
        self._t = threading.Thread(target=self._loop, daemon=True)
        self._t.start()

    def p(self) -> float:
        a, b = FAIXAS.get(self.etapa, (0.0, 0.0))
        f = min(0.95, (time.time() - self.t0) / max(1.0, self.esperado))
        return a + (b - a) * f

    def gravar(self) -> None:
        with self._lock:
            marcar(self.ident, self.etapa, self.p(), posicao=self.posicao, total=self.total)

    def __call__(self, etapa: str, dur: float = 0.0, cache: bool = False) -> None:
        # tempo esperado de cada etapa (servidor do GitHub, só processador): separar ~1,3x a música
        esperado = {'separando': 4.0 if cache else max(30.0, dur * 1.3), 'analisando': max(20.0, dur * 0.22),
                    'gerando': 12.0, 'gravando': 6.0}.get(etapa, 5.0)
        self.etapa, self.t0, self.esperado = etapa, time.time(), esperado
        self.gravar()

    def _loop(self) -> None:
        while not self._fim.wait(6.0):
            self.gravar()

    def parar(self) -> None:
        self._fim.set()
        self._t.join(timeout=10)


def pendentes(marcar_fila: bool = False) -> int:
    """Quantas músicas esperam o motor (só a biblioteca padrão do Python: roda antes de instalar o pesado)."""
    rows = json.loads(_req('GET', '/rest/v1/songs?select=id,charts,meta&order=created_at.desc&limit=500'))
    fila = [r for r in rows if not removida(r) and precisa(r.get('charts'))]
    if marcar_fila:
        # o servidor leva uns minutos instalando o motor: o app já mostra que a música vai ser processada
        for i, r in enumerate(fila):
            marcar(r['id'], 'preparando', 0.03, posicao=i + 1, total=len(fila))
    return len(fila)


def processar_nuvem(limite: int = 20, separador: str = 'auto', gravar: bool = False) -> None:
    from .__main__ import processar

    rows = json.loads(_req('GET', '/rest/v1/songs?select=id,charts,audio_path,meta&order=created_at.desc&limit=500'))
    fila = [r for r in rows if not removida(r) and precisa(r.get('charts'))][:limite]
    print(f'{len(rows)} músicas na nuvem; {len(fila)} para processar; {"GRAVANDO" if gravar else "simulação (nada é gravado)"}')
    if gravar:
        for i, r in enumerate(fila):
            marcar(r['id'], 'fila', 0.05, posicao=i + 1, total=len(fila))
    for i, r in enumerate(fila):
        ident = r['id']
        andamento = Andamento(ident, i + 1, len(fila)) if gravar else None
        try:
            with tempfile.TemporaryDirectory() as tmp:
                audio = os.path.join(tmp, 'audio')
                with open(audio, 'wb') as f:
                    f.write(_req('GET', f'/storage/v1/object/public/{BUCKET}/{r["audio_path"]}'))
                if andamento:
                    andamento('baixando')
                res = processar(audio, tmp, ident, separador, andamento)
                print(ident, (r.get('meta') or {}).get('title', '?'), '-', (r.get('meta') or {}).get('artist', '?'), json.dumps(res, ensure_ascii=False))
                if not gravar:
                    continue
                andamento('gravando')
                charts = json.load(open(os.path.join(tmp, 'charts.json')))
                _req('POST', f'/storage/v1/object/{BUCKET}/{ident}/analise.json', open(os.path.join(tmp, 'analise.json'), 'rb').read(),
                     {'Content-Type': 'application/json', 'x-upsert': 'true'})
                # confere de novo: alguém pode ter editado à mão enquanto processávamos
                atual = json.loads(_req('GET', f'/rest/v1/songs?select=charts&id=eq.{ident}'))
                if atual and not precisa(atual[0].get('charts')):
                    print(ident, 'mudou durante o processamento; mantido como está')
                    andamento.parar()
                    marcar(ident, 'pronta', 1.0)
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
                extra = None
                if analise.get('estilo'):
                    extra = {'estilo': analise['estilo']['estilo'],
                             'instrumentos': [x['nome'] for x in analise['estilo']['instrumentos']]}
                andamento.parar()
                if ok:
                    marcar(ident, 'pronta', 1.0, extra, versao=v)
                else:
                    marcar(ident, 'erro', 0.0, extra, motivo='a nuvem recusou a alteração')
        except Exception as e:  # uma música com problema não para as outras
            print(ident, 'falhou:', type(e).__name__, e)
            if andamento:
                andamento.parar()
                marcar(ident, 'erro', 0.0, motivo=f'{type(e).__name__}: {e}'[:200])
        finally:
            if andamento:
                andamento.parar()
