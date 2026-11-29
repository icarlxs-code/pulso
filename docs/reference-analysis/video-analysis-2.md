# Segunda leva de vídeos (29/11/2026)

Sete vídeos enviados pelo usuário (gravações de tela e filmagens com as mãos). Analisados quadro a quadro
(folhas de contato) e com medição de sincronia: o instante em que cada pista acende (acerto) foi detectado
pelo brilho da faixa logo abaixo da zona de acerto e comparado com os ataques do áudio do próprio vídeo,
separados em graves (<150 Hz), médios (150–2000 Hz) e agudos (>2 kHz). Script: fora do repositório
(scratchpad); método descrito aqui para repetir.

| Vídeo | Conteúdo |
|---|---|
| f49b2f48 (158 s) | Partida completa, tema azul (Rush E, Extremo), até ×5, tela "Song Complete" com capa e 4★ |
| a3276885 (15 s) | Filmagem das mãos, tema rosa, trecho muito denso ("the hardest level") |
| 11770486 (9 s) | Filmagem das mãos, tema azul, swipes duplos (←←, ↓↓, →→) |
| 528ffea7 (202 s) | Loja: pacote de músicas com capas (fora do escopo do Pulso, sem compras) |
| 360e8386 (140 s) | Seleção da música (disco com a capa, "JUGAR"), "toca as teclas para começar", partida completa tema verde (Feel Good Inc.), resultado com contagem de PERFEITO+/PERFEITO/erros |
| 39b812c8 (10 s) | Filmagem das mãos, tema verde, notas longas e swipes duplos |
| d0be8890 (107 s) | Menu com disco da capa e setas ◀ ▶, tela de carregamento com dica, duas partidas: tema branco/vermelho e tema rosa |

## Dois polegares (o mais importante)

Observado nas filmagens com as mãos e medido nas gravações:

| Medida | f49b2f48 | 360e8386 | d0be8890 |
|---|---|---|---|
| Notas ao mesmo tempo, 3 | 0 | 0 | 0 |
| Pares simultâneos | 23 | 24 | 2 |
| Menor intervalo entre notas (p2) | 67 ms | 100 ms | 100 ms |
| Menor intervalo na mesma pista (p2) | 167 ms | 198 ms | 187 ms |
| Notas por segundo | 2,7 | 2,8 | 3,3 |

- Polegar esquerdo cobre a pista esquerda e o centro; direito, a direita e o centro.
- Swipes duplos existem e são sempre um por polegar, na mesma direção.
- Enquanto um polegar segura uma nota longa, as outras notas vêm do outro lado.

**Problema encontrado no Pulso**: com esse modelo, os charts publicados tinham notas impossíveis com
dois polegares: Extremo 7 a 102 por música (Maré Alta: 102 de 390), Difícil 1 a 4. Correção:
`src/game/engine/thumbs.ts` (`planThumbs` atribui um polegar a cada nota; `thumbRepair` remove o que não
cabe, sem nunca remover notas de fase). O gerador usa isso em toda música enviada; os charts publicados
foram corrigidos e subiram para a versão 1.1.0. Teste: `tests/unit/session.test.ts` (dois polegares)
exige zero notas impossíveis em todos os charts.

Regras usadas: mesmo polegar ≥ 160 ms entre ações (200 ms depois de swipe, 140 ms depois de soltar
nota longa); nota longa curva não pode cruzar o lado do outro polegar.

## Sincronia com a música

Fração dos acertos a menos de 20 ms de um ataque do áudio, e a mesma conta com os acertos deslocados
137 ms (o que daria o acaso):

| Vídeo | Graves | acaso | Médios (voz, caixa) | acaso | Agudos | acaso |
|---|---|---|---|---|---|---|
| f49b2f48 (piano) | 0,53 | 0,58 | 0,20 | 0,31 | 0,15 | 0,20 |
| 360e8386 (Feel Good Inc.) | **0,74** | 0,50 | **0,35** | 0,15 | 0,25 | 0,17 |
| d0be8890 | 0,68 | 0,61 | 0,40 | 0,39 | 0,25 | 0,30 |

- Só a "Feel Good Inc." mostra alinhamento claramente acima do acaso: as notas seguem graves (bumbo e
  baixo) e médios (voz e caixa). Mediana do desvio contra os graves: −0,4 ms.
- Nos outros dois a medida não se separa do acaso (áudio do TikTok comprimido, ataques densos demais
  no grave). Limite honesto: não dá para tirar mais do que isso desses arquivos.
- Aplicado no Pulso: o gerador prioriza bumbo e caixa (e voz/instrumento sustentado vira nota longa);
  chimbal e prato só entram no Normal e Difícil quando a música tem pouca bateria.

## Interface

- **Cada música tem o próprio tema de cor**: azul, verde, rosa, branco com vermelho, sempre tirado da capa
  (aplicado no Pulso: o cenário segue a cor dominante da capa).
- **Seleção**: disco grande com a capa girando, setas ◀ ▶ para trocar de música, estrelas e recorde,
  botão "Jogar" (aplicado: tela da música nas cores do álbum, com setas).
- **Antes de tocar**: "toque as teclas para começar" com as duas teclas laterais acesas (já existia).
- **Placar**: disco no topo com fase, pontos e multiplicador; anel do multiplicador muda de cor
  (amarelo ×3, roxo ×4); nos marcos o disco ganha um halo branco grande.
- **Avisos**: "RACHA DE 50" (sequência) abaixo do julgamento.
- **Acerto**: a tecla vira um bloco branco na zona de acerto e a pista abaixo acende em verde.
- **Fim**: tela com a capa, estrelas, pontuação e contagem de PERFEITO+ / PERFEITO / erros.
- **Carregamento**: logo e uma dica ("Você sabia que…").
