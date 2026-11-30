// Gera os charts de uma música a partir do áudio + análise do motor (tools/engine/motor).
// Uso (depois de empacotar com rolldown, ver tools/engine/README.md):
//   node tools/engine/.build/gerar.mjs <audio> <analise-motor.json> <pasta-saida> <id-da-musica>
// Saída: charts.json ({normal, hard, extreme}) e analise.json (para o editor de charts).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyze } from '../../src/analysis/analyzer';
import { DENSIDADE, generateChart, VOZ } from '../../src/analysis/generate';
import { mergeMotor, type MotorAnalise } from '../../src/analysis/motor';
import { PERFIL } from '../../src/analysis/generate';
import { PESOS } from '../../src/analysis/pesos';

const [audio, motorPath, out, songId] = process.argv.slice(2);
if (!audio || !motorPath || !out) {
  console.error('uso: gerar.mjs <audio> <analise-motor.json> <pasta-saida> [id]');
  process.exit(2);
}
// pesos do motor de decisão de outro arquivo (validação: treina sem a música e testa nela)
if (process.env.PESOS) Object.assign(PESOS, JSON.parse(readFileSync(process.env.PESOS, 'utf8')));
if (process.env.VOZ_BONUS) VOZ.bonus = Number(process.env.VOZ_BONUS);
if (process.env.DENSIDADE) DENSIDADE.escala = Number(process.env.DENSIDADE);
if (process.env.VOZ_SHARE) VOZ.share = Number(process.env.VOZ_SHARE);
const SR = 44100;
const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', audio, '-vn', '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
const pcm = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
const mix = analyze(pcm, SR);
// "nenhum": só a análise da mistura (o que o navegador faz)
const motor: MotorAnalise = motorPath === 'nenhum'
  ? { versao: '0', separador: 'nenhum', eventos: [], viradas: [], pausasVoz: [], sequencias: [], energia: {} }
  : (JSON.parse(readFileSync(motorPath, 'utf8')) as MotorAnalise);
const a = motorPath === 'nenhum' ? mix : mergeMotor(mix, motor);
if (process.env.PERFIL) PERFIL.modo = process.env.PERFIL as typeof PERFIL.modo;
if (process.env.EXTRA) PERFIL.extra = process.env.EXTRA as typeof PERFIL.extra;
if (process.env.DUPLA) PERFIL.dupla = true;
(globalThis as { __GROOVE_DEBUG__?: boolean }).__GROOVE_DEBUG__ = !!process.env.GROOVE_DEBUG;
if (process.env.VOZGAP) PERFIL.vozGap = Number(process.env.VOZGAP);
const charts = {
  normal: generateChart(a, 'normal', songId ?? 'musica'),
  hard: generateChart(a, 'hard', songId ?? 'musica'),
  extreme: generateChart(a, 'extreme', songId ?? 'musica'),
};
for (const c of Object.values(charts)) c.version = `${c.version.split('+')[0]}+a${mix.version}+motor${motor.versao}`;
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'charts.json'), JSON.stringify(charts));
// análise para o editor: batidas, andamento, seções, energia por faixa e os eventos do motor
writeFileSync(
  join(out, 'analise.json'),
  JSON.stringify({
    versao: motor.versao,
    separador: motor.separador,
    duracao: mix.duration,
    bpm: mix.bpm,
    batidas: mix.beats.map((b) => Math.round(b * 1e4) / 1e4),
    secoes: mix.sectionTimes,
    energia: motor.energia,
    eventos: motor.eventos,
    viradas: motor.viradas,
    pausasVoz: motor.pausasVoz,
    sequencias: motor.sequencias,
    estilo: (motor as unknown as { estilo?: unknown }).estilo ?? null,
    energiaFaixas: (motor as unknown as { energiaFaixas?: unknown }).energiaFaixas ?? null,
    // de que faixa veio cada ataque usado pelo gerador (relatório de qualidade)
    fontes: a.onsets.map((o) => [Math.round(o.t * 1e5) / 1e5, o.source ?? 'mix']),
  }),
);
console.log(JSON.stringify({ bpm: mix.bpm, eventos: motor.eventos.length, notas: Object.fromEntries(Object.entries(charts).map(([k, c]) => [k, c.notes.length])) }));
