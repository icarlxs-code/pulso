import { back } from '../app/nav';
import { useApp } from '../app/store';
import { APP_VERSION } from '../data/model';
import { ScreenHeader } from '../ui/components';
import { Logo } from '../ui/icons';

/** Sobre, créditos, licenças, privacidade e termos (textos curtos e diretos). */
export function About() {
  const catalog = useApp((s) => s.catalog);
  return (
    <main className="screen">
      <ScreenHeader title="Sobre" onBack={() => back()} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-4)' }}>
        <Logo size={56} />
        <div>
          <strong style={{ fontSize: 'var(--fs-xl)' }}>HIQUESTAR</strong>
          <div className="prose">Versão {APP_VERSION}</div>
        </div>
      </div>
      <div className="prose">
        <h2>Créditos</h2>
        <p>Jogo, código, design e músicas: projeto HIQUESTAR. Fonte Outfit (SIL Open Font License).</p>
        <h2>Músicas</h2>
        <ul>
          {catalog.map((s) => (
            <li key={s.id}>
              {s.title} · {s.artist}: {s.license.type.toLowerCase()} ({s.license.status})
            </li>
          ))}
        </ul>
        <p>
          Todas as faixas são composições originais geradas pelo próprio projeto. Nenhuma gravação comercial é usada.
        </p>
        <h2>Privacidade</h2>
        <p>
          O HIQUESTAR não cria conta, não coleta dados pessoais e não envia nada para servidores. Seu nome, recordes e
          ajustes ficam só neste aparelho. Você pode exportar ou apagar tudo em Ajustes → Dados.
        </p>
        <h2>Termos de uso</h2>
        <p>
          Versão de desenvolvimento, oferecida como está. Não há compras, anúncios nem moedas pagas. Recursos online
          (ranking, amigos, eventos) estão marcados como "em breve" e dependem de um servidor que ainda não existe.
        </p>
        <h2>Suporte</h2>
        <p>
          Problemas de sincronia: use Ajustes → Calibrar latência. Sem som: confira o volume da música em Ajustes →
          Áudio e se o aparelho não está no modo silencioso.
        </p>
      </div>
    </main>
  );
}
