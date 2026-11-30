# Motor de interpretação musical: auditoria, ferramentas e arquitetura (29/11/2026)

## 1. Auditoria do que já existia

| Pergunta | Como funciona (arquivo) | Situação |
|---|---|---|
| Como o áudio toca | Arquivo inteiro decodificado antes da partida (`AudioEngine.load`); `AudioBufferSourceNode` agendado 60 ms à frente; relógio = `AudioContext` mapeado para `performance.now()` por `getOutputTimestamp` (desconta a latência de saída). | Correto. O áudio é a fonte de verdade. |
| Como as notas são geradas | No aparelho, num Web Worker: ataques por fluxo espectral em 3 faixas (`analyzer.ts`), batidas com andamento local, depois o gerador (`generate.ts`) escolhe ataques por compasso conforme fase, energia e grade, e distribui pistas pela altura. | Bom no instante (erro mediano 4–10 ms contra as teclas de referência). Sem separação de faixas, a voz não era identificada. |
| Notas longas | Gerador: som com sustentação ≥ ~0,5 s vira nota longa; a sustentação era estimada pela energia da faixa de frequência. Sessão: cabeça julgada no toque, fim ao soltar ou automático no fim; soltar cedo nunca é erro. | Fim era estimado (energia da mistura), não o fim real da voz. |
| Toque | `InputController` → `GameSession`. | Reescrito nesta entrega (ver seção 4). |
| PERFEITO+/PERFEITO/ÓTIMO/ERROU | `rules.ts`: janelas = fração da área-alvo convertida pelo BPM, com limites (PERFEITO+ 32–60 ms, PERFEITO 50–90 ms, ÓTIMO 110–250 ms, BOM até 355 ms). `DELTA = instante do toque − instante da nota`, com o carimbo do próprio evento de toque. | Correto e independente de FPS (teste com 30/60/90/120 fps e travadas). |
| Quando a nota aparece | Posição na tela = função do instante da nota menos o tempo da música (posição acumulada com a velocidade da fase, `scroll.ts`), visível por 0,85–1,6 s conforme a dificuldade. Desenho usa o relógio suavizado; julgamento usa o tempo cru do áudio. | Correto. A velocidade sobe a cada fase, como na referência. |

## 2. Ferramentas avaliadas

| Ferramenta | Licença | Decisão | Motivo |
|---|---|---|---|
| **FFmpeg** | LGPL/GPL (binário externo) | Usado | Decodifica qualquer formato; chamado como programa, sem ligação de código. |
| **NumPy / SciPy** | BSD | Usados | Base numérica. |
| **librosa** (inclui **pYIN**) | ISC | Usado | Ataques, espectro, energia e altura (pYIN), sem modelos para baixar. Testado com a versão 1.0.1. |
| **Demucs** (htdemucs) | MIT | Suportado, recomendado no servidor | Melhor separação de faixas. Os pesos ficam em `dl.fbaipublicfiles.com`, bloqueado neste ambiente, por isso não foi testado aqui. Precisa de PyTorch para CPU (cerca de 200 MB). |
| **MDX-Net KUIELab** (ONNX) | MIT | Usado como alternativa e testado | 4 modelos de 30 MB (voz, bateria, baixo, outros) que rodam só com onnxruntime (MIT). Parâmetros confirmados pela reconstrução da mistura: n_fft 6144/4096/16384/8192. Cerca de 1 s de processamento por segundo de música em 4 núcleos. |
| **CREPE** | MIT | Não instalado | Precisa de TensorFlow ou PyTorch e baixar pesos. O pYIN cobre a altura da voz sem dependências pesadas. |
| **WhisperX** | BSD-2, mas usa modelos do Hugging Face (pyannote com acesso restrito) | Não instalado | Gigabytes de modelos, bloqueados aqui. Transcrição de canto erra muito, e o pedido era não depender de letra. As sílabas vêm de sinais acústicos (seção 3). Pode entrar no futuro como sinal extra. |
| **Essentia** | **AGPL-3.0** (licença comercial à parte) | Não instalado | A AGPL obrigaria abrir o código de quem usa o serviço. O librosa cobre o que era preciso. |

## 3. Arquitetura

```
música (arquivo) ──FFmpeg──► mistura 44,1 kHz
        │
        ├─► separação em faixas (Demucs; MDX-Net se não houver) ─► voz, bateria, baixo, outros   [cache]
        │        │
        │        ├─ voz: pYIN (altura) + fluxo espectral + volta da voz + troca de nota + vale de energia
        │        │        → sílabas (início/fim), vogais sustentadas, melismas, pausas, sílabas rápidas
        │        ├─ bateria: ataques + perfil de faixa e decaimento → bumbo, caixa, chimbal, prato, viradas
        │        ├─ baixo: ataques + altura → notas e duração
        │        └─ outros: ataques + altura + planura → notas, sustentadas, riffs/arpejos, efeitos
        │        (cada evento: instante refinado na amostra, fim, altura, força × clareza na mistura, confiança)
        │
        └─► análise da mistura (a mesma do jogo): ataques, batidas com andamento local, seções, energia
                 │
                 ▼
        junção (src/analysis/motor.ts): cada ataque da mistura recebe a faixa de origem, o fim real e a altura
                 │
                 ▼
        motor de decisão (src/analysis/generate.ts): pontuação aprendida com charts profissionais
        (src/analysis/pesos.ts) + regras de jogabilidade (fases, densidade × energia, grade da fase,
        dois polegares, sem teclas encostadas, respiro antes das notas de fase)
                 │
                 ▼
        charts.json (Normal/Difícil/Extremo, versão "+motor") + analise.json (para o editor)
```

