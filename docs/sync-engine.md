# Motor de sincronização: auditoria, decisões e medições

Este documento registra a auditoria da sincronia do Pulso, as correções feitas, como medimos e o que
ainda é limite conhecido. Todas as medidas abaixo saem de testes automatizados reproduzíveis
(`npm test`); nenhum número foi estimado à mão.

## 1. Referência temporal única

```
arquivo de áudio ──decodifica inteiro──► AudioBuffer ──► AudioContext (relógio de hardware)
                                                         │ getOutputTimestamp(): o que está saindo
                                                         ▼   no alto-falante agora
                          tempo musical t = posição do áudio − calibração do som
         ┌───────────────────────┬───────────────────────────────┬──────────────────────────┐
         ▼                       ▼                               ▼                          ▼
  julgamento (sessão)   toque: event.timeStamp → t        desenho: RenderClock       efeitos: respondem
  usa t cru do áudio    (mesmo relógio, sem esperar       suaviza os degraus do      aos eventos de
                        o quadro)                         áudio; + calibração        julgamento
                                                          da imagem
```

- Cada nota guarda o instante absoluto do acerto (`note.t`, em segundos do áudio). A posição na tela é
  uma função pura de `note.t − t` (perspectiva medida no vídeo de referência). Nada anda "por quadro".
- O julgamento usa o tempo **cru** do áudio, nunca o relógio suavizado do desenho
  (`GameController.loop`, `session.update(raw)`).
- Um toque é convertido pelo carimbo do próprio evento (`event.timeStamp` → `AudioEngine.eventSongTime`),
  então o instante não depende de quando o quadro seguinte chega.
- `DELTA = tempo do toque − tempo esperado`. Negativo = adiantado, positivo = atrasado. As janelas de
  PERFEITO+ / PERFEITO / ÓTIMO / erro ficam em `src/game/engine/rules.ts` e são configuráveis por
  dificuldade (valores do APK de referência).

## 2. Auditoria: problemas encontrados

| # | Problema | Efeito | Correção |
|---|----------|--------|----------|
| 1 | Pausar e retomar somava a calibração de novo | A música recuava o valor da calibração (ex.: 80 ms) a cada pausa | `AudioEngine.audioPosition()` separa posição do áudio de calibração; a retomada usa a posição crua. Teste: `tests/e2e/sincronia.spec.ts` |
| 2 | Logo após tocar/retomar, o relógio andava para trás ~60–100 ms | Notas recuavam na tela por um instante | Antes do som começar a sair, a posição fica parada no ponto de partida |
| 3 | Suavização do desenho corrigia 10% **por quadro** | Convergência diferente a 30, 60 e 120 fps | `RenderClock` corrige por tempo decorrido (constante de 120 ms) e salta para o áudio se errar mais de 35 ms |
| 4 | Julgamento usava o relógio suavizado | Erros automáticos ("passou da nota") dependiam do desenho | Sessão recebe o tempo cru do áudio |
| 5 | Soltar um hold depois do fim, mas antes do próximo quadro, virava "soltou atrasado" | Resultado dependia do FPS | `pointerUp` processa o tempo até o instante exato do toque antes de julgar |
| 6 | Sistema suspendendo o áudio (ligação, outro app, fone desconectado) não pausava a partida | Notas seguiam sem música | `AudioContext.onstatechange` → pausa |
| 7 | Analisador com BPM único para a música inteira | Grade errada em músicas que aceleram ou mudam de andamento | Rastreador de batidas com andamento local (Viterbi + programação dinâmica) gera mapa de tempo com mudanças |
| 8 | Sons sustentados (batimento de graves, vibrato) viravam ataques falsos | Até 83% de detecções falsas | Ataque só vale se a energia da faixa **sobe** em relação aos ~50 ms anteriores |
| 9 | Instante do ataque vinha da grade do fluxo espectral (passo de 5,8 ms) mais uma correção fixa por faixa | Erro p95 de ~9 ms | Refinamento na amostra (blocos de 1 ms, sinal filtrado pela faixa), aceito só quando concorda com a estimativa espectral |
| 10 | Batidas não encaixavam no ataque detectado (comparação começava em zero) | Grade 5 ms adiantada | Corrigido; batidas agora ±1 ms |
| 11 | A 48 kHz (celular/navegador) a janela de andamento tinha meio quadro fracionário | 30 s de análise e BPM errado (71,8 em vez de 108) | Índices inteiros e decimação para ~22–24 kHz em qualquer taxa. Teste com 22,05/32/48/96 kHz |
| 12 | Calibração era um número só, sem separar som e imagem | Impossível distinguir atraso de fone de atraso de tela | Calibração em duas partes, registradas separadamente por saída de áudio |
| 13 | Notas com 3 casas decimais de batida | Até 0,5 ms de arredondamento | Batidas com 6 casas (1 µs) |

