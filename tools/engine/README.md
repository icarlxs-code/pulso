# Motor de interpretação musical (análise fora da partida)

Separa a música em faixas, analisa cada uma e gera os charts com o mesmo gerador do jogo. Visão geral e
decisões: `docs/auditoria-motor-musical.md`. Qualidade medida: `docs/qualidade/relatorio-motor.md`.

## Instalar

```bash
sudo apt-get install ffmpeg                # ou o FFmpeg do sistema
pip install -r tools/engine/requirements.txt
# separação Demucs (recomendada; sem ela o motor usa MDX-Net em ONNX, baixado sozinho do GitHub):
pip install torch --index-url https://download.pytorch.org/whl/cpu && pip install demucs==4.0.1
npm ci                                     # o gerador de charts é o do jogo (TypeScript, empacotado com rolldown)
```

## Usar

```bash
cd tools/engine
# uma música: grava charts.json, analise.json (editor) e analise-motor.json na pasta de saída
python -m motor analisar ../../minha-musica.mp3 --saida /tmp/saida --id minha-musica [--separador auto|demucs|mdx]

# músicas da nuvem cujos charts não vieram do motor: só SIMULA, a menos que se passe --gravar
python -m motor nuvem --limite 5
python -m motor nuvem --limite 5 --gravar
```

As faixas separadas ficam em cache (`~/.cache/pulso-motor`, ou `MOTOR_CACHE`), então uma música é separada uma
vez só. Os modelos ficam em `MOTOR_MODELOS`.

## Qualidade e treino do motor de decisão

```bash
# métricas de um chart contra teclas de referência (tools/reference-video gera o ref_notes.json)
python qualidade.py --ref ref_notes.json --chart /tmp/saida/charts.json --motor /tmp/saida/analise.json

# treina os pesos com várias músicas e valida deixando uma de fora
npx rolldown tools/engine/caracteristicas.ts --platform node --format esm -o tools/engine/.build/caracteristicas.mjs
python aprender.py --musicas A:audio.mp4:A_notes.json:A/analise-motor.json ... --saida pesos.json --validar /tmp/val
```

Os pesos aprovados vão para `src/analysis/pesos.ts`. Quando o resultado do gerador mudar, suba
`GENERATOR_VERSION` em `src/analysis/version.ts`: os charts antigos são refeitos no aparelho, e os do motor
(`+motor`) e os corrigidos à mão (`+editado`) nunca são trocados.

## Arquivos

- `motor/audio.py`: decodificação (FFmpeg) e impressão digital do arquivo.
- `motor/separar.py`: Demucs ou MDX-Net (ONNX).
- `motor/analise.py`: voz (sílabas, vogais sustentadas, melismas, pausas), bateria (bumbo, caixa, chimbal,
  prato, viradas), baixo, outros (notas, riffs/arpejos, efeitos).
- `motor/nuvem.py`: processamento das músicas do Supabase.
- `gerar.ts`: junta a análise da mistura com a das faixas e gera os 3 charts.
- `qualidade.py`, `aprender.py`, `caracteristicas.ts`: medição e treino.
