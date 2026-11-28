# Relatório de QA e entrega (etapa C + parte da D)

Data: 28/11/2026. Ambiente: Windows 11, Ryzen 5 4600G (vídeo integrado), Edge e painel de navegador do app.

## Testes automatizados

| Conjunto | Ferramenta | Resultado |
|---|---|---|
| Motor: tempo/BPM/offset, charts, validação, janelas, julgamento, sequência, multiplicador, pontuação, graus, swipe (gesto e ângulos), toque, multitoque, hold, hold curvo, hold com swipe, pausa/retomada, fases, fim, determinismo | Vitest | ✔ |
| Progressão (recordes, estrelas, XP/nível, desbloqueios, conquistas, tentativas abandonadas) e armazenamento (memória, IndexedDB, falha de armazenamento) | Vitest + fake-indexeddb | ✔ |
| Todos os 12 charts publicados: válidos, 5 notas de fase, jogados até o fim pelo jogador automático = pontuação máxima exata | Vitest | ✔ |
| **Total unitário** | | **70/70** |
| Fluxo crítico: abrir app → onboarding com nome → coleção (busca) → música → jogar → pausar/retomar → concluir → resultado real → recarregar e conferir persistência → perfil → ajustes | Playwright + Edge | ✔ (celular 412×915 e 360×640) |
| Entrada real: toques, holds, holds curvos, swipes e holds com swipe disparados como `PointerEvent` no canvas no tempo das notas | Playwright + Edge | ✔ 47/47 PERFEITO+, desvio médio −0,08 ms e −0,16 ms |
| Falha de rede no áudio → erro → tentar de novo → pronto | Playwright | ✔ |
| Busca sem resultado (estado vazio) e catálogo indisponível (HTTP 503) | Playwright | ✔ |
| **Total de interface** | | **8/8** (4 testes × 2 tamanhos) |
| Tipos (app só navegador; testes com Node) | tsc | ✔ sem erros |
| Build de produção | Vite | ✔ JS 334 KB (106 KB gzip), CSS 29 KB, fontes 47 KB |
| Áudio (níveis, primeiro som pós-MP3, alinhamento) | `tools/music/analyze.py` | ✔ pico −0,4 a −0,6 dBFS, sem clipping, primeiro som a ≤0,3 ms do esperado |

## Medições de desempenho

| Medida | Valor | Observação |
|---|---|---|
| Tempo de CPU por quadro (desenho), Extremo de Neon Carioca, canvas 750×1624 | média 0,27 ms, p95 0,6 ms, pior 6,8 ms (1º quadro) | `GameController.benchmark` neste PC; orçamento de 60 FPS = 16,7 ms |
| FPS real em celular | **não medido** | O painel do navegador estava oculto (o navegador congela o `requestAnimationFrame`) e não há aparelho físico conectado. Medir num Android/iPhone real é o próximo passo |
| Latência de entrada | carimbo do próprio evento (não depende do quadro) | Testado com eventos sintéticos: desvio < 1 ms |
| Carregamento | chart + MP3 de 1,4–2,9 MB, decodificação antes de começar | Sem medição em rede móvel |

## Verificação visual (painel do navegador, 375×812)

Conferidas lado a lado com as referências: tocar para começar, partida (perspectiva, notas, holds, holds
curvos, swipes, zona de acerto, pista acesa, PERFEITO+ com clarão, placar com arco e multiplicador, fundo que
acende), troca de fase (nota de fase, faixa "FASE 2", onda), resultado (capa com anel, estrelas, contagem,
novo recorde, selo), início, coleção, música, ajustes. Corrigidos durante a verificação: placar sobre o painel
da pré-partida, texto quebrando linha, disco do resultado achatado (flex), título e artista na mesma linha na
coleção, proporção da nota e tamanho do texto de julgamento.

## Diferenças entre referência e implementação

