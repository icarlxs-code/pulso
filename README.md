# Pulso

Jogo musical de ritmo para celular (PWA): três pistas em perspectiva, toques, holds (inclusive curvos),
swipes em 8 direções, notas de fase, sequência com multiplicador, estrelas e selos, progressão salva no
aparelho. Inspirado na experiência observável do Beatstar, com código, marca, arte e músicas próprios.

## Rodar

```bash
npm install
npm run dev          # http://localhost:5180 (também na rede local, para testar no celular)
```

No celular (mesma rede Wi-Fi): abrir `http://<IP-do-PC>:5180`. Para instalar como app, use a versão de
produção (`npm run build && npm run preview`) e "Adicionar à tela inicial".

Controles no computador: teclas A/S/D (ou J/K/L) para as pistas; setas para swipes; Q/E/Z/C para diagonais.

## Testes

```bash
npm test             # 70 testes do motor, progressão, armazenamento e de todos os charts publicados
npm run test:ui      # Playwright no Edge instalado: fluxo completo, falhas, entrada real por toque
npm run typecheck
python -I tools/music/analyze.py   # valida áudio e alinhamento das notas
```

## Conteúdo musical

```bash
python -I tools/music/build_all.py   # regenera músicas, charts, capas e catálogo (requer numpy, scipy, Pillow, ffmpeg)
```

## Build

```bash
npm run build        # dist/ estático (pode ir para qualquer hospedagem de arquivos)
```

## Documentação

- `docs/reference-analysis/`: engenharia reversa (vídeos, telas, interações, medidas, dúvidas, APK)
- `docs/audit.md`: auditoria inicial e plano
- `docs/gameplay-spec.md`: regras e valores do jogo, com a origem de cada um
- `docs/architecture.md`: módulos e backend proposto
- `docs/design-system.md`: tokens e como criar telas
- `docs/sync-engine.md`: motor de sincronização (relógio do áudio, calibração, análise musical, medições, auditoria e versões)
- `docs/audio-and-charts.md`: áudio, sincronia, formato e pipeline de charts
- `docs/flows.md`: diagramas de fluxo
- `docs/qa-report.md`: testes, medições, diferenças para a referência, limitações e próximos passos
- `docs/auditoria-motor-musical.md`: motor de interpretação musical (faixas, voz, decisão aprendida, toque, sincronia, editor)
- `docs/qualidade/relatorio-motor.md`: qualidade dos charts medida contra charts profissionais, por música
- `tools/engine/`: motor de análise por faixas (Python) e treino do motor de decisão
