# Design system

Fonte única: `src/design/tokens.ts` (usado pelo Canvas) e `src/design/tokens.css` (mesmos valores em CSS
variables). Componentes em `src/ui/components.tsx`; estilos em `src/styles/app.css`.

## Tokens

| Grupo | Exemplos |
|---|---|
| Cor | `--c-bg` #07080c, `--c-surface` #141822, `--c-text` #f4f6fb, `--c-brand` #a855f7, `--c-brand-2` #22d3ee, `--c-success`, `--c-danger`, `--c-star`; dificuldades `--c-normal` azul, `--c-hard` laranja, `--c-extreme` vermelho |
| Tipografia | Outfit (variável, OFL); pesos 300/400/500/700/800; escala 12–64 px; espaçamento de letras largo (0,12 / 0,28 / 0,42 em) para títulos |
| Espaço | 4, 8, 12, 16, 20, 24, 32, 40, 56 px |
| Raio | 8, 12, 16, 24 px, pílula |
| Sombra e brilho | `--shadow-1..3`, `--glow-brand`, `--focus-ring` |
| Toque | mínimo 48 px, confortável 56 px |
| Movimento | 120 / 220 / 420 ms; curvas `ease-out`, `ease-in-out`, `spring`; tudo vira 1 ms com movimento reduzido |
| Camadas | base 0, HUD 10, sobreposição 20, painel 30, modal 40, aviso 50 |
| Campo de jogo | `field` em tokens.ts: posições do placar, texto, pista e zona de acerto, câmera, tamanho da nota |

Cada música traz o próprio tema (`theme` no catálogo): `bg`, `bg2`, `accent`, `hit` (pista acesa e PERFEITO+),
`bar` (barra da nota), `glow`.

## Como criar uma tela nova

1. Componente em `src/screens/`, raiz `<main className="screen">`.
2. Cabeçalho com `<ScreenHeader title="…" onBack={() => back()} />` (título em caixa alta espaçada).
3. Seções com `<h2 className="section-title">` e cartões `.card`; listas no padrão `.song-row` ou `.history`.
4. Ações com `<Button>` (`primary` para a principal, `secondary`/`ghost` para as outras) e `<IconButton>`
   com `label` (acessível).
5. Estados obrigatórios: carregando (`<Spinner>`), vazio (`<EmptyState>`), erro (EmptyState com ação), offline
   (`.banner`). Recurso não pronto: `<SoonChip>` (desabilitado, "em breve"), nunca botão falso.
6. Registrar a rota em `src/app/nav.ts` e em `App.tsx`.
7. Não usar cores, raios ou durações soltos: só variáveis.

## Componentes

`Button` (normal, pressionado, foco, desabilitado, carregando), `IconButton`, `ScreenHeader`, `Stars`,
`DifficultyBadge`, `MedalBadge`, `Toggle` (role switch), `Slider`, `Sheet`, `ConfirmDialog` (alertdialog),
`EmptyState`, `ProgressBar` (role progressbar), `Spinner`, `SoonChip`, `ToastHost`.
