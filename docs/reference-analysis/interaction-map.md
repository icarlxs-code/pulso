# Mapa de interações e animações

Medições feitas quadro a quadro (30 fps no video_01, ~60 fps nos demais). Durações têm erro de ±1 quadro
(±33 ms no video_01, ±17 ms nos outros).

## 1. Tipos de nota e gesto

| Nota | Aparência | Gesto esperado | Feedback no acerto | Evidência | Conf. |
|---|---|---|---|---|---|
| Toque | Bloco preto brilhante, borda chanfrada, barra horizontal luminosa na cor do tema | Tocar quando o bloco cobre a zona de acerto | A célula da zona vira branca, o bloco some, a pista acende na cor de acerto, aparece "PERFECT+" | `video_01 -- 00:05.880` | C |
| Swipe (8 direções) | Bloco preto com seta branca (↑ ↓ ← → ↖ ↗ ↙ ↘) | Deslizar na direção da seta quando chega à zona | Célula branca com a seta preta; seta "fantasma" sai voando na direção do gesto e some em ~150 ms | `video_01 -- 15.233–15.433`, `video_02 -- 00:45–01:25` | C |
| Swipe duplo | Dois blocos com seta lado a lado no mesmo instante | Dois polegares ao mesmo tempo | Igual ao swipe, nas duas pistas | `video_02 -- 01:00.200`, `video_03 -- 01:09–01:16` | C |
| Toque duplo | Dois blocos lado a lado | Dois toques simultâneos | Duas células brancas | `video_01 -- 00:34`, `video_02 -- 00:31` | C |
| Hold | Fita preta com linha central luminosa; cabeça arredondada com um ponto luminoso | Tocar na cabeça e manter até o fim | A fita fica **branca** com linha e ponto pretos; a cabeça fica presa na zona e a fita é consumida; a pista fica acesa durante todo o hold | `video_02 -- 00:57–00:59` | C |
| Hold curvo (muda de pista) | Fita que dobra em diagonal entre pistas | Manter o dedo e acompanhar lateralmente | O ponto preso na zona desliza de lado seguindo o caminho | `video_02 -- 01:01.400–01:01.700` | C |
| Hold que termina em swipe | Fita com seta na ponta final (ex.: ←) | Manter e, no fim, deslizar na direção | A ponta com seta encolhe até a zona | `video_02 -- 01:02`, `01:15`, `62.2–62.6` | C (o gesto final é **I**) |
| Nota de fase | Bloco preto com disco branco e logotipo, aro azul-claro (laranja no tema laranja) | Tocar | Bônus grande (+1.195 em `video_01 -- 00:10.000`, +1.163 no fim), onda circular, troca de fase | `video_01 -- 00:09.100–00:10.900` | C |

Antes de cada nota de fase há ~0,5 s sem notas (respiro). [I]

## 2. Julgamento, sequência e multiplicador

| Regra | Evidência | Conf. |
|---|---|---|
| Categorias vistas: PERFECT+, PERFECT, GREAT | Resultado `video_01 -- 02:04` (566/55/0), imagem 10 (445/66/1) | C |
| MISS existe e quebra a sequência | Não aparece nos vídeos; imagem 1 mostra ×1 no FINAL STAGE | ? |
| Multiplicador por sequência: ×2 aos 10, ×3 aos 25, ×4 aos 50, ×5 aos 100 | `video_01 -- 00:06, 00:09, 00:18, 00:34` | C |
| Arco do placar = progresso até o próximo multiplicador, zera ao subir | Arco cresce de ×3 → ×4 e reinicia | I |
| No ×5 o arco continua enchendo | `video_01 -- 00:44–01:58` | C (significado **?**) |
| Avisos de sequência: 10, 25, 50, 100, 200, 300, 400, 500 | Ver índice | C |
| Cor do aviso: verde (10), amarelo (25), roxo (50+) | `video_01 -- 00:06, 00:09, 00:18` | C |
| Pontuação máxima = 100.000 | Amigos com 100.000 exatos (`video_02/03 -- 00:00`) | C |
| Valor de um PERFECT+ em ×1 ≈ 32,5 pontos numa música de 621 notas | 10 acertos → 325 (`video_01 -- 00:06`) | C |
| Pontuação normalizada pelo número de notas (máximo fixo) | 100.000 vale para músicas diferentes | I |

## 3. Fases (stages)

Sequência: INTRO → STAGE 2 → STAGE 3 → STAGE 4 → FINAL STAGE → SONG COMPLETE.
Cada troca acontece **no acerto de uma nota de fase** (`video_01 -- 00:10.000, 00:25.5, 00:42.9, 01:11.9, 01:58.6`).
As trocas coincidem com mudanças de seção da música (pausa de notas, nova energia). [I]

