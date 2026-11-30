# Relatório técnico — 30/11/2026 (diretiva de engenharia do HIQUESTAR)

Tudo o que está aqui foi medido neste ambiente (servidor sem GPU, Chromium sem tela, toques nativos simulados
pelo protocolo do navegador). **Não houve teste em celular físico**: onde um número dependeria disso, está dito.

## 1. Diagnóstico inicial

- **Tocar sem parar comia as teclas.** As janelas cresciam com o BPM: no Extremo a 146 BPM um toque valia BOM até
  ±285 ms (Normal: ±355 ms), e toque sem tecla não tinha custo. Ainda havia três caminhos automáticos: toque na
  pista vizinha, dedo deslizando por cima de teclas e nota longa seguinte começando sozinha.
- **Charts sem a linguagem da referência.** No vídeo comparativo (Duality), a referência escreve por seção (acorde
  sustentado → nota longa com as duas mãos; riff → colcheias; refrão → duplas de setas iguais, 76% das notas) e a
  densidade cresce com a música (0,8 → 6,7 notas/s). O nosso: toque a cada colcheia do começo ao fim (3–4 notas/s),
  quase sem duplas (8 contra 37 em 48 s) e com notas fora da grade (18–26 ms do chart profissional).
- **Fogo**: uma folha de ruído em baixa resolução (aspecto de papel) somada à tela inteira com bloom crescente,
  que estourava a parte de baixo.
- **Configurações** tinham velocidade e calibração manuais.

## 2. Causas

Janelas em fração da área-alvo (herança do APK) sem teto em ms; regras de "conforto" (vizinha, deslizar, carry)
que viraram atalho para trapaça; gerador por cota de eventos por compasso, sem noção de seção nem de estilo; e
ataques usados crus, sem a grade da música.

## 3. Arquitetura anterior → 4. Arquitetura atual

| Parte | Antes | Agora |
|---|---|---|
| Julgamento | janelas por BPM; vizinha, deslizar e carry acertavam | janelas fixas em ms; só a pista do dedo; toque fora da tecla, cedo e tarde = erro; nada acerta sozinho |
| Entrada | todo toque ia para o jogo | área de jogo (placar e laterais ignorados); dedo que já estava na tela ao voltar não conta |
| Gerador | ataque cru; duplas raras e iguais em todo estilo | tecla na grade local (≤45 ms); duplas pelo estilo do modelo e pela energia do trecho; duplas de setas no refrão; setas retas |
| Visual | faixa colorida chapada; fogo de ruído | peça de vidro com espessura e blocos 3D; fogo de partículas nas bordas, com teto de brilho |
| Configurações | velocidade e calibração à mão | velocidade única; sincronia automática |

Relógio mestre (sem mudança, já correto): o tempo musical vem do `AudioContext` mapeado por
`getOutputTimestamp()` (desconta a latência de saída); notas posicionadas pela função do tempo da música, nunca
por acúmulo por quadro; julgamento pelo carimbo do próprio evento de toque.

## 5. Algoritmos

- Detecção de notas no vídeo: fenda horizontal sobre a zona de julgamento em cada lado; tipo pelo símbolo
  (barra fina = toque; seta = componente branco maior, direção pelo lado da cabeça via eixo principal; corpo
  claro após o bloco = nota longa). `tools/reference-video/detectar_notas_comparativo.py`.
- Separação de faixas: MDX-Net (local) e Demucs (servidor); estilo: PANNs CNN14 (servidor).
- Grade: semicolcheia/tercina mais perto na grade local das batidas, até 45 ms.
- Duplas: probabilidade = base do nível × fator do estilo (metal 2,2 … clássica 0,5) × fator de energia.
- Fogo: partículas pré-alocadas, rampa de cor por idade, turbulência senoidal por partícula, tela de 40% da
  resolução composta com soma de luz.

## 6. Bibliotecas

Nenhuma dependência nova no app. No motor (servidor), as já documentadas: Demucs (MIT), PANNs (MIT), librosa (ISC),
onnxruntime (MIT). Essentia (AGPL) e WhisperX (modelos com acesso restrito) seguem fora, pelos motivos em
`auditoria-motor-musical.md`. A Unity do computador do usuário não foi usada: o jogo é web e as técnicas
necessárias (partículas, sombreador, vidro) foram feitas no próprio Canvas/WebGL, sem migrar nada.

## 7–8. Alterações e arquivos

Commits de 30/11 na `main`: julgamento estrito (`session.ts`, `rules.ts`, `InputController.ts`, `Playfield.ts`),
matriz de multitoque (`tests/unit/multitoque-matriz.test.ts`, `tools/qa/robo-matriz-multitoque.cjs`), gerador 5.1/5.2
(`generate.ts`, `motor.ts`, `analyzer.ts`), visual (`Playfield.ts`, `fire.ts`, `glfx.ts`, `tokens.ts`, `hub.css`,
`motion.css`), configurações e tela cheia (`Settings.tsx`, `store.ts`, `nav.ts`, `Home.tsx`, `Results.tsx`), sons
(`sfx.ts`), análise do vídeo (`docs/reference-analysis/video-comparativo-duality.md` e a tabela em
`docs/reference-analysis/dados/`).

## 9–10. Testes e resultados (antes → depois)