- **Um motor de decisão só.** O mesmo `generate.ts` roda no aparelho (só a mistura) e no servidor (com
  faixas). A diferença são as informações de cada ataque.
- **Análise pesada fora da partida.** O jogo só carrega charts prontos. O processamento das músicas da nuvem é
  `python -m motor nuvem` (só simula por padrão; grava com `--gravar`). **Ligado no automático com a aprovação
  do dono do projeto:** o GitHub Actions (`.github/workflows/processar-musicas.yml`) roda a cada 30 minutos,
  processa as músicas que ainda não têm charts da versão atual do motor e confirma cada gravação lendo de volta
  da nuvem (GRAVADO / NÃO GRAVADO no registro). Subir a versão do motor (`VERSAO`) refaz todas.
- **Prioridade dos charts.** Um chart corrigido à mão (`+editado`) nunca é trocado. Um chart do motor (`+motor`)
  nunca é refeito no aparelho. Os demais são refeitos no aparelho quando o gerador muda de versão.

## 4. Toque (vários dedos)

- **Eventos de toque nativos** no celular. Com eles, o sistema não transforma dois dedos em pinça e não solta
  um dedo porque outro encostou.
- **Cada dedo é independente**, com qualquer número de dedos ao mesmo tempo.
- **Dedo encostado durante a pausa, a contagem ou depois do erro** passa a valer quando a partida volta.
- **Transições com o mesmo dedo, sem levantar:** barra → barra, barra → arrastar, e deslizar para dentro da
  pista de uma tecla.
- **Testes:** unidade (`tests/unit/multitoque-avancado.test.ts`, `toques.test.ts`) e um jogador robô com toques
  nativos de até 4 dedos. A versão anterior errava aos 13 s e aos 42 s; a atual completa sem erro.

## 5. Sincronia

- **Relógio:** o áudio é a fonte de verdade; cada nota tem instante absoluto (segundos do áudio, 1 µs).
- **Desenho:** a posição na tela vem do tempo da música; o relógio suavizado corrige por tempo, não por quadro,
  e não acumula deriva.
- **Calibração independente:**
  - som (julgamento) e imagem (desenho), guardados por saída de áudio (alto-falante, fone com fio, Bluetooth);
  - latência de entrada: o carimbo de cada toque é convertido para o tempo do áudio, sem esperar o quadro;
  - **ajuste fino automático.** Depois de cada partida, se os toques mostram um desvio consistente (30 ou mais
    toques, dispersão de até 45 ms, mediana de 8 ms ou mais), metade dele é corrigida, até ±25 ms por partida e
    **±60 ms no total**. Desligável em Ajustes.
  - **correção (teclas atrasadas em relação ao grave e à caixa):** a versão anterior do ajuste automático movia só
    o julgamento. Como o desenho usa o mesmo deslocamento, quem tocava um pouco atrasado empurrava as teclas para
    depois do som, tocava mais atrasado ainda e o ajuste crescia sem limite. Agora o ajuste move julgamento e
    imagem juntos (a tecla continua chegando na linha no instante do som), tem teto, e quem tinha o ajuste antigo
    teve a calibração automática zerada uma vez (`syncFix` em `src/app/store.ts`). A calibração feita à mão é
    mantida.
  - **deslocamento do decodificador:** o motor grava no chart o instante do primeiro som da música (`refSound`,
    primeira amostra acima de −30 dBFS da mistura em mono). Ao tocar, o aparelho mede o mesmo ponto no áudio
    que ele decodificou e corrige a diferença (até ±120 ms): o MP3 decodificado no celular às vezes começa
    dezenas de milissegundos antes ou depois do decodificado no servidor.

## 6. Estilo, instrumentos, voz e quantidade de notas (versão 1.2 do motor, gerador 5.0)

- **Estilo e instrumentos:** quem decide é um modelo treinado, o PANNs CNN14 (MIT, treinado no AudioSet do Google,
  527 classes, entre elas estilos e instrumentos), ouvindo seis trechos de 10 s espalhados pela música
  (`tools/engine/motor/estilo.py`). Um classificador só por ritmo, testado em 7 músicas conhecidas, errou 6 e foi
  descartado. Forró e pagode não existem como classe no AudioSet: saem das pistas de sanfona, pandeiro e
  cavaquinho junto com "música latino-americana". A voz conta como instrumento; a lista junta o modelo e a
  energia das faixas separadas; quando a faixa "outros" tem energia, o instrumento principal dela entra na lista
  (guitarra no metal, cavaquinho no pagode) mesmo que a mistura o esconda. Roda no servidor (o modelo tem
  ~330 MB); a tela da música mostra os **dois estilos mais prováveis** ("Metal · Rock") e os instrumentos.
