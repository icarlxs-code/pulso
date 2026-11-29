# Vídeos de referência: teclas medidas pela imagem e comparadas com o som (29/11/2026)

Pedido: entender como as teclas da referência seguem a música, analisando **imagem e som juntos**, e fazer o
Pulso seguir o mesmo padrão. Scripts: `tools/reference-video/` (método repetível).

## Vídeos usados

| Id | Arquivo | Conteúdo |
|---|---|---|
| A | f6af33f3 (131 s, 30 fps) | Du Hast, Extremo, partida completa (fases em 10,0 / 25,5 / 42,9 / 71,9 / 118,6 s) |
| B | 4360df72 (86 s, 60 fps) | tema roxo, até a fase 3 |
| C | b60e5ec5 (77 s, 60 fps) | tema laranja, até a fase 4 |
| D | df387aeb (158 s, 30 fps) | Rush E (piano), partida completa |
| E | 8d1d2a27 (140 s, 30 fps) | Feel Good Inc., partida completa |
| F | 47237ba1 (107 s, 30 fps) | duas partidas (tema branco/vermelho e rosa) |

Os vídeos filmados com as mãos (b4c1c7e8, ff8eaded, f0ae238a) e o da loja (9e2170c5) não servem para medir teclas
(câmera em movimento, sem partida).

## Método

1. **Teclas pela imagem, não pelo toque.** Em cada quadro, o perfil de brilho de cada pista; a borda de baixo de cada
   bloco escuro é seguida quadro a quadro (a barra luminosa no meio do bloco é descartada). O instante em que a tecla
   cruza duas alturas fixas da pista dá a velocidade dela; a chegada na zona de acerto é extrapolada e calibrada pelos
   clarões de acerto (dispersão de 12 a 22 ms, que é o erro humano dentro do PERFEITO+). Assim mede-se o instante que
   o jogo **quer**, não o instante em que o jogador tocou.
2. **Som do próprio vídeo.** Ataques por faixa (graves, médios, agudos) e a análise completa do Pulso (batidas,
   grade, tipo de cada som) sobre o mesmo áudio.
3. **Juntos.** O atraso fixo entre imagem e som da gravação é encontrado pelo melhor alinhamento (A, B, D: 48 a 78 ms,
   igual aos ~80 ms de `video-analysis-3.md`); depois, cada tecla é comparada com o ataque mais próximo.

## Resultados

### As teclas caem nos ataques do som

| Vídeo | Teclas | Teclas com ataque a ≤ 30 ms | Erro mediano | Acaso (±25 ms, todas as faixas) |
|---|---|---|---|---|
| A | 630 | 73% | 9,6 ms | 10% |
| B | 550 | 59% | 6,3 ms | 17% |
| C | 638 | 63% | 7,4 ms | 12% |
| D | 891 | 58% | 3,7 ms | 27% |
| E | 503 | 49% | −1,3 ms | 17% |
| F | 382 | 60% | −1,2 ms | 19% |

O resto das teclas cai em sons que a detecção não separou (áudio do TikTok comprimido, mistura densa).

### Na grade da música

| Vídeo | Batida | Colcheia | Semicolcheia | Tercina | Fora da grade |
|---|---|---|---|---|---|
| A | 32% | 35% | 10% | 0% | 23% |
| B | 36% | 20% | 41% | 2% | 1% |
| C | 33% | 21% | 38% | 2% | 7% |
| D | 26% | 23% | 31% | 9% | 11% |
| E | 27% | 27% | 12% | 14% | 20% |
| F | 28% | 25% | 18% | 18% | 11% |

Por acaso a batida teria 13–16% e "fora da grade" 19–35%: as teclas ficam na batida duas vezes mais do que o acaso.

### Seguem a linha principal da música

O tipo de som sob as teclas acompanha o que manda na música: bumbo/caixa em Du Hast; melodia em C (56% contra 42% dos
sons) e no piano de Rush E (72% contra 65%); caixa e melodia em B. Chimbal não é preferido.

### Velocidade sobe a cada fase (nunca desce)

Tempo que a tecla leva entre as duas alturas medidas (ms), por trecho:

| Vídeo | Introdução | Fase 2 | Fase 3 | Fase 4 | Final |
|---|---|---|---|---|---|
| A | 284 | 261 | 244 | 227 | 227 |
| E | 307 | 280 | 251 | 223 | 212 |
| B | 256 | 256 | 227 | | |
| C | 256 | 256 | 227 | | |

