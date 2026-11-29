# Terceira leva de vídeos (29/11/2026, noite)

## Arquivos
| Arquivo | Conteúdo | Resultado |
|---|---|---|
| 00f1bcb2 (131 s, 576×1280, 30 fps) | partida completa, tema verde, Extremo (mesmo que `video_01`) | medido |
| 063468be (9 s, 576×1024) | filmagem com as mãos | sem teclas detectadas (layout diferente) |
| faa3194b (9,7 s, 576×1024) | filmagem com as mãos | sem teclas detectadas (layout diferente) |

## Método (repetível)
1. Vídeo reduzido a 72×128 em cinza, 30 fps (ffmpeg).
2. Teclas: brilho médio de cada pista logo abaixo da zona de acerto (linhas 107–124; colunas 7–21, 29–43, 50–65).
   Uma tecla = salto de brilho > 12 níveis em um quadro; repetições em 0,10 s viram uma só.
   Resultado no vídeo de 131 s: 245 + 183 + 202 = 630 teclas (4,8 por segundo).
3. Áudio: STFT (1024, hop 256) e fluxo espectral em três faixas (graves 40–150 Hz, médios 150–2000 Hz, agudos 2–8 kHz).
4. Medida: para cada deslocamento de −0,3 a +0,3 s, fração de teclas com um ataque do áudio a até 30 ms.
   Compara-se o melhor deslocamento com a mediana dos deslocamentos (o acaso).

## Resultado (vídeo de 131 s)
| Faixa | Melhor atraso | Acerto no melhor atraso | Acaso (mediana) |
|---|---|---|---|
| Graves | −0,07 s | 0,64 | 0,46 |
| Médios | −0,09 s | 0,64 | 0,42 |
| Agudos | −0,08 s | 0,67 | 0,35 |

Leitura: as teclas do vídeo caem **cerca de 80 ms depois** do ataque do áudio, nas três faixas. Esse atraso
vem da gravação e de quem toca, não da regra do jogo. Com ele descontado, o alinhamento fica bem acima do acaso.

## Limites honestos
- Não separa instrumentos por nome (piano, voz, sax): só por faixa de frequência. Por isso não dá para afirmar
  "a tecla segue o piano" por este método.
- Os dois vídeos curtos não têm o mesmo layout da partida: não foi possível medir.
- Ao checar qualquer padrão, use o mesmo método nos três, com o mesmo atraso.
