# Relatório de qualidade do motor de charts (29/11/2026)

## Como medimos

**Referência.** Não há charts "revisados à mão" de músicas comerciais à nossa disposição, então a referência são
charts profissionais medidos: as teclas do jogo de referência em 6 partidas gravadas (método em
`docs/reference-analysis/video-analysis-4.md`). Cada tecla tem o instante em que chega à zona de acerto, medido
pela própria imagem (erro típico de 12–22 ms) e alinhado ao som do vídeo por um atraso fixo por gravação.

**Charts testados.** O Pulso gera os charts a partir do **áudio dos próprios vídeos** (sem ver as teclas), e
cada uma das nossas teclas é comparada com a referência:

- **precisão**: % das nossas teclas a até 40 ms de uma tecla da referência (quanto do que pusemos um designer
  profissional também pôs);
- **acaso**: a mesma conta com a referência deslocada por atrasos aleatórios (o piso; músicas densas têm acaso alto);
- **cobertura**: % das teclas da referência que têm uma nossa a até 40 ms;
- **F1**: média harmônica de precisão e cobertura;
- **erro de tempo**: mediana e p90 da diferença nos pares que bateram.

**Validação honesta (deixa-uma-de-fora).** Para cada música, o motor de decisão aprendido é treinado só com as
outras 5 e testado nela. Os números do treino com as 6 juntas aparecem separados e são otimistas.

Ferramentas: `tools/engine/qualidade.py` (métricas), `tools/engine/aprender.py --validar` (validação),
`tools/reference-video/` (medição das teclas).

## Resultado geral (Extremo, deixa-uma-de-fora, média das 6 músicas)

| Variante | Teclas/s | Precisão | Cobertura | F1 |
|---|---|---|---|---|
| Regras fixas na mistura (versão anterior) | 3,81 | 72,5% | 54,8% | 0,617 |
| **Aprendido na mistura (aparelho, agora)** | 3,95 | 71,9% | 56,7% | **0,626** |
| Regras com faixas separadas | 3,76 | 70,1% | 52,3% | 0,592 |
| **Aprendido com faixas (motor no servidor)** | 3,92 | 70,5% | 55,2% | 0,611 |
| Faixas, incluindo eventos que só aparecem nelas (1ª tentativa) | 4,47 | 59,8% | 53,3% | 0,553 |

Difícil: regras na mistura F1 0,505 → aprendido na mistura 0,521; com faixas 0,503.

**Leitura honesta.**
- Os ganhos do motor aprendido são pequenos (cerca de 1 ponto de F1). A maior parte da escolha certa das teclas
  já vinha do método anterior.
- Escolher as teclas pelos eventos das faixas separadas **piorou** o resultado: a separação (MDX-Net) deixa
  artefatos e desloca ataques. Por isso o motor usa as faixas para dizer **de onde vem** cada ataque da mistura,
  **quanto dura** o som (fim real da vogal ou da nota) e **qual a altura** (as pistas seguem a melodia). O
  **instante** continua vindo da mistura.
- A separação de referência (Demucs) não pôde ser testada neste ambiente, porque os pesos ficam num servidor
  bloqueado. No servidor de processamento ela deve melhorar a atribuição das faixas.
- **Não há base para dizer que o Pulso iguala ou supera o jogo de referência.** Oito em cada dez teclas nossas
  coincidem com as dele nas músicas mais claras, mas cobrimos de 45% a 71% das teclas dele e escrevemos menos
  teclas por segundo.

## Por música

Extremo. Validação deixa-uma-de-fora (precisão / cobertura):

| Música | Ref. teclas/s | Acaso | Regras (mistura) | Aprendido (mistura) | Aprendido (faixas) |
|---|---|---|---|---|---|
| A: Du Hast (metal) | 5,4 | 29% | 79% / 67% | 77% / 69% | 78% / 71% |
| B: tema roxo (eletrônica) | 6,9 | 46% | 77% / 44% | 78% / 45% | 77% / 45% |
| C: tema laranja (pop) | 8,9 | 55% | 83% / 50% | 82% / 53% | 82% / 51% |
| D: Rush E (piano) | 6,0 | 47% | 91% / 63% | 91% / 64% | 90% / 63% |
| E: Feel Good Inc. | 3,3 | 24% | 49% / 51% | 49% / 56% | 48% / 53% |
| F: duas partidas | 3,9 | 25% | 57% / 54% | 54% / 54% | 47% / 49% |

