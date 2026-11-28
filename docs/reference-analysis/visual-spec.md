# Especificação visual medida

Todas as medidas são da tela de referência 576×1280 (retrato, proporção 9:20). No jogo elas viram
**proporções** da área útil, para funcionar em qualquer tamanho.

## 1. Perspectiva da pista (medida, não estimada)

Rastreamento da borda inferior de uma nota na pista central (`video_01 -- 05.267–05.867`, 30 fps):

| t até o acerto (s) | y da borda inferior (px) |
|---|---|
| 0,57 | 576 |
| 0,47 | 644 |
| 0,37 | 716 |
| 0,27 | 791 |
| 0,17 | 857 |
| 0,07 | 956 |
| 0,00 | 1016 |

Esses pontos se encaixam com erro de ±3 px numa **projeção de perspectiva de plano**:

```
y(Δ) = A + B / (C + Δ)      A = −2126 px, B = 10996 px·s, C = 3,50 s
```

onde Δ é o tempo que falta para o acerto. Consequências:

- A câmera está "longe": o horizonte fica muito acima da tela (y = −2126). A perspectiva é suave.
- A nota fica visível por **≈ 1,03 s** antes do acerto (topo da pista em y ≈ 300) no Extreme dessa música.
- Largura da pista no topo ÷ largura na zona de acerto = C/(C+1,03) ≈ 0,77 (medido: 400/508 = 0,79). ✔
- Altura aparente de uma nota cai com 1/z² (achatamento): 196 px na zona, ~155 px a meio caminho. ✔
- Velocidade aparente: ~700 px/s no meio, ~950 px/s perto da zona (aceleração por perspectiva).

**Decisão [D]**: o renderizador usa exatamente esse modelo (câmera pinhole sobre um plano), com a razão
distância/janela ≈ 3,4 e o tempo de janela configurável por dificuldade e pela opção de velocidade.

## 2. Geometria do campo (frações da largura W e da altura H)

| Elemento | Medida em px | Proporção |
|---|---|---|
| Centro do placar | (288, 150) | x = 0,5 W; y = 0,117 H |
| Raio externo do placar | 152 | 0,264 W |
| Raio do disco interno | 135 | 0,234 W |
| Espessura do aro | ~15 | 0,026 W |
| Arco do multiplicador | raio ~120, espessura ~8, de 163° a 17° passando por baixo | 146° de varredura |
| Botão pausa | centro (540, 75), raio 22 | — |
| Visualizador | y = 147, de x 0–130 e 445–576 | — |
| Texto de julgamento | centro y ≈ 395–412 | y ≈ 0,31 H |
| Topo da pista (fim visível) | y ≈ 300, largura ≈ 400 | y ≈ 0,234 H |
| Centro da zona de acerto | y ≈ 918 | y ≈ 0,717 H |
| Zona de acerto | y 825–1020, x 40–548 | altura ≈ altura de uma nota |
| Largura da pista na zona | 508 (3 × 169) | 0,88 W |
| Nota na zona | ~150 × 196 | largura ≈ 0,88 da faixa; altura ≈ 1,3 × largura |
| Raio dos cantos da nota | ~12 | 8% da largura da nota |
| Barra luminosa da nota | ~55% da largura, ~6 px | — |
| Espessura 3D da nota (face frontal) | ~12 px na zona | — |

## 3. Paleta medida

| Elemento | video_01 (cinza/verde) | video_02 (roxo) | video_03 (laranja) |
|---|---|---|---|
| Fundo apagado (início) | `#7f8991` | `#0f121e` | `#1d212d` |
| Fundo aceso (≥ ×4) | `#7f8991` | `#351b51` | `#ff8c40` |
| Superfície da faixa (centro / lateral) | `#dfe3e7` / `#c8d0d7` | lilás claro | lilás claro |
| Zona de acerto clara / escura | `#dbd9ec` / `#24323c` | `#d97aea` (magenta translúcido, contorno dourado) | laranja translúcido |
| Cor do acerto (pista acesa) | `#32c672` verde | `#b544cc`–`#fd26ea` magenta | `#fd26ea` magenta |
| Disco do placar | `#0c0f16` | escuro `#14151a` / claro `#c9d1da` | claro `#c9d0da` → escuro |
| Aro do placar | `#627580` | dourado `#d5ab66` | laranja |
| Barra da nota | branca | magenta | laranja com faíscas |

Cores do arco por multiplicador (video_01): ×1 branco, ×2 verde, ×3 amarelo `#deb320`, ×4 e ×5 roxo `#a010e1`.

## 4. Tipografia observada

- Números e rótulos: sans-serif geométrica **fina** (peso leve), cantos arredondados, números proporcionais com
  ponto como separador de milhar ("47.084").
- Títulos de tela: caixa alta com espaçamento de letras muito largo ("C O L L E C T I O N").
- Julgamento: no video_01 fino e grande; nos vídeos 02/03 **negrito** e colorido, com "+" sobrescrito.
- Botões: pílulas com texto em caixa alta, peso médio.

**Decisão [D]**: fonte própria livre (Outfit, licença OFL) em pesos 300/500/700/800, números tabulares no placar
para não "tremer" durante a contagem.

## 5. Movimento e brilho

- Brilho "bloom" moderado: barras das notas, linha de clarão, halo do placar. Nada borrado em excesso.
- Partículas pequenas (faíscas, poeira) nas notas de seções intensas (`video_02/03`).
- O tema muda **por música**: cor de fundo, cor das barras, cor de acerto, cor do aro.

## 6. Diferenças intencionais no novo jogo [D]

| Original | Pulso |
|---|---|
| Nome, logotipo "B", medalhas com o logotipo | Marca própria "Pulso", ícone próprio (onda de pulso em círculo) |
| Textos em inglês | Português do Brasil: PERFEITO+, PERFEITO, ÓTIMO, ERROU, FASE 2, FASE FINAL, MÚSICA COMPLETA |
| Músicas licenciadas comerciais | Faixas originais compostas e renderizadas pelo próprio projeto (licença própria) |
| Capas de álbuns reais | Capas geradas por código |
| Nota de fase com logotipo | Nota de fase com estrela própria |
| Medalhas PLATINUM etc. | Selos próprios definidos em `docs/gameplay-spec.md` |
