// Ferramenta de treino: exporta as características de cada ataque (mistura e motor de faixas) de uma música.
//   node .build/caracteristicas.mjs <audio> [analise-motor.json] > saida.json
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { analyze } from '../../src/analysis/analyzer';
import { candidateFeatures } from '../../src/analysis/generate';
import { mergeMotor, type MotorAnalise } from '../../src/analysis/motor';

const [audio, motorPath] = process.argv.slice(2);
const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', audio, '-vn', '-ac', '1', '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
const mix = analyze(new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4), 44100);
const out: Record<string, unknown> = { mistura: candidateFeatures(mix) };
if (motorPath) out.motor = candidateFeatures(mergeMotor(mix, JSON.parse(readFileSync(motorPath, 'utf8')) as MotorAnalise));
process.stdout.write(JSON.stringify(out));
