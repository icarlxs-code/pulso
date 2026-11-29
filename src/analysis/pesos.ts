// Pesos do motor de decisão aprendidos com charts profissionais medidos (gerado por
// tools/engine/aprender.py; não editar à mão). Treino: teclas medidas em 6 partidas de referência (imagem +
// som), regressão logística com L2. Validação deixa-uma-de-fora (Extremo): F1 0,626 contra 0,617 das regras
// fixas na mistura; ver docs/qualidade/relatorio-motor.md. Vazio = usa as regras fixas do gerador.
export const PESOS: { motor?: number[]; mistura?: number[]; origem?: string } = {
  origem: '6 partidas de referência, 3.816 ataques candidatos, 2.175 teclas',
  mistura: [
    -1.3074, // bias
    -0.0177, // forca
    1.4638, // confianca
    0.4727, // forca2
    -0.0000, // f_mix
    0.0000, // f_drums
    0.0000, // f_bass
    0.0000, // f_vocals
    0.0000, // f_other
    -0.0159, // k_kick
    0.2900, // k_snare
    0.0749, // k_hihat
    -0.0177, // k_cymbal
    -0.4193, // k_bass
    0.4941, // k_melodic
    0.0000, // k_vocal
    -0.4061, // k_other
    0.3753, // g_1
    0.6068, // g_2
    -0.0623, // g_4
    -0.1421, // g_3
    -0.7000, // g_8
    -0.0778, // g_0
    0.1650, // tempo1
    0.1051, // contratempo_caixa
    0.0000, // sustentado
    0.0000, // virada
    0.0000, // rapida
    0.0000, // sequencia
    0.0000, // parte_voz
    0.0000, // parte_outros
    0.0000, // parte_bateria
    0.0000, // parte_baixo
    0.5192, // energia
    -0.2121, // duracao
    0.5282, // juntos
  ],
  motor: [
    -1.2982, // bias
    0.0954, // forca
    0.7854, // confianca
    1.0977, // forca2
    0.2219, // f_mix
    -0.0023, // f_drums
    0.5075, // f_bass
    0.1279, // f_vocals
    -0.8550, // f_other
    -0.2117, // k_kick
    0.1605, // k_snare
    0.2744, // k_hihat
    -0.0582, // k_cymbal
    -0.5640, // k_bass
    0.5746, // k_melodic
    0.1279, // k_vocal
    -0.3035, // k_other
    0.5009, // g_1
    0.6728, // g_2
    -0.1575, // g_4
    -0.0636, // g_3
    -0.8107, // g_8
    -0.1419, // g_0
    0.2701, // tempo1
    -0.1941, // contratempo_caixa
    0.0857, // sustentado
    -1.0565, // virada
    -0.2499, // rapida
    0.1777, // sequencia
    -1.0732, // parte_voz
    0.3766, // parte_outros
    -1.3959, // parte_bateria
    -0.6049, // parte_baixo
    0.9126, // energia
    -0.2954, // duracao
    0.4570, // juntos
  ],
};
