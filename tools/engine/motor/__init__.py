"""Motor de interpretação musical do Pulso (análise pesada, fora da partida).

Separa a música em faixas (voz, bateria, baixo, outros), analisa cada uma e grava um JSON de análise que o
gerador de charts do jogo (src/analysis/generate.ts) transforma em charts. Ver tools/engine/README.md.
"""

VERSAO = '1.0.0'