## 3. Análise musical (`src/analysis`)

1. **STFT** (janela Hann de 1024 a ~22 kHz, passo de 128): fluxo espectral em 3 faixas
   (≤150 Hz, 150–2000 Hz, >2 kHz), energia linear por faixa, planura espectral e centróide.
2. **Ataques**: picos do fluxo por faixa, confirmados por subida real de energia (razão mínima
   2,2 / 1,45 / 1,35 por faixa). Sons simultâneos a menos de 30 ms viram um evento com máscara de faixas.
3. **Instante exato**: refinamento na amostra (`refineAttack`).
4. **Sustentação**: quanto a energia da faixa continua acima de 40% do ataque (vira nota longa).
5. **BPM global** por autocorrelação (referência), depois **andamento local** em janelas de 6 s escolhido
   por Viterbi (aceita rampa e salto), **batidas** por programação dinâmica (atravessam pausas),
   **nível métrico** (dobra se bumbo/caixa caem tanto no contratempo quanto na batida) e **fase**
   (bumbo e caixa na batida; chimbal quase não conta).
6. **Mapa de tempo**: BPM único com ajuste robusto quando estável; senão uma mudança por batida.
7. **Cada evento** guarda: tempo (s), amostra, frequência predominante, intensidade, subida de energia,
   tipo estimado (bumbo, caixa, chimbal, prato, baixo, melódico), confiança, posição em batidas,
   subdivisão (batida, colcheia, tercina, semicolcheia, fusa ou fora da grade) e distância à grade em ms.
8. **Chart**: cada nota fica no instante do ataque detectado (o BPM só dá prioridade; contratempos e
   síncopes continuam). Batidas convertidas pelo mapa de tempo, ida e volta exatas.

## 4. Medições

### 4.1 Banco de faixas com gabarito (`tests/unit/sync-bench.test.ts`)

Dez faixas sintetizadas na hora (originais, determinísticas) com o instante exato de cada som
(`src/analysis/testbench.ts`). Resultado completo em `docs/sync-report.json`.

| Faixa | BPM real | BPM detectado | Mudanças no mapa | Ataques achados | Ataques certos | Erro mediano (ms) | Erro p95 (ms) | Deriva (ms/min) | Batidas certas | Batidas p95 (ms) | Tipo certo | Notas (extremo) | Notas p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| constante | 120 | 120 | 0 | 100% | 100% | -0.4 | 1.3 | 0 | 100% | 0.7 | 96% | 102 | 1.3 |
| acelerando | 96→132 | 96.1 (início) | 61 | 100% | 100% | -0.6 | 1.5 | 0 | 100% | 1.7 | 95% | 112 | 1.5 |
| mudança | 100→140→110 | 99.94 (início) | 67 | 100% | 100% | -0.6 | 1.5 | 0.2 | 100% | 1.4 | 97% | 121 | 1.4 |
| pausas | 110 | 110 | 0 | 98% | 100% | -0.6 | 1.5 | 0.4 | 100% | 1.1 | 87% | 86 | 1.5 |
| síncope | 100 | 100 | 0 | 100% | 100% | -0.6 | 1.3 | -0.1 | fase ¾ (ver limites) | — | 98% | 104 | 1.3 |
| bateria | 128 | 128 | 0 | 84% | 100% | -0.3 | 1.3 | -0.2 | 100% | 0.5 | 97% | 106 | 1.2 |
| agudos | 118 | 118 | 0 | 91% | 100% | -0.6 | 1.4 | 0.3 | 100% | 0.7 | 100% | 126 | 1.4 |
| graves | 90 | 90 | 0 | 100% | 90% | -0.2 | 9.4 | 0.6 | 100% | 0.6 | 100% | 71 | 9.2 |
| rápidos | 170 | 170 | 0 | 95% | 100% | 0.1 | 1.2 | -0.6 | 100% | 0.5 | 100% | 115 | 1.2 |
| melodia | 84 | 84 | 0 | 100% | 93% | -0.8 | 1.5 | 0.2 | 100% | 0.6 | 88% | 34 | 1.9 |