O que acontece numa troca (`video_01 -- 00:09.900–00:11.400`):

| t (s) | Evento |
|---|---|
| 0,00 | Acerto da nota de fase; rótulo do placar troca na hora; bônus somado |
| 0,00–0,30 | Anéis concêntricos se expandem em volta do placar |
| 0,10–1,00 | Onda circular (disco de vidro com anéis) cresce de ~60 px para ~250 px de raio a partir da célula acertada, desaparecendo |
| 0,40–1,50 | Faixa escura translúcida com "STAGE N" espaçado sobe devagar pela pista (y 43% → 41%) e some |

## 4. Início, pausa e fim

| Interação | Comportamento | Evidência | Conf. |
|---|---|---|---|
| Tap to start | As primeiras notas já estão sobre a zona; tocar inicia a música | `video_02/03 -- 00:00` | C |
| Os toques iniciais pontuam? | Placar fica em 0 após o início | `video_02 -- 00:01–00:04` | I (não pontuam) |
| Pausa | Botão existe; menu não mostrado | todos | ? |
| Fim | Última nota de fase → SONG COMPLETE → transição (~1,6 s) → resultado | `video_01 -- 01:58.6–02:00.2` | C |
| Resultado | Contagem ~1,6 s → medalha (~0,8 s de clarão) → estatísticas → recompensa → CONTINUE (~5 s no total) | `video_01 -- 02:00.2–02:04.5` | C |
| Repetir | RETRY ao lado de CONTINUE | imagem 10 | C (estático) |

## 5. Inventário de animações

| Animação | Gatilho | Inicial → final | Duração | Curva | Repete | Movimento reduzido (proposta [D]) |
|---|---|---|---|---|---|---|
| Descida das notas | Tempo musical | Topo da pista → zona de acerto | ~1,0 s visível (Extreme) | Perspectiva real (não é easing) | Contínua | Mantida (é a mecânica) |
| Flash da célula | Acerto | Branco 100% → cor base | ~350 ms | Saída suave (decai rápido no início) | Por acerto | Opacidade menor |
| Brilho da pista | Acerto | Cor de acerto saturada → cinza | ~400 ms | Linear/saída suave | Por acerto | Mantido, menos intenso |
| Brilho contínuo do hold | Hold ativo | Pista acesa | Duração do hold | — | — | Mantido |
| Texto de julgamento | Acerto | Surge 1–2 quadros depois, pulsa e fica | ~120 ms de pulso | Saída suave | Por acerto | Sem escala |
| Clarão horizontal (ciano/magenta) | Acerto | Linha luminosa na altura do julgamento com brilhos nas pontas | ~150 ms | Saída | Por acerto | Desligado com "reduzir flashes" |
| Aviso de sequência | Marcos 10/25/50/100… | Aparece sob o julgamento | ~1,0 s | Saída | Por marco | Sem movimento |
| Seta fantasma do swipe | Acerto de swipe | Seta sai da célula na direção e some | ~150–250 ms | Saída | Por acerto | Desligada |
| Halo do placar | Batida da música [I] | Disco branco atrás do placar pulsa | ~1 batida | Saída | Contínuo | Desligado |
| Fundo aceso | Chegar a ×4 | Escuro → cor do tema com raios | ~300 ms | Saída | 1 vez | Troca sem animação |
| Onda da nota de fase | Nota de fase | Anel cresce e some | ~0,9 s | Saída | Por fase | Só um anel fino |
| Faixa de fase | Troca de fase | Sobe e some | ~1,1 s | Linear | Por fase | Aparece e some parada |
| Equalizador lateral | Áudio | Tracinhos variam com o volume | Contínuo | — | — | Estático |
| Transição de fim | SONG COMPLETE | Pista some → círculos → capa | ~1,6 s | Saída | 1 vez | Corte com fade |
| Contagem de pontos | Tela de resultado | 0 → final | ~1,6 s | Saída forte | 1 vez | Valor final direto |
| Medalha | Após contagem | Clarão branco/roxo com anéis → faixa da medalha | ~0,8 s | Saída | 1 vez | Sem clarão |

## 6. Fluxo observado (resumo)

```mermaid
stateDiagram-v2
    [*] --> PrePartida: escolher música
    PrePartida --> Jogando: tocar as notas iniciais
    Jogando --> Jogando: acertos (sequência, multiplicador)
    Jogando --> TrocaDeFase: nota de fase
    TrocaDeFase --> Jogando
    Jogando --> MusicaCompleta: última nota de fase
    MusicaCompleta --> Resultado: transição ~1,6 s
    Resultado --> [*]: CONTINUE
    Resultado --> PrePartida: RETRY (imagem 10)
```
