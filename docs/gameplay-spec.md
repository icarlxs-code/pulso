# Especificação de gameplay do Pulso

Valores **efetivamente usados no código** (`src/game/engine/rules.ts`). Origem de cada um:
**[APK]** configuração do app de referência, **[V]** medido nos vídeos, **[D]** decisão do Pulso.

## Campo

- 3 pistas em perspectiva; a câmera tem razão distância/janela de 3,4 [V].
- Velocidade relativa ao BPM: a pista mostra N batidas [APK: padrão 2,0].
  Normal 2,8 · Difícil 2,4 · Extremo 2,0 batidas visíveis [D], limitadas a 1,2–1,6 s · 1,0–1,35 s · 0,85–1,1 s
  (música lenta não deixa as teclas preguiçosas). Velocidade única, igual para todos (sem ajuste do jogador).
- **A cada fase as teclas aceleram** e nunca voltam: ×1,00 → ×1,09 → ×1,18 → ×1,27 → ×1,32, com troca suave de
  0,6 s na nota de fase [V: medido em 6 partidas, `reference-analysis/video-analysis-4.md`]. O desenho usa a posição
  acumulada, então nenhuma tecla pula; o julgamento é por tempo e não muda (`src/game/engine/scroll.ts`).
- Zona de acerto (blocos de toque) em 75,2% da altura e pista com 92% da largura na zona [D, pedido do jogador:
  blocos um pouco maiores e mais embaixo; antes 71,7% e 88% [V]]; texto de julgamento em 31% [V].

## Tipos de nota

| Tipo | Gesto | Unidades de pontuação |
|---|---|---|
| Toque | tocar | 1 |
| Swipe (8 direções) | deslizar na direção (60° de tolerância nas retas, 45° nas diagonais [APK]) | 1 |
| Hold | segurar do início ao fim (vogal esticada do cantor, "aaaaa", vira UMA nota longa do começo ao fim da vogal) | 2 (cabeça + fim) + batidas intermediárias |
| Hold curvo | segurar **arrastando junto com o caminho** (tolerância de 0,6 pista; ficar fora do caminho além da folga = ERROU) [D] | idem |
| Hold com swipe final | segurar e deslizar no fim | idem; **só segurar e soltar sem deslizar = ERROU** [D] |
| Nota de fase | tocar; avança a fase (INTRO → FASE 2 → 3 → 4 → FINAL → MÚSICA COMPLETA) [V] | 1 + bônus |

Qual nota um toque acerta [D, regras estritas pedidas pelo jogador em 30/11]:
1. **só a tecla da pista do dedo** (até 0,6 pista do centro dela; com o dedo logo depois da divisa, a pista mais
   perto vem primeiro). Nunca a da pista vizinha. Tecla dupla com os dois polegares perto da divisa é resolvida
   pelos dois dedos juntos;
2. na mesma pista vale a nota mais cedo; só passa para a seguinte se a mais cedo já estiver fora do ÓTIMO;
3. **toque sem tecla por perto é erro** (encerra a partida): quem toca sem parar nas pistas perde;
4. **cedo demais** (antes do BOM, até 260 ms antes) gasta a tecla como erro; **tarde demais** a tecla já errou;
5. uma tecla é consumida uma vez; dois dedos na mesma tecla: um acerta, o outro é toque fora da tecla;
6. **nada acerta sozinho**: deslizar o dedo por cima das teclas não toca; terminar uma nota longa com o dedo na
   tela não começa a próxima (precisa de um toque novo);
7. toque fora da área de jogo (placar, cantos de cima, laterais além de 3/4 de pista) é ignorado; dedo que já
   estava na tela quando a partida começa ou volta da pausa não conta como toque.

Arrastar exige o gesto de verdade [D]: o dedo precisa andar pelo menos max(26 px, 26% da largura da pista) em até
0,26 s; ao soltar, o deslize final precisa de 85% dessa distância em menos de 0,2 s. Tremida do dedo, polegar
rolando devagar ou toque comum não contam como arrasto.

Arrastar: direção errada só é erro quando o dedo encostou na própria nota de arrastar (ou começou na pista dela sem
ter tocado outra nota). Arrasto que sobra de outro gesto (polegar rolando ao soltar, fim de nota longa, o outro
dedo) nunca erra: acerta na direção certa ou é ignorado. Cada dedo é independente: tocar, segurar e arrastar ao
mesmo tempo com dedos diferentes funciona, com qualquer número de dedos na tela.