| Teste | Antes | Depois |
|---|---|---|
| Robô que toca sem parar nas 3 pistas, jogo de verdade (Normal e Extremo) | comia teclas | perde no 1º toque fora da tecla, 0 teclas comidas |
| Idem na sessão, charts gerados (3 níveis) | — | encerra; ≤2 acertos; sem o erro que encerra, nunca chega ao ×2 |
| Toques aleatórios (400 por nível) acertando tecla longe | possível | 0 |
| Matriz de multitoque, sessão (28 casos × 3 níveis) | 17 testes antigos assumiam as regras frouxas | 28/28 sem erro |
| Matriz no jogo de verdade, toques nativos (75 notas, 100 julgamentos × 3 níveis) | — | 100% PERFEITO+, 0 erros |
| Jogador humano simulado (8 perfis × 5 músicas × 3 níveis, jitter até 70 ms) | sem erro falso | sem erro falso (com as regras estritas) |
| Testes de unidade | 178 | 223, todos passando |

**Nuvem:** as 33 músicas foram reprocessadas com o gerador 5.2 e o motor 1.3 e conferidas lendo de volta (33
GRAVADO, 0 falhas). O processamento automático de 30 em 30 minutos já está disparando sozinho no GitHub.

## 11. Métricas temporais

- **Sincronia do motor (faixas sintéticas com gabarito):** 100% das teclas no instante verdadeiro; erro médio
  0,4–0,7 ms; p95 ≤ 1,4 ms (graves: p95 9,4 → 0,6 ms com a grade). Limite do teste: p95 < 5 ms.
- **Contra o chart profissional (Duality, vídeo):** desvio mediano dos pares 18–26 ms → 13 ms (≈ o erro da medida
  de um vídeo a 30 quadros/s).
- **Coincidência com as 8 referências (F1 de tempo, Extremo, média):** 0,553 → 0,553 (as mudanças de duplas não
  custaram tempo). A referência coincide 72% com eventos das faixas separadas (±30 ms).
- **Limite:** o vídeo comparativo tem uma trilha só (a da referência); o lado do HIQUESTAR foi gravado à parte,
  então a sincronia do nosso lado não pode ser medida contra esse áudio.

## 12. Multitoque

Os 22 casos da diretiva estão cobertos (sessão e jogo de verdade), mais nota longa com seta, curva, eventos a
30 ms, cancelamento, perda de foco e volta à tela. Defeitos reais achados e corrigidos pela matriz: dedo perto da
divisa pegava a tecla da pista errada numa dupla; dois dedos armavam a mesma seta; e dois defeitos do próprio
robô de teste (dedo preso entre partidas; eventos enviados um a um, atrasados).

## 13. Desempenho

Fogo de partículas: 32 ms → ~5 ms por quadro no pior caso, **sem GPU** (desenho na CPU); com GPU o custo é bem
menor. Pacote: 680 KB (205 KB comprimido). **Não medido:** quadros por segundo em celular físico e memória.

## 14. Problemas restantes

1. Duplas no metal e no pop ainda abaixo da referência (27% e 16–19% contra 43–51%): o refrão gerado põe uma
   nota a cada colcheia e não sobra polegar para a dupla.
2. Notas longas em acordes sustentados (abertura de Duality) não reproduzidas: a sustentação da guitarra
   distorcida não é detectada; a regra "longa primeiro" piorou 6 de 8 músicas e foi descartada.
3. Estilo: certo em 9 de 11 músicas da nuvem (os dois mais prováveis); erra Mama (Latina) e Descer (Reggae).
4. iPhone: tela cheia só com o jogo instalado na tela de início (o Safari não deixa fora disso).

## 15. Limites da validação

Sem celular físico (toque, latência de áudio real, FPS); sem ouvir os sons (conferidos por medida: volume,
duração, espectro); referência de duplas/estilos com 8 músicas.

## 16. Próximos passos

Afinar o refrão (menos instantes, mais duplas) medindo contra as referências; medir sustentação na faixa
"outros" com um detector melhor; teste em aparelhos reais (Android e iPhone) com gravação de tela + áudio.

## Notas (0–10)

| Área | Nota | Evidência |
|---|---|---|
| Análise musical | 6 | F1 0,55 com charts profissionais; estilo 9/11; sustentação de guitarra fraca |
| Sincronização | 8 | grade a 13 ms do chart profissional; banco sintético p95 ≤ 1,4 ms; falta medida em aparelho |
| Qualidade dos charts | 6 | duplas pelo estilo, setas de refrão; ainda mais "chapado" que a referência |
| Sustentações | 5 | longas pela duração medida quando detectada; abertura de Duality não reproduzida |
| Arrastes | 7 | gesto real exigido; duplas de setas; matriz 100% |
| Julgamento | 8 | janelas fixas em ms, antitrapaça testada na sessão e no jogo |
| Multitoque | 8 | 22 casos na sessão e com toques nativos; sem aparelho físico |
| Desempenho | 7 | fogo 6× mais barato; sem FPS de aparelho |
| Direção de arte | 6 | blocos 3D de vidro, menus de vidro; ainda abaixo do acabamento da referência |
| Efeitos visuais | 6 | fogo de partículas nas bordas, brilho com teto, chamada ×N |
| Efeitos sonoros | 6 | todos os momentos com som sintetizado; não ouvidos por mim |
| Experiência geral | 6,5 | jogo justo e confiável no toque; falta a riqueza de chart da referência |
