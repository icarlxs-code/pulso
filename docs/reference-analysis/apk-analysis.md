# Análise estática do APK de referência

Arquivo enviado pelo usuário em 28/11/2026:
`com.spaceapegames.beatstar_36.1.4.9545-…_apkmirror.com (2).apkm` (169 MB, publicado em 22/07/2025).

## Limites desta análise

- **Somente estática**: o app não foi instalado nem executado. Os arquivos foram abertos numa pasta temporária
  isolada da sessão, fora do repositório.
- **Nada do app entra no Pulso**: nenhum código, imagem, som, fonte, texto ou chart foi copiado. O objetivo foi
  entender **regras e parâmetros de jogo** (mecânicas não são ativos protegidos), como pede o PROMPT MESTRE.
- O que vem desta análise está marcado **[APK]**. Valores do APK são de 2025 e podem diferir dos vídeos (mais
  antigos). Nesse caso a divergência fica registrada.

## Estrutura do pacote

| Item | Achado |
|---|---|
| Motor | Unity 2022.3.50f1 com IL2CPP (`libil2cpp.so`, `global-metadata.dat` v31) |
| Áudio | Wwise (`libAkSoundEngine.so`); bancos de som em `persistent` (48 MB) |
| Toque | Plugin de toque nativo de baixa latência (`libnativetouche7.so`, classes `InputControllerImplementation_NativeTouch`, `ConvertAndroidTimeToGameTime`) |
| Configuração embutida | TextAssets em protobuf: `GameConfig` (395 KB), `SongConfig` (845 KB), `AudioConfig`, `ScalingConfig`… |
| Charts (beatmaps) | **Não estão no APK**: `BeatmapsConfig` vazio; eram baixados do servidor (hoje desligado) |
| Backend | Firebase (Firestore, Analytics, Messaging) + servidor próprio ("Flamingo") |

## Tipos de interação [APK]

`GameInteractionType`: **Tap, Hold, Flick, HoldFlick, SwitchHold, SwitchHoldFlick**.
`FlickDirection`: Up, Down, Left, Right, LeftUp, RightUp, RightDown, LeftDown (8 direções).
Confirma o que foi medido nos vídeos (hold que muda de pista = SwitchHold; hold com seta final = HoldFlick).

## Julgamento [APK]

Categorias internas `APLUS`, `A`, `B`, `C` (com nomes "adiantado/atrasado" para cada uma), exibidas como
PERFECT+, PERFECT, GREAT e uma quarta categoria.

| Categoria | Pontos base | Janela (fração da área-alvo) | Janela em swipe |
|---|---|---|---|
| APLUS (PERFECT+) | 250 | ≤ 0,2 | ≤ 1,0 |
| A (PERFECT) | 200 | ≤ 0,3 | ≤ 2,0 |
| B (GREAT) | 100 | ≤ 1,0 | resto |
| C | 0 | resto | resto |

- As janelas são **espaciais**: medidas em frações da altura da zona de acerto (`GetMaximumFractionOfTargetArea…`).
  Em tempo, dependem da velocidade da pista. [APK + I]
- Só PERFECT+ e PERFECT entram na lista de tipos que alimentam a sequência (`scoreTypesForStreak = [APLUS, A]`). [APK]
- O erro reduz a sequência (`ReduceStreak`, `StreakMilestoneReduced`): pode ser redução por nível, e não zerar. [APK, nomes; regra exata **?**]
- Existe contagem de toques adiantados/atrasados e de "toque na pista errada" (`IncorrectLaneHit`). [APK]

## Velocidade da pista [APK + medição]

`TrackGenerationTimingType`: TimeForTravel, **BeatsPerHeight**, SpeedForTravel. O preset "Default" tem o valor
**2,0** no campo que corresponde a batidas visíveis. A medição no `video_01` (~1,03 s visíveis a ~125 BPM ≈ 2,1
batidas) é coerente com **2 batidas visíveis**, ou seja, velocidade relativa ao BPM. Há multiplicadores por
dificuldade e por trecho da música (`BeatmapNumBeatsInHeightMultiplier`, `BeatmapMaxHitTimeOffsetMultiplier`).

## Sequência e multiplicador por dificuldade [APK]