Fator de velocidade: A ×1,09 / ×1,16 / ×1,25; E ×1,10 / ×1,22 / ×1,38 / ×1,45. A troca acontece na nota de fase.

### Quantidade

Extremo: 4 a 9 teclas por segundo (A: 5,5/s; E: 3,9/s; C: 8,8/s). Acompanha a energia da música (em A cai para
2,4/s no trecho calmo da fase 2 e sobe para 6,8/s no final). Teclas juntas (duas ao mesmo tempo): 5% a 23%.
Mesma pista: intervalo mínimo típico de 90 a 190 ms.

## Aplicado no Pulso

- **Gerador novo** (`src/analysis/generate.ts`, versão 3.0.0): cada tecla no instante de um ataque real; só nas
  subdivisões da grade permitidas em cada fase; prioridade para batida, bumbo/caixa e melodia; quantidade por compasso
  = densidade da fase × energia do trecho; mais teclas a cada fase (Extremo de 3,6 a 6,0/s, Difícil 1,9 a 3,1/s, Normal
  1,0 a 1,7/s antes do limite de dois polegares); pistas seguindo a altura do som; nada sorteado.
- **Velocidade por fase** (`src/game/engine/scroll.ts`): ×1,00 / 1,09 / 1,18 / 1,27 / 1,32.
- **Músicas já enviadas** são refeitas na primeira vez que forem abertas (o áudio já está decodificado para a
  partida); o resultado fica salvo no aparelho e vai para a nuvem.

### Conferência: o gerador contra a referência

O Pulso gerou os charts a partir do **áudio dos próprios vídeos**, e cada tecla gerada foi comparada com as teclas da
referência (≤ 40 ms). Acaso = mesmo teste com deslocamentos aleatórios.

| Vídeo | Gerador antigo (Extremo) | Gerador novo (Extremo) | Acaso | Referência coberta (novo) |
|---|---|---|---|---|
| A | 83%, 3,1 teclas/s | 80%, 3,9 teclas/s | 26% | 70% |
| B | 80% | 80% | 46% | 47% |
| C | 77% | 82% | 55% | 51% |
| D | 93% | 91% | 48% | 65% |
| E | 47% | 51% | 25% | 53% |
| F | 60% | 60% | 24% | 55% |

Oito em cada dez teclas do Pulso caem onde a referência também põe uma tecla. O gerador novo põe mais teclas
(cobre mais da referência) sem perder precisão.

## Limites honestos

- O tipo de som é estimado por faixa de frequência; não separa voz de guitarra pelo nome.
- E e F têm atraso entre imagem e som diferente dos outros (gravação); o alinhamento deles é menos confiável.
- Notas longas e de arrastar são contadas como teclas (a borda do bloco é a mesma); o tipo de cada uma não foi medido.

## Sétimo vídeo: a voz conduz (29/11/2026, noite)

Partida enviada pelo usuário (792f8d4a, 45 s, 60 fps; música com voz e guitarra). 68 teclas medidas pela imagem;
velocidade de novo em degraus por fase (524 → 459 → 393 ms entre as duas alturas).

- 43% das teclas caem sobre uma sílaba da voz separada (acaso: 21%); bateria 46% (20%), baixo 38% (15%).
- No trecho cantado as teclas seguem **as sílabas**, muitas fora da batida (13,1 / 13,3 / 13,9 / 14,1 / 15,0 /
  19,8 / 20,0 s), e o Pulso punha teclas na bateria, em cima da batida (16,9 / 18,1 / 18,6 / 19,4 s).
- As teclas do canto caem **na colcheia mais próxima** da sílaba (30,98 / 31,48 / 32,97 / 33,47 / 34,97 /
  35,45 batidas): a voz é cantada livre, o chart é quantizado.

Aplicado (motor de faixas 1.1.0): sílabas da voz entram mesmo sem ataque forte na mistura; no compasso em que
a voz canta, as sílabas conduzem (podem cair fora da batida da fase); cada sílaba vai para a colcheia mais
próxima (até 70 ms) ou semicolcheia (até 40 ms). Efeito medido: nesta música, cobertura do Difícil 30% → 43% e
do Extremo 44% → 62%; Feel Good Inc. Difícil precisão 48% → 54% e cobertura 39% → 48%; as músicas sem voz
ficaram iguais.
