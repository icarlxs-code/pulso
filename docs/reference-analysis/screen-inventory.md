# Inventário de telas

Para cada tela: elementos, estados e evidência. **Controle** = elemento clicável; **decorativo** = não interativo.
Nomes entre aspas são os textos originais em inglês, transcritos como aparecem.

## 1. Pré-partida ("Tap to start") [C]

Evidência: `video_02 -- 00:00.000`, `video_03 -- 00:00.500`.

| Elemento | Tipo | Observação |
|---|---|---|
| Botão voltar (círculo com ◄, canto superior esquerdo) | Controle | Contorno branco, ~76 px de diâmetro em 576 px de largura |
| Título "FRIENDS SCORE" | Decorativo | Duas linhas, caixa alta, espaçamento de letras muito largo; brilho laranja atrás |
| Linhas do ranking de amigos | Decorativo [I] | Posição, banner com foto, avatar com nível (25, 12), nome, pontuação à direita; linha do jogador em azul-petróleo |
| Pista apagada | Decorativo | Três pistas cinza-escuras, sem cor do tema |
| Duas primeiras notas sobre a zona de acerto | Controle | Pistas esquerda e direita; tocar nelas inicia a música |
| Ícones de polegar | Decorativo | Indicam usar os dois polegares (`video_03`) |
| "TAP TO START" + "Use Both Thumbs" | Decorativo | Texto fino, espaçado, no rodapé |

Estado seguinte: a música começa; o placar mostra INTRO / 0 / ×1 (`video_02 -- 00:01`).

## 2. Gameplay [C]

Evidência principal: `video_01` inteiro, `video_02 -- 00:01–01:25`, `video_03 -- 00:02–01:16`, imagens 1, 2 e 10.

Leiaute em retrato (frações da tela 576×1280):

| Elemento | Posição | Tipo |
|---|---|---|
| Placar circular | Centro x, centro y ≈ 11,7% da altura, raio ≈ 26% da largura | Decorativo |
| Rótulo da fase ("INTRO", "STAGE 2…4", "FINAL STAGE", "SONG COMPLETE") | Dentro do placar, topo | Decorativo |
| Pontuação | Centro do placar, números finos com separador de milhar por ponto | Decorativo |
| Multiplicador "×1…×5" | Abaixo da pontuação, colorido | Decorativo |
| Arco de progresso | Metade inferior do placar (~146°), cor do multiplicador | Decorativo |
| Visualizador de áudio | Linhas horizontais dos dois lados do placar, na altura do centro | Decorativo |
| Botão pausa (círculo "II") | Canto superior direito, ~44 px | **Controle** |
| Texto de julgamento ("PERFECT+", "PERFECT") | y ≈ 31%, centralizado, com traços laterais e clarão horizontal | Decorativo |
| Texto de sequência ("10 STREAK" etc.) | Logo abaixo do julgamento | Decorativo |
| Pista: 3 faixas em perspectiva | Do topo (y ≈ 23%) até abaixo da borda inferior | Área de toque |
| Zona de acerto (faixa horizontal translúcida "— PERFECT —") | Centro y ≈ 72% | Área de toque |
| Trilhos laterais com tracinhos (equalizador) | Bordas externas da pista | Decorativo |
| Notas | Ver `visual-spec.md` | Alvos de toque |

Estados visuais observados:

- Disco do placar claro no começo e escuro a partir de ×4 (`video_02 -- 00:15`, `video_03 -- 00:15`). No `video_01` é sempre escuro. [C, diverge entre vídeos]
- Fundo apagado no começo e aceso na cor do tema a partir de ×4 (`video_02/03 -- 00:15`). [C]
- Zona de acerto clara → escura em `video_01 -- 00:18` (×4). [C]
- Erro e "miss": **nenhum aparece**. Só a imagem 1 mostra ×1 no FINAL STAGE (indício de quebra de sequência). [?]
- Menu de pausa: **não aparece**. [?]

## 3. Transição "Song Complete" [C]

Evidência: `video_01 -- 01:58.600–02:00.200`.

