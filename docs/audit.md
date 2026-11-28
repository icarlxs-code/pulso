# Relatório de auditoria (Fase 1)

Data: 28/11/2026.

## 1. Repositório e stack encontrados

Não existia repositório deste jogo:

- Área de Trabalho: nenhuma pasta de jogo musical. Repositórios git encontrados são de outros projetos
  (`canal-biblico`, `lembra-app`, `jogo-luta`, `JG_Garcia_Documentario/filme`, `jg sistema/jggarcia`).
- GitHub (conta autenticada no `gh`): 16 repositórios, nenhum de jogo musical.

Conforme o item 1.7 do PROMPT MESTRE (projeto vazio), foi criado `Desktop\pulso`, com git local na branch
`main` e trabalho na branch `feat/vertical-slice`. **Nada foi publicado no GitHub** (é ação externa e depende do usuário).

## 2. Recursos disponíveis no ambiente

| Recurso | Situação |
|---|---|
| Sistema | Windows 11 Pro, Ryzen 5 4600G, 16 GB RAM, 43 GB livres no SSD |
| Node / npm | 24.22 / 11.19 |
| Python | 3.13 com numpy, scipy, Pillow, OpenCV, librosa |
| ffmpeg / ffprobe | 9.0.2 |
| Navegadores | Edge e Chrome instalados (usados pelos testes de interface, sem baixar navegadores) |
| Painel de navegador do app | Disponível para verificação visual |
| Git / GitHub CLI | 2.56 / autenticado |
| Banco de dados / backend / deploy | **Nenhum configurado** |
| Variáveis de ambiente e segredos | Nenhum necessário nesta etapa |

## 3. Arquitetura recomendada

PWA mobile em retrato, porque o alvo das referências é celular e não há stack anterior a preservar:

- **Vite + TypeScript estrito + React 18**, mantendo o mesmo ecossistema dos outros projetos do usuário (React/TS).
- **Campo de jogo em Canvas 2D** próprio (sem React por quadro): projeção de perspectiva medida nos vídeos,
  sprites pré-renderizados, objetos reaproveitados (pooling).
- **Motor de jogo puro** (`src/game/engine`): tempo musical, chart, julgamento, pontuação, sessão. Sem DOM,
  sem áudio, determinístico e testado.
- **Áudio com Web Audio API**: buffer decodificado antes de começar, relógio do `AudioContext` mapeado para
  `performance.now()`, compensação de latência de saída e calibração por aparelho.
- **Entrada por Pointer Events** com `touch-action: none`, multitoque, gestos (toque, hold, hold curvo, swipe
  em 8 direções) e teclado para desktop.
- **Persistência local em IndexedDB** atrás de repositórios com interface, para trocar por um servidor sem
  mexer nas regras do jogo.
- **Testes**: Vitest (motor, regras, persistência) e Playwright com o Edge instalado (fluxo completo).
- **Músicas**: faixas originais compostas e renderizadas por script Python do próprio projeto (licença
  própria). Charts gerados a partir dos eventos musicais reais e validados.

## 4. Riscos técnicos e dependências

| Risco | Mitigação |
|---|---|
| Latência de áudio variável (Bluetooth chega a 200+ ms) | `outputLatency` do navegador + calibração por toque + ajuste manual |
| Decodificadores de MP3 inserem atraso inicial diferente por navegador | Detecção automática do início do som no buffer decodificado |
| Navegador bloqueia áudio sem gesto | O `AudioContext` é criado/retomado no toque de "Tocar para começar" |
| Celular suspende a aba (troca de app, tela bloqueada) | Pausa automática em `visibilitychange`/`pagehide`/`blur` |
| Desempenho em aparelhos fracos | Sprites em cache, sem alocação por quadro, qualidade adaptativa |
| Validação server-side de pontuação | **Impossível sem backend**. Regras isoladas para rodar também no servidor depois |
| Sem músicas licenciadas | Faixas originais; catálogo real depende de licenças do dono |

## 5. Plano por etapas

1. **A, Descoberta**: análise dos vídeos (`docs/reference-analysis/`) ✔
2. **B, Fundação**: tokens, navegação, componentes base, motor, áudio, entrada, persistência
3. **C, Vertical slice**: seleção → carregamento → Tocar para começar → partida → julgamento → pontuação →
   resultado → recorde salvo
4. **D, Produto**: catálogo/coleção, progressão por estrelas, perfil, configurações, calibração, tutorial
5. **E, Polimento**: animações, efeitos, acessibilidade, desempenho
6. **F, Entrega**: documentação, testes, build, limitações

## 6. Primeira entrega vertical

Uma música original completa, com as três dificuldades, jogável do início ao fim: toque, hold, hold curvo,
hold com swipe final, swipe em 8 direções, notas duplas, notas de fase, multiplicador ×1–×5, tela de resultado
com dados reais e recorde persistido.
