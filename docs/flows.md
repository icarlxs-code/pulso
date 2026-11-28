# Fluxos de usuário

## Primeiro acesso e usuário recorrente

```mermaid
flowchart LR
  A[Abrir app] --> S[Abertura: carrega dados e catálogo]
  S -->|perfil sem onboarding| O[Onboarding: tocar, segurar, deslizar + nome]
  S -->|já onboarded| H[Início]
  O -->|Jogar o aprendizado| G[Partida: Primeiro Pulso Normal com dicas]
  O -->|Ir para o início / Pular| H
  G --> R[Resultado] --> M[Música] --> H
```

## Iniciar música, música bloqueada e música indisponível

```mermaid
flowchart TD
  C[Coleção] --> M{Música liberada?}
  M -->|não| L[Detalhe mostra "Junte N ★"; Jogar desabilitado]
  M -->|sim| D{Dificuldade liberada?}
  D -->|não| L2[Aviso "Faça 3★ no ..."; Jogar desabilitado]
  D -->|sim| P[Jogar] --> LD[Carregando chart e áudio]
  LD -->|ok| T[Toque para começar]
  LD -->|chart inválido / sem rede / decodificação| E[Erro com "Tentar de novo" e "Voltar"]
  E -->|tentar| LD
  X[Rota para música removida do catálogo] --> U[Música indisponível + Voltar]
```

## Partida: pausa, abandono, conclusão e replay

```mermaid
stateDiagram-v2
  [*] --> Carregando
  Carregando --> Pronto: chart + áudio prontos
  Carregando --> Erro: falha
  Erro --> Carregando: tentar de novo
  Pronto --> Jogando: toque na tela
  Jogando --> Pausado: botão pausa / voltar do sistema / app em segundo plano / perda de foco
  Pausado --> Contagem: Continuar
  Contagem --> Jogando: 3-2-1
  Pausado --> Pronto: Recomeçar
  Pausado --> ConfirmarSaida: Sair
  ConfirmarSaida --> Pausado: Continuar jogando
  ConfirmarSaida --> [*]: Sair (tentativa abandonada salva)
  Jogando --> Finalizando: todas as notas resolvidas
  Finalizando --> Resultado: transição MÚSICA COMPLETA (~2,3 s)
  Resultado --> Pronto: Repetir
  Resultado --> [*]: Continuar
```

## Desbloqueio

```mermaid
flowchart LR
  R[Resultado salvo] --> S[Estrelas totais recalculadas]
  S --> U1{Atingiu o requisito de uma música?} -->|sim| N1[Recompensa: nova música liberada]
  S --> U2{3★ na dificuldade anterior?} -->|sim| N2[Recompensa: dificuldade liberada]
  R --> A{Conquista nova?} -->|sim| N3[Recompensa: conquista]
```

## Evento, convite de amigo e compra

Não implementados (dependem de servidor e de decisão do dono). Na interface aparecem apenas como
"em breve", desabilitados, sem simular sucesso. Fluxo previsto quando existir backend:

```mermaid
flowchart LR
  F[Amigos] --> B[Buscar por tag] --> I[Convidar] --> AC{Aceito?} -->|sim| RK[Ranking de amigos]
  AC -->|não/expirou| F
  LJ[Loja sandbox] --> CF[Confirmar preço e conteúdo] --> PG{Pagamento}
  PG -->|cancelado/falha| LJ
  PG -->|aprovado no servidor| EN[Entrega validada no servidor]
```