1. A última nota especial é acertada; o placar troca o rótulo para "SONG COMPLETE" e soma um bônus (+1.163).
2. Onda circular na zona de acerto; faixa "SONG COMPLETE" sobe pela pista com uma esfera escura (capa).
3. A pista se dissolve; o fundo vira azul-petróleo escuro com círculos concêntricos (sulcos de disco).
4. A capa circular fica no centro com a faixa "SONG COMPLETE"; o texto vira "— SONG COMPLETE —" abaixo da capa.

## 4. Resultado [C]

Evidência: `video_01 -- 02:00–02:06` e imagem 10.

| Elemento | Observação |
|---|---|
| Título da música | Caixa alta, fino, espaçado ("DU HAST") |
| Artista | Negrito menor ("Rammstein") |
| Etiqueta de dificuldade | Pílula vermelha com ícone de chama: "EXTREME" |
| Capa circular | Raio ≈ 20% da largura; anel branco de progresso em volta com marcador do próximo limite ("99.000") |
| Contador sob a capa | Pílula com ícone e número (9) [?] significado não comprovado |
| Etiqueta "BEST 95.022" | Ao lado da capa durante a contagem; some quando superada |
| 5 estrelas douradas | Acendem durante a contagem |
| Pílula da pontuação | Contagem 9.148 → 98.217 em ~1,6 s com desaceleração; medalha à esquerda; selo "NEW BEST" |
| Faixa da medalha | "PLATINUM" em roxo sob a pontuação |
| Estatísticas | Faixa escura: 566 PERFECT+, 55 PERFECT, 0 GREAT |
| Recompensa | Ícone de caixa + "NO MORE SPACE" |
| Botões | "CONTINUE" (pílula branca). Imagem 10 também mostra **RETRY** (contorno) + **CONTINUE** |

## 5. Telas vistas só em imagens estáticas (comportamento não observado)

| Tela | Imagem | Elementos |
|---|---|---|
| Início "TOUCH YOUR MUSIC" | 8 | Barra do jogador (banner, nível, moeda 138), moedas 391 / 1152, menu ☰, botão central circular com logotipo, "CLAIM" com selo 2, "MY SONG COLLECTION", ícone de caixa, rodapé com marcas parceiras |
| Coleção | 5, 6, 7 | "COLLECTION", ordenar (▲▼), "Filter", contagem "8 SONGS"/"115 SONGS", medalhas por tipo, total de estrelas, lista com capa, título, artista, 5 estrelas, medalha; rodapé CLOSE / BOXES / WISHLIST 6/6 |
| Caixas | 5 | "BOXES", 6 caixas por gênero (Latest Hits, Electronic, Rock, Alternative, Hip Hop, Classic Pop) com barra de progresso e "i"; rodapé CLOSE / SONGS |
| Lista de desejos | 6 | "WISHLIST", caixa rara que garante uma música curtida, 6/6, grade de capas com coração, "Add Song" vazio |
| Perfil | 9 | Abas Stats / Journey / Banners / Emotes, tag do jogador, medalhas de todos os tempos, total de músicas, estrelas, melhor pontuação, "TOP 2%", médias Normal / Hard / Extreme, músicas curtidas recentes, CLOSE |
| Ranking | 9 | Abas país / amigos, posição, banner, nível, nome, pontuação total, medalhas; linha do jogador fixa no rodapé |
| Barra inferior | 9 | 5 ícones (músicas, ranking, jogar, eventos/ingressos, amigos), selo vermelho, etiqueta "DAILY" |
| Provocação ("Send a brag") | 7 | Grade de emotes, mensagem, SEND |
| Jornada de ranks | 7 | Trilha vertical de ranks com limites de estrelas (★200), "RANK 6 new songs available" |
| Moedas e medalhas 3D | 6 | Medalhas prata/roxa/dourada, estrela, gema, moeda com logotipo |

Essas telas confirmam a **existência** das áreas (coleção, caixas, perfil, ranking, social, jornada), mas não
o comportamento, as transições nem as regras. Tudo que for construído a partir delas é **[D]**.