Transição com o mesmo dedo, sem levantar [D]: **barra → arrastar** — perto do fim da barra (último quarto ou 0,3 s),
arrastar o dedo numa tecla de arrastar **da pista onde o dedo está** termina a barra ali e acerta o arrasto (é um
gesto de verdade, não um acerto automático). As transições automáticas antigas (barra → barra sem levantar,
deslizar por cima de teclas) foram retiradas.

Entrada no celular: eventos de toque nativos (TouchEvent) assim que o aparelho os mostra; sem pinça, rolagem ou
cancelamento de um dedo porque outro encostou. Dedo encostado durante a pausa, a contagem 3-2-1 ou depois do erro
entra na partida no instante em que ela volta (a barra segurada durante a contagem continua).

## Julgamento

Janelas **fixas em milissegundos** [D] (antes eram frações da área-alvo convertidas pelo BPM: o BOM chegava a ±285 ms
no Extremo a 146 BPM e ±355 ms no Normal, e tocar sem parar pegava quase toda tecla):

| Categoria | Toque, cabeça de longa, fase (Extremo) | Arrastar (Extremo) | Pontos brutos |
|---|---|---|---|
| PERFEITO+ | ±35 ms | ±55 ms | 250 |
| PERFEITO | ±65 ms | ±90 ms | 215 |
| ÓTIMO | ±110 ms | ±135 ms | 160 |
| BOM | ±170 ms | ±190 ms | 90 |
| ERROU | passou sem toque; toque antes do BOM (até 260 ms antes); toque fora de tecla; arrasto na direção errada com o dedo na tecla | | 0 |

Difícil ×1,1 e Normal ×1,2 (a dificuldade também está na precisão exigida). Em 01/12 a folga cresceu a pedido do
jogador: a tecla um pouco acima ou um pouco abaixo dos blocos ainda vale, como ÓTIMO ou BOM (no Extremo, o BOM
vai até ~3/4 do comprimento da tecla na tela). O arrastar tem janela maior porque o
instante medido é o começo do movimento reconhecido. Testes: `tests/unit/julgamento-estrito.test.ts` (tocar sem
parar nas três pistas encerra no primeiro toque fora da tecla; toques aleatórios nunca acertam tecla longe) e
`tests/unit/multitoque-matriz.test.ts` (22 casos de vários dedos); no jogo de verdade,
`tools/qa/robo-matriz-multitoque.cjs`.

## Sequência e multiplicador [APK]

| Dificuldade | Marcos |
|---|---|
| Normal | 10 → ×2, 25 → ×3, 50 = barra cheia |
| Difícil | 10 → ×2, 25 → ×3, 50 → ×4, 100 = cheia |
| Extremo | 10 → ×2, 25 → ×3, 50 → ×4, 100 → ×5, 200 = cheia |

- O acerto usa o multiplicador **de antes** dele (o 10º acerto ainda vale ×1) [V].
- **Todo acerto aumenta a sequência** [D] (no APK só PERFEITO+ e PERFEITO; ÓTIMO derrubava um nível e quem acertava
  tudo com folga perdia o ×4/×5).
- Erro: volta ao marco anterior (`dropLevel`, padrão) [APK, nomes] ou zera (`reset`, configurável).
- O cenário "acende" quando a intensidade do marco chega a 0,5 [APK + V].
- Cada subida de multiplicador tem chamada própria [D]: ×2 DOBRO DE PONTOS, ×3 TRIPLO, ×4 QUÁDRUPLO, ×5 QUÍNTUPLO,
  no placar do alto (como na referência, sem cobrir as teclas): o disco se acende num halo, clarão, três ondas de
  choque, faíscas saindo rápido do placar (mais a cada nível), tremida curta no ×4/×5
  e um sopro com faíscas que fica mais agudo a cada nível. No marco de barra cheia a tela pega fogo (som de ignição).
- Fogo de partículas [D] (`src/game/render/fire.ts`): línguas de chama (núcleo branco-amarelo → laranja → vermelho)
  e faíscas só pelas bordas da pista e embaixo dos blocos, nunca por cima das teclas; desenhado em 40% da
  resolução. O brilho (bloom) tem teto: a parte de baixo nunca estoura.