Antes das correções (mesmo banco): ataques certos de 17% a 100%, erro p95 ~9 ms, BPM 85 na faixa de 170,
batidas certas 0–57% nas faixas com andamento variável, pausas e síncope.

### 4.2 Músicas originais do jogo (MP3 real, `tests/unit/analyzer.test.ts`)

| Música | BPM | Fase da grade | Viés dos ataques |
|---|---|---|---|
| Neon Carioca | 124,00 | 0,3 ms | −0,4 ms |
| Maré Alta | 108,00 | 0,5 ms | 0,7 ms |
| Brasa | 140,00 | 0,3 ms | 0,5 ms |

Mesmo resultado (BPM ±0,05, fase < 3 ms) decodificando a 22,05 / 32 / 48 / 96 kHz.

### 4.3 Relógio e FPS (`tests/unit/sync-clock.test.ts`)

Relógio de áudio simulado em blocos de 2,67 ms (128 amostras a 48 kHz) e de 10,67 ms (512 amostras,
comum em Android), leitura com ±0,75 ms de ruído, quadros com ±15% de variação e travadas de 80, 250 e
600 ms. Erro = |tempo desenhado − tempo verdadeiro|.

| FPS | Bloco 2,67 ms: mediana / p99 / máx | Bloco 10,67 ms: mediana / p99 / máx |
|---|---|---|
| 30 | 1,34 / 2,15 / 2,46 ms | 5,41 / 8,46 / 10,61 ms |
| 60 | 1,34 / 1,91 / 2,10 ms | 5,36 / 6,79 / 9,15 ms |
| 90 | 1,34 / 1,83 / 2,14 ms | 5,37 / 8,38 / 9,81 ms |
| 120 | 1,33 / 1,73 / 2,18 ms | 5,33 / 6,82 / 9,49 ms |

O erro não cresce com o tempo nem depois das travadas (deriva zero): o desenho sempre volta ao áudio.
A mediana de meio bloco vem do próprio relógio simulado (que arredonda para baixo); no navegador real,
`getOutputTimestamp` interpola pelo relógio de alta resolução e esse degrau é menor.

O julgamento da mesma partida (toques com ±40 ms de variação humana) dá **resultado idêntico, nota por
nota e microssegundo por microssegundo**, a 30, 60, 90 e 120 fps e com uma travada de 500 ms.

### 4.4 Entrada real no navegador (`tests/e2e`)

- `entrada-real`: PointerEvents reais no canvas nos instantes das notas → 47/47 PERFEITO+, desvio médio
  −0,1 ms.
- `sincronia`: com calibração de 80 ms, pausar e retomar volta exatamente da mesma amostra (diferença
  0,0 ms); o tempo musical nunca anda para trás no início nem na retomada.

## 5. Latência e calibração

| Fonte | Como é tratada |
|---|---|
| Buffer e latência de saída | `getOutputTimestamp()` mapeia o relógio do contexto para o que está saindo agora; `outputLatency`/`baseLatency` ficam registrados |
| Bluetooth e saídas que não informam o atraso real | Teste de som: mediana de (toque − clique ouvido) |
| Toque | Carimbo do evento (`timeStamp`), eventos agrupados (`getCoalescedEvents`) |
| Tela | Teste de imagem: mediana de (toque − quadro em que o brilho foi desenhado) → desloca só o desenho |
| Processamento | Nenhum cálculo pesado durante a partida: chart e áudio prontos antes, sprites pré-desenhados |

Cada calibração (`CalibrationRecord` em `src/data/model.ts`) guarda separadamente: latência de saída e
base informadas, resultado do teste de som, do teste de imagem, a dispersão de cada um (aviso se passar
de 25 ms) e o número de toques. Fica salva por **assinatura da saída de áudio** (taxa de amostragem +
faixa de latência informada), então alto-falante e fone Bluetooth guardam calibrações diferentes e o
jogo troca sozinho ao começar a partida. O jogador ainda pode ajustar os dois valores à mão em Ajustes.