- **Medido nas 11 músicas diferentes da nuvem** (primeira rodada, 29/11): certo em Duality (Metal), Como um Raio
  (Hip hop), Passada de Mão 8-bit (Eletrônica), In the Name of Love (Pop); errado em Heart Attack (saiu "K-pop":
  a regra de K-pop foi retirada, o modelo não separa K-pop de pop) e Mama (saiu "Latina"); Sou Pagodeiro saiu
  "Latina" com pagode em 2º (a regra de pagode foi reforçada); Descer saiu Reggae/Hip hop com confiança baixa.
  Mostrar os dois mais prováveis acerta pelo menos um em quase todas. O estilo é uma estimativa, não um rótulo.
- **Falsete vira nota longa:** trecho no alto da extensão do cantor (15% mais agudo), com 0,35 s ou mais e altura
  estável, é marcado como sustentado; o gerador transforma em nota de segurar que termina onde a voz termina.
- **Continuação de nota (melisma) junta na sílaba anterior** em vez de virar uma tecla nova.
- **Quantidade de notas de cada música:** não existe mais cota fixa por dificuldade. Em cada compasso o gerador
  conta os eventos reais da música (ataques com força, na grade permitida da dificuldade, sem repetidos a menos de
  70 ms) e coloca uma fração deles, que sobe a cada fase: Normal 50–70% dos eventos que caem em semínimas e
  colcheias, Difícil 55–75% até tercinas e semicolcheias, Extremo 80–100% de todos, sempre com teto de densidade
  e distância mínima entre teclas. Fácil, médio e extremo ficam diferentes de verdade. Música calma
  dá menos notas, música agitada dá mais; nas músicas processadas o Extremo ficou entre 151 e 619 notas e o
  Normal entre 50 e 216.
- **Música inteira:** até 4 minutos o chart vai até o fim da música; acima disso termina num trecho calmo entre
  3min15 e 3min45.

## 6b. Gerador 5.1/5.2 (30/11): o que o vídeo comparativo (Duality) mostrou e o que mudou

Detalhes e tabela nota a nota em `reference-analysis/video-comparativo-duality.md`.

- **Tecla na grade da música.** O chart profissional fica na subdivisão do compasso; o nosso ficava no ataque
  cru, 18–26 ms fora. Agora cada ataque a até 45 ms da grade local (semicolcheia, ou tercina) vai para ela:
  desvio mediano contra a referência 26 → 13 ms; no banco sintético o erro contra o instante verdadeiro caiu
  (graves: p95 9,4 → 0,6 ms) e 100% das teclas continuam no instante verdadeiro.
- **Duplas pelo estilo e pela energia.** Referência: 43–51% das notas em dupla no metal, ~45% no pop denso, ~25%
  na eletrônica, 3–15% em piano, hip-hop e voz. O gerador fazia 15–22% em tudo. Agora o estilo ouvido pelo
  modelo do servidor dá o tanto e a energia do trecho dá o onde (refrão forte, não a introdução); no Difícil e
  no Extremo, da fase 3 em diante, a dupla vira duas setas iguais em pistas vizinhas (→→ à esquerda, ←← à
  direita, ↑↑), como no refrão da referência. Setas do Extremo quase sempre retas.
- **Testado e descartado:** "nota longa primeiro" (som sustentado reservando a nota longa e tirando os toques
  de baixo) piorou a coincidência com a referência em 6 de 8 músicas, e com a análise das faixas deste vídeo
  comprimido o som sustentado da guitarra nem é detectado como tal. Fica como próximo passo, com uma medida
  melhor de sustentação.
- **Ainda abaixo da referência:** duplas no metal e no pop (27% e 16–19% contra 43–51%): nosso refrão põe
  uma nota a cada colcheia e não sobra polegar livre para a dupla; a referência toca menos instantes e mais
  duplas.

## 7. Editor de charts

Fica em Ajustes → Editor de charts. Mostra:
- onda, espectrograma, energia e eventos de cada faixa (voz, bateria, baixo, outros; altura = força,
  opacidade = confiança, traço = sustentação);
- ataques da mistura, batidas e as notas das 3 pistas.

Permite:
- ouvir a 1×, 0,5× e 0,25× com clique nas notas, para comparar a sincronia;
- mover notas (grudando no ataque mais próximo), trocar pista e tipo, mudar a duração de notas longas, criar,
  apagar, desfazer e refazer;
- conferir dois polegares e sobreposições;
- gravar no aparelho e na nuvem (`+editado`), exportar em JSON e carregar a análise do motor de um arquivo.

## 8. Como rodar o motor

Ver `tools/engine/README.md`.