- Fogo e brilho [D] (`stepHeat` em `src/game/render/Playfield.ts`): o fogo começa aos 20 acertos seguidos, forte
  aos 50, máximo aos 200; **sobe rápido** (a tela volta a acender poucos acertos depois que a sequência recomeça)
  e **esfria devagar**: depois de um erro (tutorial ou "continuar") ou de toques imprecisos (BOM/ÓTIMO) o fogo vai
  baixando aos poucos, em alguns segundos, em vez de apagar de uma vez. Na tela de ERROU some mais depressa.

## Pontuação

- Toda nota acertada vale pontos de verdade [D]: com o APK (250 / 200 / 100 / 0) quem acertava todas as notas com
  um pouco de folga terminava com 1 estrela.
- Bruto = pontos da categoria × multiplicador + 50 × multiplicador por batida de hold mantida [APK].
- Cada nota de fase acertada soma um bônus de **1,2% da pontuação máxima** [V: +1.195 / 100.000].
- Exibido = bruto ÷ bruto da partida perfeita × máximo da dificuldade. Partida perfeita = máximo exato.
- Máximo exibido: **Normal 50.000 · Difícil 75.000 · Extremo 100.000** (proporção 1 : 1,5 : 2 [APK], escala dos vídeos [V]).

## Graus [D]

Iguais nas três dificuldades (frações da pontuação máxima exibida):

| Grau | Fração | Na prática |
|---|---|---|
| ★1 | concluir | |
| ★2 | 40% | |
| ★3 | 60% | todas as notas com ÓTIMO; **concluir sem nenhum erro garante ★3** |
| ★4 | 80% | todas com PERFEITO |
| ★5 | 93% | quase tudo PERFEITO+ |
| Selo Ouro | 97% | |
| Selo Platina | 98% | |
| Selo Diamante | 99% | |

## Progressão [D]

- Músicas liberadas por estrelas totais (Maré Alta 3★, Brasa 8★). Difícil exige 3★ no Normal; Extremo, 3★ no Difícil.
- XP por partida concluída: (25 + 45 × precisão) × fator da dificuldade (1 / 1,4 / 1,9) + 40 por estrela nova
  + 30 na primeira vez. Nível n → n+1 custa 120 + 80 × (n − 1) XP.
- 11 conquistas (`src/data/progression.ts`). Tentativas abandonadas entram no histórico, sem recorde.

## Pausa e ciclo de vida

- Pausa: o áudio para e o tempo musical congela; holds em andamento ficam suspensos.
- Retomada: contagem 3-2-1 e depois 0,45 s para recolocar o dedo num hold suspenso.
- Pausa automática ao trocar de app, bloquear a tela ou a janela perder o foco.
- Sair no meio pede confirmação e registra a tentativa como abandonada.
- Um erro encerra a partida (ERROU), como no original [V]; fora do tutorial dá para continuar uma vez, 3 s antes do
  erro, com contagem 3-2-1. O fogo que sobrou esfria aos poucos e volta com a sequência.

## Sons [D]

Todos sintetizados na hora (`src/game/audio/sfx.ts`), sem arquivo de som e sem copiar o original; os papéis seguem
o que medimos no fim das partidas de referência (`reference-analysis/efeitos-sonoros.md`):

| Momento | Som |
|---|---|
| contagem 3-2-1 | tique e "vai" |
| troca de fase | acorde curto |
| ×2 / ×3 / ×4 / ×5 | "plim" claro: três sinos agudos subindo (acorde maior, registro alto) + sopro de ar, mais agudo a cada nível |
| barra cheia (tela pegando fogo) | estrondo grave + chama + estalos |
| MÚSICA COMPLETA | sopro subindo que abre num acorde maior brilhante |
| resultado: contagem dos pontos | tique curto, cada vez mais agudo |
| resultado: cada estrela que acende | sino de vidro, uma nota acima a cada estrela |
| resultado: medalha ou recorde | dois toques subindo e um deslize descendo com voz grave por baixo |
| troca de tela | sopro de ar subindo (voltar: mais grave) |
| erro | baque curto |

Os efeitos de partida usam o volume de "efeitos"; os de menu e resultado, o de "interface".
