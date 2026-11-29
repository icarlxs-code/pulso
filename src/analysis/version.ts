// Versão do gerador de notas, separada do gerador para o app saber se um chart salvo está velho sem
// carregar o código da análise na tela principal.

/** Mudou o resultado do gerador? Suba a versão: charts mais antigos são refeitos ao abrir a música. */
export const GENERATOR_VERSION = '3.0.0';

/** O chart foi gerado por uma versão anterior do gerador (ou não diz a versão)? */
export function chartIsStale(version: string | undefined): boolean {
  const major = Number(/^(\d+)\./.exec(version ?? '')?.[1] ?? 0);
  return major < Number(GENERATOR_VERSION.split('.')[0]);
}
