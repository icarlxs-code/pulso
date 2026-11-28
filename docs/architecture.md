# Arquitetura

```mermaid
flowchart TB
  subgraph UI["Interface (React)"]
    Screens["screens/*<br/>telas"] --> Nav["app/nav.ts<br/>pilha de telas + voltar"]
    Screens --> Store["app/store.ts<br/>estado global"]
    Screens --> UIKit["ui/*<br/>componentes + ícones"]
  end
  subgraph Game["Partida"]
    GC["GameController"] --> Audio["audio/AudioEngine<br/>Web Audio + relógio"]
    GC --> Input["input/InputController<br/>ponteiro, gestos, teclado"]
    GC --> Render["render/Playfield<br/>Canvas 2D"]
    GC --> Session
  end
  subgraph Engine["Motor puro (testado)"]
    Session["engine/session"] --> Rules["rules · scoring · timing · chart · gesture"]
  end
  subgraph Data["Dados"]
    Catalog["data/catalog<br/>músicas e charts"]
    Prog["data/progression<br/>recordes, XP, desbloqueios"]
    Storage["data/storage<br/>IndexedDB / memória"]
  end
  Screens --> GC
  Store --> Prog --> Storage
  GC --> Catalog
  Tools["tools/music (Python)<br/>composição, áudio, charts"] -.gera.-> Catalog
```

## Princípios

- **Motor independente da interface.** `src/game/engine` não usa DOM, áudio nem React. Recebe tempo musical e
  ações e devolve eventos. É determinístico: a mesma entrada dá sempre o mesmo resultado (testado).
- **Tempo vem do áudio.** O instante musical é o relógio do `AudioContext` mapeado para `performance.now()`
  (`getOutputTimestamp`), menos a calibração do jogador. Toques usam o carimbo de tempo do próprio evento.
- **Nada por quadro no React.** O canvas é desenhado num laço próprio; o React só cuida de sobreposições.
- **Dados atrás de interfaces.** `Storage` (IndexedDB hoje) e `catalog` (arquivos estáticos hoje) podem virar
  servidor sem mudar regras nem telas.

## Pastas

| Pasta | Conteúdo |
|---|---|
| `src/game/engine` | tipos, tempo musical, charts e validação, regras, pontuação, gestos, sessão, jogador automático |
| `src/game/audio` | `AudioEngine`: carga e decodificação, relógio, volumes, efeitos, metrônomo |
| `src/game/input` | `InputController`: Pointer Events, multitoque, reconhecimento de swipe, teclado |
| `src/game/render` | `Playfield` (desenho) e `sprites` (notas, setas e textos pré-renderizados) |
| `src/game/GameController.ts` | ciclo de vida da partida |
| `src/data` | catálogo, modelo persistido (com versão de esquema e migrações), progressão, armazenamento |
| `src/app` | estado global, navegação, raiz do app |
| `src/screens` | telas |
| `src/ui` | componentes base, ícones, avisos |
| `src/design` | tokens (TS + CSS) |
| `tools/music` | geração das músicas, charts, capas e validação |
| `tests/unit`, `tests/e2e` | Vitest e Playwright |

## Backend proposto (não implementado)

Não existe backend no ambiente. A proposta mantém as regras do jogo fora do fornecedor:

1. **Contas**: autenticação por provedor gerenciado (ex.: Supabase Auth ou Firebase Auth), sem senha no app.
2. **Tabelas**: `users`, `profiles`, `songs`, `charts` (versionados), `attempts`, `records`, `achievements`,
   `friends`, `leaderboards` (índice por música + dificuldade + pontuação), `events`, `rewards`.
3. **Validação no servidor**: o cliente envia a lista de ações com tempos (`pointerDown/flick/pointerUp`) e a
   versão do chart; o servidor reexecuta `GameSession` (o mesmo código TypeScript, sem DOM) e só grava o
   resultado recalculado. Isso impede pontuação inventada no cliente.
4. **Regras de acesso**: cada usuário só escreve as próprias tentativas; recordes e moedas só pelo servidor.
5. **Ranking**: consulta paginada por música/dificuldade; ranking de amigos por lista de amigos.
6. **Sincronização**: o IndexedDB vira cache; conflitos resolvidos por "maior recorde vence".

Decisão pendente do dono: escolher o provedor e criar o projeto (credenciais nunca no repositório).
