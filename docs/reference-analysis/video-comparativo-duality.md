# Vídeo comparativo: Duality (Slipknot), Extremo, referência × HIQUESTAR (30/11/2026)

Arquivo recebido: 48,5 s, 480×480, 60 quadros/s (o lado da referência foi gravado a 30 quadros/s: cada imagem
aparece em dois quadros), áudio AAC estéreo. Esquerda = jogo de referência; direita = HIQUESTAR (gerador 5.0 no
aparelho, antes do motor de faixas). O pedido mencionava 75 s e 512×512; o arquivo que chegou (duas vezes, idêntico
quadro a quadro e no áudio) é este.

## Como foi medido (imagem e som na mesma linha do tempo)

1. **Notas.** Para cada lado, uma fenda horizontal logo acima da zona de julgamento; cada bloco que passa por ela é
   uma nota (instante da borda de ataque, interpolado entre quadros). O tipo vem do símbolo dentro do bloco:
   barra horizontal fina = toque; seta = arrastar, com a direção dada pelo lado da cabeça da seta; corpo claro
   depois do bloco = nota longa (duração = corpo passando pela fenda). Ferramenta:
   `tools/reference-video/detectar_notas_comparativo.py`. Conferido à mão em 96 recortes (entre 30 e 40 s):
   toques e notas longas corretos; direção da seta correta em cerca de 9 de cada 10.
2. **Som.** O áudio do vídeo foi separado em voz, bateria, baixo e guitarra/outros (MDX-Net) e analisado pelo
   motor do jogo (566 eventos: 162 baixo, 156 guitarra/outros, 121 sílabas de voz, 65 caixa, 30 bumbo, 21
   chimbal, 11 prato).
3. **Alinhamento.** A nota da referência chega à linha de julgamento 0,25 s depois de passar pela fenda (o
   deslocamento que faz mais notas coincidirem com eventos do som). Com ele, **72% das notas da referência caem a
   até 30 ms de um evento das faixas**.
4. **Limite.** O vídeo tem uma trilha de áudio só (a da referência). O lado do HIQUESTAR foi gravado à parte, então
   **a sincronia do nosso lado não pode ser medida contra este áudio**; comparamos só a construção do chart.

Tabela completa, nota por nota (375 linhas: instante, região, pista, tipo, direção, duração, simultânea, evento
musical coincidente, confiança): `dados/duality-comparativo-notas.csv`.

## Trecho por trecho

| Trecho | Referência (esquerda) | HIQUESTAR (direita) |
|---|---|---|
| 6–10 s (intro) | 3 notas: duas **longas simultâneas** (pistas 0 e 2, 2,7 s e 2,0 s) no acorde sustentado da guitarra, longa curva | 12 toques, 3 setas, nenhuma longa |
| 10–16 s | 11 notas (1,8/s): 4 longas (duas simultâneas de 1,8 s), 6 em dupla, intervalo de semínima (0,5 s) | 23 notas (3,8/s), toque a cada colcheia, quase tudo nas pistas 1 e 2 |
| 16–24 s | 35 notas (4,4/s): toques em colcheia contínua (0,20 s), 12 em dupla, 4 longas | 31 notas (3,9/s), 2 em dupla |
| 24–32 s | 44 notas (5,5/s): colcheias que seguem a voz e o riff, 18 em dupla | 33 notas (4,1/s), nenhuma dupla |
| 32–40 s (refrão) | 53 notas (6,6/s): **37 setas** (20 →, 10 ←, 3 ↑), **40 em dupla**, quase sempre duas setas iguais em pistas vizinhas | 33 notas, 4 setas, 6 em dupla |
| 40–48,5 s | 58 notas (6,7/s): 41 setas (18 →, 12 ←, 6 ↑), 44 em dupla | 34 notas, 6 setas, 8 em dupla |

## A engenharia por trás do lado esquerdo (o que é observável)

1. **O chart é escrito por seção, e o tipo de som decide o gesto.** Acorde sustentado → nota longa (duas mãos
   quando o acorde é cheio), riff de colcheias → corrente de toques na grade, acentos do refrão (caixa + baixo +
   guitarra juntos) → duas setas na mesma direção.
2. **A densidade acompanha a música e cresce**: 0,8 → 1,8 → 4,4 → 5,5 → 6,6 → 6,7 notas/s. O HIQUESTAR ficava
   chapado em 3–4 notas/s do começo ao fim, com toque em toda colcheia, inclusive onde o som era sustentado.
3. **Tudo na grade.** Os intervalos são subdivisões exatas da batida (semínima 0,41 s, colcheia 0,205 s a 146 BPM);
   a nota cai na subdivisão, não no ataque cru.
4. **As setas têm direção de frase**: no refrão, pares → → e ← ← se alternam e quase não há diagonal; a direção
   muda com a frase, não a cada nota.
5. **As duas mãos trabalham juntas**: 76% das notas do refrão são em dupla; o HIQUESTAR quase nunca fazia dupla.
6. **Pistas equilibradas** (refrão: 17/21/15 e 19/21/18); o HIQUESTAR concentrava em uma ou duas pistas.

O que **não** dá para afirmar a partir do vídeo: a escolha exata de cada nota pelo designer (há notas da referência
sem evento claro nas faixas: 13–16 por trecho de 8 s), nem as janelas de julgamento do jogo de referência.
