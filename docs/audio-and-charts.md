# Áudio, sincronia e charts

## Arquivos de áudio

| Item | Valor |
|---|---|
| Codec | MP3 (LAME via ffmpeg), compatível com Android, iOS e desktop |
| Taxa | 192 kbps, 44,1 kHz, estéreo |
| Tamanho | 1,4 MB (58 s) a 2,9 MB (119 s) por faixa; ~9 MB no total |
| Entrega | arquivo inteiro baixado e decodificado antes da partida (sem streaming durante o jogo) |
| Cache offline | service worker guarda as faixas já abertas |
| Nível | pico ≈ −0,5 dBFS (limitador), RMS ≈ −11,5 dBFS |

Licença: composições originais geradas por `tools/music` (sem samples de terceiros). Status "autorizado" no
catálogo. **Nenhuma gravação comercial é usada**, nem como teste.

## Sincronia

1. A batida 0 de cada faixa tem um golpe seco em 0,25 s. Ao carregar, `detectDecoderShift` acha o primeiro
   som no áudio decodificado e corrige o atraso que alguns decodificadores de MP3 inserem.
2. O tempo musical é `getOutputTimestamp()` do AudioContext (o que está saindo no alto-falante agora)
   + extrapolação por `performance.now()`. Sem esse recurso, usa `currentTime − outputLatency`.
3. Toques convertem `event.timeStamp` pelo mesmo mapeamento (o atraso do quadro não entra).
4. Calibração por aparelho: metrônomo de 20 batidas, mediana do desvio dos toques; ajuste manual de ±250 ms.
   Cobre fones Bluetooth (latência que o navegador não informa).
5. Pausa para a fonte de áudio e retoma na mesma posição com um novo agendamento no relógio do contexto.

## Formato do chart (`public/songs/<id>/<dificuldade>.json`)

```json
{
  "format": 1, "song": "neon-carioca", "difficulty": "hard", "version": "1.0.0",
  "timing": { "bpm": 124, "offset": 0.25, "beatsPerBar": 4, "changes": [] },
  "duration": 119.4,
  "notes": [
    { "b": 8, "l": 1, "k": "tap" },
    { "b": 9, "l": 0, "k": "swipe", "d": "upRight" },
    { "b": 10, "l": 2, "k": "hold", "e": 12, "p": [[10.5, 2], [11, 1]], "d": "left" },
    { "b": 16, "l": 1, "k": "stage" }
  ]
}
```

`b` batida, `l` pista, `k` tipo, `d` direção (swipe ou fim do hold), `e` batida final, `p` caminho do hold
`[batida, posição]`. Na carga tudo vira segundos (com mudanças de BPM) e cada nota recebe id estável.

## Pipeline de conteúdo

```
python -I tools/music/build_all.py [id...]   # compõe, renderiza, codifica, gera charts e capas
python -I tools/music/analyze.py             # níveis, primeiro som pós-MP3 e alinhamento notas x ataques
npm test                                     # valida todos os charts publicados e joga cada um até o fim
```

O gerador (`charts.py`) escolhe notas a partir dos **eventos reais** da música (melodia, bateria, arpejo,
acordes), com prioridade, espaçamento por dificuldade, holds em notas longas, swipes em acentos e fins de
frase, notas duplas nos acentos fortes, holds curvos e holds com swipe final. Depois aplica correções
(sobreposição na pista, no máximo duas ações simultâneas) e a validação.

Validações (`validateChart`): nota antes ou depois do áudio, sobreposição na mesma pista, mais de duas ações
simultâneas, densidade acima de 12 notas/s, hold menor que meia batida, mais de 5 notas de fase.

| Faixa | BPM | Normal | Difícil | Extremo |
|---|---|---|---|---|
| Primeiro Pulso | 96 | 42 notas (0,8/s) | 83 (1,6/s) | 81 (1,5/s) |
| Neon Carioca | 124 | 164 (1,4/s) | 385 (3,4/s) | 524 (4,6/s) |
| Maré Alta | 108 | 97 (1,0/s) | 245 (2,6/s) | 390 (4,1/s) |
| Brasa | 140 | 126 (1,3/s) | 354 (3,5/s) | 345 (3,4/s) |

Alinhamento medido (`analyze.py`): no Normal e no Difícil, 93–99% das notas caem a menos de 35 ms de um ataque
detectado (mediana de 8–11 ms). No Extremo a taxa é menor porque o detector perde ataques suaves de baixo e
chimbal; os tempos vêm do próprio renderizador e são exatos por construção.

## Como trocar por músicas licenciadas

1. Colocar `audio.mp3` (ou outro formato suportado) em `public/songs/<id>/`, com o primeiro som conhecido
   (`firstSound` no meta) ou sem correção automática (shift 0).
2. Escrever ou gerar os charts no formato acima (um editor visual é o próximo passo recomendado).
3. Preencher `meta.json`/`catalog.json` com licença, status e créditos. **Só publicar com licença válida.**

## Motor de sincronização

Auditoria, medições, calibração e versionamento do analisador: [sync-engine.md](sync-engine.md).