| Referência | Pulso | Motivo |
|---|---|---|
| Marca, logotipo, nome, medalhas e capas do Beatstar | Marca "Pulso", ícones, capas e selos próprios | Ativos protegidos (prompt, seção 0) |
| Músicas comerciais licenciadas | 4 faixas originais geradas pelo projeto | Sem licença; prompt proíbe |
| Textos em inglês | Português do Brasil | Requisito |
| Pista com reflexos 3D, partículas por música e cenários 3D | Pista 2D em perspectiva com gradientes, partículas simples e raios | Canvas 2D leve para celular; 3D completo fica para depois |
| Disco do placar claro no começo (vídeos 02/03) | Sempre escuro | Legibilidade; divergência entre vídeos |
| Painel "FRIENDS SCORE" na pré-partida | Painel "SEU RECORDE" | Sem servidor/amigos |
| Caixas, wishlist, moedas, loja, ranking, amigos, eventos | Não implementados; "em breve" desabilitado | Exigem servidor e decisão do dono |
| Janelas e escala de pontuação | Mesmas frações e pontos do APK; máximo 50k/75k/100k | Ver `gameplay-spec.md` |
| Rebobinar ao errar no primeiro jogo (`RewindOnMissBehaviour`) | Tutorial com dicas, sem rebobinar | Próximo passo |
| Calibração por modelo de aparelho | Calibração manual por metrônomo + `outputLatency` | Navegador não expõe o modelo de forma confiável |

## Critérios de aceitação (prompt, seção 16)

| # | Critério | Situação |
|---|---|---|
| 1 | Telas com navegação real | ✔ |
| 2 | Controles visíveis com comportamento definido | ✔ (áreas futuras desabilitadas e marcadas) |
| 3 | Faixa toca sincronizada | ✔ relógio de áudio + correção do decodificador; validado por eventos sintéticos |
| 4 | Toque, hold e swipe conforme o chart | ✔ (unitário + entrada real) |
| 5 | Pontuação e combo pela engine | ✔ |
| 6 | Pausar/retomar sem dessincronizar | ✔ testado (unitário e interface) |
| 7 | Resultado com dados reais | ✔ |
| 8 | Recordes persistem após recarregar | ✔ testado |
| 9 | Loading, erro, vazio, offline | ✔ (offline: aviso + service worker; não testado em aparelho sem rede) |
| 10 | Mais de uma dimensão de tela | ✔ 412×915, 360×640, 375×812 |
| 11 | Sem erros críticos no console | ✔ (o teste de interface falha se houver erro) |
| 12 | Testes principais passam | ✔ 70 + 8 |
| 13 | Sem áudio/ativos sem autorização | ✔ |
| 14 | Diferenças documentadas | ✔ (esta seção) |

## Limitações conhecidas

- **Sem backend**: sem conta, sincronização, ranking, amigos, eventos ou validação de pontuação no servidor. Os
  dados locais podem ser alterados por quem tiver acesso ao aparelho.
- **FPS e latência não medidos em celular real.** Precisa de teste em Android médio e iPhone, com fone com fio
  e Bluetooth.
- Música em MP3: alguns navegadores podem divergir no atraso do decodificador; a correção automática cobre ±120 ms.
- O modo "Liberar tudo (demonstração)" existe para avaliação e deve sair (ou ficar só em desenvolvimento) antes
  de publicar.
- Recarregamento a quente do Vite durante uma partida em desenvolvimento zera o estado em memória (não afeta
  produção).

## Próximos passos sugeridos

1. Testar em aparelhos reais (FPS, latência, Bluetooth) e ajustar a qualidade gráfica de forma adaptativa.
2. Escolher backend (conta, sincronização e validação de pontuação reexecutando `GameSession` no servidor).
3. Editor visual de charts (marcar batidas, posicionar notas, testar em reprodução) para músicas licenciadas.
4. Ranking, amigos e eventos depois do backend; loja só com decisão do dono e provedor de pagamento.
5. Rebobinar ao errar no tutorial; aviso de toques adiantados durante a partida.
6. Empacotar como app (Capacitor) se o alvo for loja.