IDs: Extreme = 1, Hard = 3, Normal = 4 (2 e 5 são variantes especiais).

| Dificuldade | Marcos (sequência → multiplicador) | Cor do marco |
|---|---|---|
| Normal | 10 → ×2, 25 → ×3, 50 = barra cheia | verde `52CA0D`, amarelo `FFCB1B`, roxo `B70EFF` |
| Hard | 10 → ×2, 25 → ×3, 50 → ×4, 100 = cheia | idem |
| Extreme | 10 → ×2, 25 → ×3, 50 → ×4, 100 → ×5, 200 = cheia | idem |

Cada marco tem uma "intensidade visual" (0,1 / 0,2 / 0,5 / 1,0). O fundo acende a partir de 0,5, o que bate com
o fundo que acende aos 50 de sequência no Extreme dos vídeos. Avisos de sequência também em 150, 200, 300…

## Graus: estrelas e medalhas [APK]

Fração da pontuação máxima exigida:

| Grau | Normal | Hard / Extreme |
|---|---|---|
| ★1 | concluir | concluir |
| ★2 | 20% | 20% |
| ★3 | 35% | 50% |
| ★4 | 70% | 80% |
| ★5 | 95% | 95% |
| Ouro | 97% | 97% |
| Platina | 98% | 98% |
| Diamante | 99% | 99% (99,2% nas variantes especiais) |

Validação cruzada: `video_01` terminou com 98.217 no Extreme → **PLATINUM**, e o próximo marcador exibido era
99.000 (Diamante). ✔

## Fases (checkpoints) [APK]

Títulos `checkpoint-titles-1…4` + finais, bônus por fase (1.000 pontos brutos no Extreme, mais nas outras
dificuldades), pontuação máxima calculada por fase (`CalculateAbsoluteMaxScoreForStages`).

## Holds [APK]

Pontuação também nas **batidas intermediárias** de um hold (`ScoreHoldIntermediateBeat`, 50 pontos por batida
no campo correspondente), com métodos de pontuação configuráveis (`IntermediateBeatScoringMethodType`).

## Pontuação exibida [APK × vídeos]

O APK (2025) tem uma tabela de pontuação máxima exibida por dificuldade na proporção **1 : 1,5 : 2**
(Normal : Hard : Extreme). Os vídeos (mais antigos) mostram máximo de **100.000** no Extreme e o perfil da
imagem 9 tem médias de 49 mil / 73 mil / 96 mil, coerentes com **50.000 / 75.000 / 100.000**.
**Decisão [D]**: Normal 50.000, Difícil 75.000, Extremo 100.000.

## Swipe [APK]

`FlickSettings`: ângulo de tolerância **60°** para direções retas e **45°** para diagonais.

## Outros comportamentos encontrados (nomes de classes) [APK]

| Classe | O que indica |
|---|---|
| `FirstPlayGameBehaviour` (contagem com blocos tocados) | O "toque para começar" com as primeiras notas |
| `RewindOnMissBehaviour`, `SoftFailEnabled` | Na primeira partida, errar rebobina a música (tutorial sem fracasso) |
| `EarlyDetectionBehaviour` | Detecta quem toca adiantado e mostra um aviso |
| `ManualCalibration*` (tela numérica, área de toque, música de teste) | Calibração manual de latência |
| `CalibrationOffsets` (Android/iOS base + por nome de aparelho) | Ajuste padrão de latência por plataforma e modelo |
| `VisualIntensityVFX`, `GameStreakColors` | Efeitos e cores mudam com a intensidade da sequência |
| `SongTemplate` (BPM, 3 cores, gradientes por música) | Tema visual por música |

## Como isto mudou o Pulso

| Antes (estimado pelos vídeos) | Depois (com o APK) |
|---|---|
| Pontos 100% / 80% / 40% | Confirmado: 250 / 200 / 100 (mesma proporção) |
| Janelas fixas em ms | Janelas proporcionais à área-alvo (dependem da velocidade), com limites em ms |
| Velocidade em segundos | Velocidade em **batidas visíveis** (relativa ao BPM) |
| Multiplicador igual em todas as dificuldades | Máximo ×3 (Normal), ×4 (Difícil), ×5 (Extremo) |
| Estrelas próprias | Graus nas mesmas frações do original, com nomes próprios |
