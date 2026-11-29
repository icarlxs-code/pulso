# Medição dos vídeos de referência (imagem + som)

Scripts usados em `docs/reference-analysis/video-analysis-4.md`. Precisam de `ffmpeg`, `numpy` e `scipy`.
Rodam numa pasta de trabalho fora do repositório (os vídeos não ficam no repositório).

1. `track.py VIDEO W H FPS Y1 Y2 YZONA X0,X1,X2@Y1 X0,X1,X2@ZONA K.npz` — perfil de brilho de cada pista em cada quadro.
2. `notes.py K.npz K.json` — borda de baixo de cada bloco, seguida quadro a quadro; instantes em que cruza Y1 e Y2; clarões de acerto.
3. `arrive.py K.json K_notes.json` — instante em que cada tecla chega na zona de acerto (calibrado pelos clarões; a
   velocidade local é medida pela própria tecla, então a aceleração das fases entra sozinha).
4. Áudio: `ffmpeg -i VIDEO -vn -ac 1 -ar 44100 -f f32le K.f32`.
5. `align.py K...` — atraso da gravação e fração das teclas sobre ataques do áudio (graves, médios, agudos) contra o acaso.
6. `grid.py`, `stages.py`, `stats.py` — posição na grade (batida, colcheia, semicolcheia, tercina), densidade e
   velocidade por fase, pistas. Usam `K_an.json` (análise do Pulso sobre o mesmo áudio: batidas e tipo de cada som).
7. `compare.py K...` — compara o chart que o Pulso gera do áudio com as teclas da referência.
