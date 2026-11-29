# Sons do fim da partida e das transições (vídeos de referência)

Como foi medido: áudio dos vídeos A (Du Hast, Extremo, 131 s) e E (Feel Good Inc., 140 s) extraído com FFmpeg;
espectrograma (FFmpeg `showspectrumpic`) e frequência dominante por janela (librosa, STFT de 4096 pontos, passo de
10 ms), separando as faixas grave (150–480 Hz) e aguda (800–4500 Hz). Os quadros do vídeo dizem o que aparecia na
tela em cada instante. Atenção: nos dois vídeos **a música continua tocando por baixo** da tela de resultado (vai
sumindo), então só aparece o que se destaca dela.

## Vídeo A (Du Hast)

| Instante | Tela | Som |
|---|---|---|
| 118,6 s | faixa SONG COMPLETE sobre o campo | a música segue e começa a sumir; a faixa entra com um realce agudo junto com os últimos acertos |
| 120,2 s → 123,5 s | resultado: pontos contando (68.679 → 98.217) e as 5 estrelas acendendo | tiques agudos curtos, misturados à música (não dá para separar um a um com segurança) |
| 123,75 s → 124,05 s | medalha aparece (selo roxo) | **dois toques claros subindo**: ~940 Hz e depois ~1.570 Hz, com uma voz grave ~310 → 355 Hz |
| 124,20 s → 124,70 s | brilho da medalha | **deslize descendo** de ~1.630 Hz para ~1.100 Hz (cerca de 7 semitons em 0,5 s), com a voz grave descendo junto de ~334 Hz para ~183 Hz |
| depois de 124,8 s | botões | só a música sumindo |

## Vídeo E (Feel Good Inc.)

Mesma sequência de telas (CANCIÓN COMPLETADA, estrelas, pontos, RETENTAR/CONTINUAR). Com o mesmo método não
apareceu nenhum som tonal destacado da música: os efeitos, se existem, ficaram abaixo dela. Não inventamos o que
não foi medido.

## Subida do multiplicador (imagem)

No vídeo A, aos 100 acertos seguidos (×4 → ×5, 33,4–35,0 s), o disco do placar se acende num halo branco grande,
o "×5" troca dentro do disco e "100 STREAK" aparece em roxo abaixo do texto de julgamento. Nada aparece no meio da
pista. O Pulso faz a chamada no mesmo lugar (disco do alto), maior e com faíscas, e não cobre as teclas.

## Troca de página

Os vídeos são gravações de partidas; quase não mostram navegação entre menus, então não há medida confiável do som
de troca de tela. O Pulso usa um sopro curto de ar (ruído filtrado subindo, 0,3 s; ao voltar, o mesmo mais grave),
padrão comum em jogos de celular, baixo o bastante para não cansar.

## O que o Pulso faz com isso

Os sons são **nossos**, sintetizados na hora (`src/game/audio/sfx.ts`); o que vem da referência é o papel e o
desenho de cada momento, não o som:

- MÚSICA COMPLETA: sopro subindo que abre num acorde maior (dó, mi, sol, dó, mi) com faíscas agudas, junto com a
  faixa na tela (0,3 s depois do começo do sopro);
- contagem dos pontos: tique de 40 ms, um a cada 65 ms no máximo, subindo de tom conforme os pontos sobem;
- cada estrela: sino de vidro com leve subida de afinação no ataque, uma nota acima a cada estrela (pentatônica);
- medalha ou recorde: dois toques subindo (si → fá#) e um deslize descendo (sol# → dó#) com uma voz grave por baixo
  (mi → fá#), o mesmo desenho medido no vídeo A, com notas e timbre próprios, e um sino no fim;
- troca de tela: sopro de ar.

Durante a partida (sem referência medida, decisão do Pulso): sopro com faíscas no ×2/×3/×4/×5, mais agudo a cada
nível, e o som de ignição quando a tela pega fogo. Testes em `tests/unit/efeitos.test.ts` (nenhum som estoura,
nenhum termina com estalo, o acorde de MÚSICA COMPLETA cai no tempo da faixa, estrelas e multiplicadores sobem de
tom).