## 6. Ferramenta de auditoria

Ajustes → **Auditoria de sincronia** (`src/screens/Audit.tsx`):

- forma de onda, espectrograma (30 Hz–16 kHz, grave embaixo), eventos por faixa coloridos pelo tipo
  (transparência = confiança, traço = sustentação), gabarito (faixas de teste), notas nas 3 pistas
  (chart publicado ou gerado agora), toques da última partida (barra = desvio, ponto = instante real),
  linhas de batida e número do compasso;
- tocar a 1×, 0,5× e 0,25×; passos de 1, 10 e 100 ms e de uma batida; zoom de 1 a 20 s;
- cliques agendados no relógio do áudio em cada nota e/ou batida, para conferir de ouvido;
- painel do instante: tempo, amostra, compasso, BPM local; evento mais próximo com todos os campos;
  nota mais próxima com a distância ao ataque e o desvio do seu toque (adiantado/atrasado);
- medidas: BPM e mudanças, eventos, batidas, versão do algoritmo, recall/precisão/erro contra o
  gabarito, notas × ataques.

## 7. Versionamento e melhoria contínua

- `ANALYZER_VERSION` (`src/analysis/analyzer.ts`, hoje **2.0.0**). Charts gerados levam
  `version: "1.0.0+a<versão do analisador>"`. Músicas enviadas pelo jogador guardam o chart salvo e não
  são reanalisadas quando o algoritmo muda.
- Charts publicados ficam travados por `tests/unit/chart-lock.test.ts`: se o conteúdo muda sem subir a
  versão, o teste falha. Atualizar de propósito: `UPDATE_CHART_LOCK=1 npx vitest run tests/unit/chart-lock.test.ts`.
- Processo quando uma música tiver problema:
  1. abrir a música na auditoria e achar o trecho;
  2. comparar o evento (onda, espectro, ouvido a 0,25× com cliques) com o instante da nota;
  3. identificar a etapa (detecção, refinamento, grade, gerador);
  4. criar uma faixa de teste que reproduz o caso em `testbench.ts`;
  5. ajustar o algoritmo e rodar `npm test` (banco inteiro + músicas originais);
  6. subir `ANALYZER_VERSION` e registrar aqui.

### Registro

| Versão | Mudança | Efeito medido |
|---|---|---|
| 1.x | Fluxo espectral em 3 faixas, BPM único, correção fixa por faixa | Erro p95 ~9 ms; falhas em andamento variável |
| 2.0.0 | Confirmação por subida de energia, refinamento na amostra, rastreador de batidas com andamento local, nível métrico e fase, perfil espectral por evento, decimação independente da taxa | Erro p95 1,2–1,9 ms (9,4 em graves fortes); batidas 100% em andamento variável e pausas; tipo 87–100%; 48 kHz corrigido |

## 8. Limites conhecidos (medidos)

- **Síncope extrema**: na faixa "síncope" o andamento sai certo, mas a grade fica deslocada ¾ de batida,
  porque baixo e bumbo caem mais no contratempo do que na batida. As notas continuam exatamente nos
  ataques; só a pulsação visual e a prioridade de "nota na batida" usam a grade.
- **Graves fortes sustentados**: o erro p95 sobe para ~9 ms (bumbo e caixa juntos sobre baixo longo); 10%
  das detecções nessa faixa são batimentos de graves.
- **Ghost notes e chimbal sob prato**: 84–91% dos ataques fracos são achados (todos os fortes são).
- **Velocidade lenta** da auditoria muda o tom (Web Audio não preserva o tom em buffers); os tempos
  continuam exatos.
- **Sem teste em aparelho físico**: as medidas de relógio são simuladas e as de navegador rodam no
  Edge do PC. A latência real de toque e de tela de cada celular só aparece com a calibração no próprio
  aparelho.
- A assinatura da saída de áudio é heurística: o navegador não informa o nome do fone; se duas saídas
  tiverem a mesma taxa e latência informada, compartilham a calibração.
