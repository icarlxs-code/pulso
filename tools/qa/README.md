# Testes de qualidade com o jogo de verdade

- `robo-matriz-multitoque.cjs`: joga, com toques nativos do navegador (vários dedos), um chart sintético com as
  combinações da matriz de multitoque (longa→longa, duas longas, longa→arrastar, arrastos opostos e iguais em
  pistas vizinhas, três ações juntas, semicolcheias alternando, um dedo segurando enquanto outro toca ou arrasta,
  dois segurando e um terceiro tocando, soltar em ordens diferentes, diagonais, direção trocando rápido, longa com
  seta, longa em curva). Resultado de 30/11/2026: 75 notas (100 julgamentos) com PERFEITO+ nas três
  dificuldades, nenhum erro, nenhum toque fora da tecla.
- Os casos de pausa, perda de foco e cancelamento estão em `tests/unit/multitoque-matriz.test.ts` (sessão).