Detalhes do motor com faixas (treino com as 6 juntas, Extremo):

| Música | Erro de tempo (mediana / p90) | De onde vieram as teclas (precisão) | Notas longas (duração mediana) | Eventos | Sílabas | Vogais sustentadas | Melismas | Viradas | Riffs/arpejos |
|---|---|---|---|---|---|---|---|---|---|
| A | 2,6 / 20 ms | baixo 21% (75%), outros 18% (77%), voz 10% (87%), bateria 7% (80%) | 26 (0,68 s) | 1.789 | 301 | 34 | 107 | 3 | 22 |
| B | 3,5 / 18 ms | bateria 18% (94%), outros 21% (77%), baixo 11% (68%), voz 9% (74%) | 28 (0,58 s) | 1.288 | 343 | 37 | 18 | 0 | 15 |
| C | −6,1 / 28 ms | outros 33% (75%), bateria 18% (83%), baixo 7% (86%), voz 6% (100%) | 16 (0,52 s) | 792 | 142 | 45 | 41 | 1 | 18 |
| D | −8,8 / 29 ms | outros (piano) 56% (94%), baixo 8% (88%), voz 3% (100%) | 18 (0,57 s) | 1.992 | 277 | 25 | 74 | 17 | 68 |
| E | 1,5 / 34 ms | bateria 39% (51%), voz 19% (62%), baixo 12% (54%), outros 10% (50%) | 28 (0,76 s) | 2.171 | 515 | 25 | 38 | 4 | 29 |
| F | 9,1 / 36 ms | voz 25% (42%), bateria 18% (45%), outros 14% (40%), baixo 10% (60%) | 25 (0,55 s) | 1.650 | 419 | 27 | 42 | 5 | 17 |

O restante das teclas vem de ataques da mistura sem faixa clara.

**Densidade por fase.** A referência acompanha a energia da música e chega a 6–10 teclas/s nos refrões do
Extremo. O Pulso fica entre 2,5 e 5 teclas/s, limitado pelo modelo de dois polegares. As tabelas acima foram
medidas quando o chart terminava entre 80 e 100 s (por isso as últimas fases de D e E aparecem vazias).

## Gerador 5.0 / motor 1.2 (o que mudou depois das tabelas acima)

- **Música inteira:** o chart vai até o fim da música (até 4 min; acima disso termina num trecho calmo entre
  3min15 e 3min45). Teste: `tests/unit/fim-musica.test.ts`.
- **Quantidade de notas vem da música:** a cota de cada compasso é uma fração dos eventos reais daquele compasso.
  Nas músicas da nuvem processadas: Extremo de 151 a 619 notas, Normal de 50 a 216 (antes ficavam perto de números
  fixos por dificuldade). Teste de individualidade em `tests/unit/fases-velocidade.test.ts`.
- **Voz na grade certa:** sílabas do cantor quantizadas em colcheias/semicolcheias da batida local. Feel Good Inc.
  (Difícil): precisão 48% → 54%; vídeo G (Difícil): cobertura 30% → 43%. As músicas sem voz não mudaram.
- **Falsete e notas presas da voz viram notas longas**, terminando onde a voz termina.
- **Estilo e instrumentos** (PANNs CNN14 no servidor): ainda sem medição de acerto em escala; a primeira rodada na
  nuvem mostra o estilo de cada música no registro, ao lado do título, para conferência.

## O que este relatório não mede (limites)

- **Sílabas e vogais.** Não há letra alinhada nem marcação manual de sílabas, então a precisão das sílabas não
  foi medida diretamente, só a das teclas que vieram da voz (coluna "de onde vieram").
- **Notas longas.** Não medimos as notas longas da referência, então a duração das nossas não foi comparada. O
  fim de cada uma é o fim medido do som (vogal ou nota sustentada).
- **Qualidade dos padrões.** Alternância de pistas e "sensação de tocar a música" não têm métrica objetiva aqui.
  O editor de charts existe para a correção humana.
- **Gravações.** E e F têm atraso entre imagem e som menos confiável (gravação), então os números delas valem menos.
- **Tamanho do treino.** São só 6 músicas. Com mais charts revisados (o editor grava com `+editado`) o motor de
  decisão pode ser treinado de novo: `tools/engine/aprender.py`.
