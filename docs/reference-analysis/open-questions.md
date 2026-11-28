# Dúvidas abertas e evidência insuficiente

Pontos que as referências **não** mostram. Para cada um: o que foi decidido provisoriamente no Pulso e se
depende do usuário. Nada aqui foi apresentado como comportamento do jogo original.

## Gameplay

| # | Dúvida | Evidência | Decisão provisória [D] | Precisa do usuário? |
|---|---|---|---|---|
| 1 | Como é o feedback de erro (MISS)? | Nenhum erro nos vídeos | Célula vermelha breve, texto "ERROU", sequência zera, multiplicador volta a ×1, leve tremor | Não |
| 2 | Janelas de tempo (ms) de cada categoria | Impossível medir por vídeo | Valores próprios em `docs/gameplay-spec.md`, configuráveis por dificuldade | Não |
| 3 | Quanto vale cada categoria | Só totais (98.217 com 566/55/0) | PERFEITO+ 100%, PERFEITO 80%, ÓTIMO 40% do valor da nota; consistente com os totais vistos | Não |
| 4 | Errar perde a partida ("fail")? | Nenhuma falha mostrada | Não há falha: a música vai até o fim (melhor para jogo casual). Configurável | Talvez |
| 5 | Significado do arco no ×5 | Continua enchendo | Mostra o progresso da música no ×5 | Não |
| 6 | Os toques de "Tap to start" pontuam? | Placar fica em 0 | Não pontuam; servem só para iniciar | Não |
| 7 | Gesto exato no fim do hold com seta | Só a seta é vista | Soltar deslizando na direção dentro da janela; soltar sem deslizar conta ÓTIMO | Não |
| 8 | O halo do placar pulsa na batida ou no acerto? | Parece seguir a música | Pulsa na batida (BPM do chart) | Não |
| 9 | Por que o disco do placar é claro em 02/03 e escuro em 01? | Diverge | Escuro sempre; o fundo acende ao chegar a ×4 (comportamento dos vídeos mais recentes) | Não |
| 10 | Menu de pausa | Botão sem menu visível | Continuar (com contagem 3-2-1), Recomeçar, Sair (com confirmação), volumes rápidos | Não |
| 11 | Calibração de latência | Não mostrada | Tela de calibração por toque + ajuste manual em ms | Não |

## Produto

| # | Dúvida | Decisão provisória [D] | Precisa do usuário? |
|---|---|---|---|
| 12 | Conta, login e sincronização entre aparelhos | Perfil local primeiro; arquitetura pronta para servidor (`docs/architecture.md`) | **Sim**: escolher provedor (ex.: Supabase) e criar o projeto |
| 13 | Ranking global e amigos | Não simulado. Fica marcado "em breve" até existir servidor | **Sim** |
| 14 | Loja, moedas pagas, caixas pagas | **Não implementado** (o prompt proíbe sem decisão do dono) | **Sim** |
| 15 | Eventos temporários | Estrutura de dados prevista; sem eventos reais | Sim, para conteúdo |
| 16 | Catálogo de músicas definitivo | 4 faixas originais de teste | **Sim**: licenças/arquivos de verdade |
| 17 | Nome e marca "Pulso" | Provisório | **Sim** |
| 18 | Alvo final: PWA, loja de apps ou ambos | PWA instalável; código pronto para empacotar (Capacitor) depois | Sim |
| 19 | Orientação | Retrato (todas as referências) | Não |

## Divergências entre referências

- Placar: disco claro no início (02, 03) × escuro sempre (01). Priorizei 02/03 para o fundo que acende, mas
  mantive o disco escuro por legibilidade.
- Cor do acerto: verde (01, imagem 2) × magenta (02, 03). Conclusão: varia por música. No Pulso cada tema define a sua.
- Julgamento fino (01) × negrito (02, 03). Os vídeos 02/03 parecem versão mais nova; usei negrito.

## Atualização após a análise do APK (28/11/2026)

| # | Situação |
|---|---|
| 2 | **Resolvido em parte**: as janelas do original são frações da área-alvo (0,2 / 0,3 / 1,0) [APK]. O Pulso usa essas frações com limites em ms (`docs/gameplay-spec.md`). |
| 3 | **Resolvido**: 250 / 200 / 100 / 0 pontos [APK]. |
| 1 | Continua aberto no visual (nenhum erro nos vídeos). Regra: o original reduz a sequência por nível (`ReduceStreak`) [APK, nomes]; o Pulso faz o mesmo por padrão. |
| 5 | **Resolvido**: no último marco a barra fica cheia (`ShowStreakAsFull`) [APK]; antes disso mostra o progresso até o próximo marco. |
| 7 | Continua aberto: existe o tipo `HoldFlick` [APK], mas a regra de soltar sem deslizar não aparece; mantida a decisão (ÓTIMO). |
| 11 | **Confirmado**: o original tem calibração manual com metrônomo e ajuste por aparelho [APK]. |
| Novo | Pontuação máxima por dificuldade diverge: APK de 2025 usa 100k/150k/200k; vídeos e perfil indicam 50k/75k/100k. Adotado 50k/75k/100k. |
