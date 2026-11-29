# Especificação de gameplay do Pulso

Valores **efetivamente usados no código** (`src/game/engine/rules.ts`). Origem de cada um:
**[APK]** configuração do app de referência, **[V]** medido nos vídeos, **[D]** decisão do Pulso.

## Campo

- 3 pistas em perspectiva; a câmera tem razão distância/janela de 3,4 [V].
- Velocidade relativa ao BPM: a pista mostra N batidas [APK: padrão 2,0].
  Normal 2,8 · Difícil 2,4 · Extremo 2,0 batidas visíveis [D], limitadas a 1,2–1,6 s · 1,0–1,35 s · 0,85–1,1 s
  (música lenta não deixa as teclas preguiçosas). O jogador ajusta de 0,7× a 1,6× (só visual).
- **A cada fase as teclas aceleram** e nunca voltam: ×1,00 → ×1,09 → ×1,18 → ×1,27 → ×1,32, com troca suave de
  0,6 s na nota de fase [V: medido em 6 partidas, `reference-analysis/video-analysis-4.md`]. O desenho usa a posição
  acumulada, então nenhuma tecla pula; o julgamento é por tempo e não muda (`src/game/engine/scroll.ts`).
- Zona de acerto em 71,7% da altura; texto de julgamento em 31% [V].

## Tipos de nota

| Tipo | Gesto | Unidades de pontuação |
|---|---|---|
| Toque | tocar | 1 |
| Swipe (8 direções) | deslizar na direção (60° de tolerância nas retas, 45° nas diagonais [APK]) | 1 |
| Hold | segurar do início ao fim | 2 (cabeça + fim) + batidas intermediárias |
| Hold curvo | segurar **arrastando junto com o caminho** (tolerância de 0,6 pista; ficar fora do caminho além da folga = ERROU) [D] | idem |
| Hold com swipe final | segurar e deslizar no fim | idem; **só segurar e soltar sem deslizar = ERROU** [D] |
| Nota de fase | tocar; avança a fase (INTRO → FASE 2 → 3 → 4 → FINAL → MÚSICA COMPLETA) [V] | 1 + bônus |

Qual nota um toque acerta [D, a partir de `SingleTouchCouldClaimAdjacentInteraction` do APK]:
1. a nota da pista do dedo vem primeiro; a da pista vizinha só quando a pista do dedo não tem nota agora, com tempo
   justo (dentro do PERFEITO) e a até 1 pista do dedo (1,5 quando a parceira de uma tecla dupla na pista do dedo
   acabou de ser tocada pelo outro polegar). Assim um toque solto não "rouba" a tecla do outro dedo;
2. na mesma pista vale a nota mais cedo; só passa para a seguinte se a mais cedo já estiver fora do ÓTIMO;
3. toque sem nota por perto só acende a pista: **não é erro** (polegar encostando sem querer não encerra a partida).

Arrastar exige o gesto de verdade [D]: o dedo precisa andar pelo menos max(26 px, 26% da largura da pista) em até
0,26 s; ao soltar, o deslize final precisa de 85% dessa distância em menos de 0,2 s. Tremida do dedo, polegar
rolando devagar ou toque comum não contam como arrasto.

Arrastar: direção errada só é erro quando o dedo encostou na própria nota de arrastar (ou começou na pista dela sem
ter tocado outra nota). Arrasto que sobra de outro gesto (polegar rolando ao soltar, fim de nota longa, o outro
dedo) nunca erra: acerta na direção certa ou é ignorado. Cada dedo é independente: tocar, segurar e arrastar ao
mesmo tempo com dedos diferentes funciona, com qualquer número de dedos na tela.

Transições com o mesmo dedo, sem levantar [D]:
- **barra → barra**: terminou uma barra e o dedo continua na tela: a barra seguinte na mesma pista começa sozinha
  quando chega (até 0,8 s depois); deslizar o dedo para a pista de uma barra que está chegando também vale;
- **barra → arrastar**: perto do fim da barra (último quarto ou 0,3 s), deslizar para uma tecla de arrastar que chega
  agora termina a barra ali e acerta o arrasto;
- **deslizar por cima de uma tecla**: um dedo encostado que entra numa pista acerta a barra que chega (janela do
  ÓTIMO) ou a tecla que está exatamente no instante (janela do PERFEITO). Dedo parado não toca nada sozinho.

Começo da partida: **os dois polegares**, um em cada bloco das pontas, ao mesmo tempo [V]. Um dedo só não começa
(a tela pede "AGORA O POLEGAR DIREITO/ESQUERDO"); mouse e teclado começam com um toque, para testes no computador.

Entrada no celular: eventos de toque nativos (TouchEvent) assim que o aparelho os mostra; sem pinça, rolagem ou
cancelamento de um dedo porque outro encostou. Dedo encostado durante a pausa, a contagem 3-2-1 ou depois do erro
entra na partida no instante em que ela volta (a barra segurada durante a contagem continua).

## Julgamento

Janelas = fração da área-alvo, convertida em ms pelo BPM [APK], com limites [D]:

| Categoria | Fração (toque) | Fração (swipe) | Limites toque (ms) | Pontos brutos [APK] |
|---|---|---|---|---|
| PERFEITO+ | 0,2 | 0,6 | 32–60 | 250 |
| PERFEITO | 0,3 | 1,0 | 50–90 | 215 [D] |
| ÓTIMO | 1,0 | 1,6 | 110–250 | 160 [D] |
| BOM | 1,45 | 2,0 | 150–320 | 90 [D] |
| ERROU | nota passou sem ação, swipe na direção errada (dedo na nota), cabeça do hold perdida | | | 0 |

Área-alvo = 0,21 × janela visível [V]. Exemplo: 125 BPM no Extremo → PERFEITO+ ±40 ms, PERFEITO ±60 ms,
ÓTIMO ±202 ms. As janelas não mudam com a velocidade escolhida pelo jogador.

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
| ×2 / ×3 / ×4 / ×5 | faíscas agudas no instante do acerto + sopro de ar descendo (sem nota definida, não briga com o tom da música), mais agudo a cada nível |
| barra cheia (tela pegando fogo) | estrondo grave + chama + estalos |
| MÚSICA COMPLETA | sopro subindo que abre num acorde maior brilhante |
| resultado: contagem dos pontos | tique curto, cada vez mais agudo |
| resultado: cada estrela que acende | sino de vidro, uma nota acima a cada estrela |
| resultado: medalha ou recorde | dois toques subindo e um deslize descendo com voz grave por baixo |
| troca de tela | sopro de ar subindo (voltar: mais grave) |
| erro | baque curto |

Os efeitos de partida usam o volume de "efeitos"; os de menu e resultado, o de "interface".
