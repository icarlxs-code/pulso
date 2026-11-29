import { useState } from 'react';
import { back, navigate } from '../app/nav';
import { audio, exportData, resetAll, updateSettings, useApp } from '../app/store';
import { Button, ConfirmDialog, ScreenHeader, Slider, Toggle } from '../ui/components';
import { Icon } from '../ui/icons';
import { toast } from '../ui/toast';

/** Ajustes: áudio, latência, jogo, acessibilidade, dados e informações. */
export function SettingsScreen() {
  const s = useApp((x) => x.settings);
  const [confirmReset, setConfirmReset] = useState(false);

  const download = async () => {
    const json = await exportData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pulso-dados-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Arquivo de dados gerado');
  };

  return (
    <main className="screen">
      <ScreenHeader title="Ajustes" onBack={() => back()} />

      <h2 className="section-title">Áudio</h2>
      <div className="settings-group">
        <Slider label="Música" value={s.musicVolume} onChange={(v) => void updateSettings({ musicVolume: v })} />
        <Slider
          label="Efeitos do jogo"
          value={s.sfxVolume}
          onChange={(v) => {
            void updateSettings({ sfxVolume: v });
            audio.playSfx('tap');
          }}
        />
        <Slider
          label="Sons da interface"
          value={s.uiVolume}
          onChange={(v) => {
            void updateSettings({ uiVolume: v });
            audio.playSfx('ui', 'ui');
          }}
        />
      </div>

      <h2 className="section-title">Sincronia</h2>
      <div className="settings-group">
        <button type="button" className="row-link" onClick={() => navigate({ name: 'calibration' })}>
          <span>
            Calibrar latência
            <br />
            <small className="prose">Toque junto com o metrônomo para medir o atraso do seu aparelho e fone</small>
          </span>
          <Icon name="next" />
        </button>
        <button type="button" className="row-link" onClick={() => navigate({ name: 'audit' })}>
          <span>
            Auditoria de sincronia
            <br />
            <small className="prose">Onda, espectro, batidas, eventos e notas de cada música, com reprodução lenta</small>
          </span>
          <Icon name="next" />
        </button>
        <button type="button" className="row-link" onClick={() => navigate({ name: 'editor' })}>
          <span>
            Editor de charts
            <br />
            <small className="prose">Corrija notas à mão: faixas de voz, bateria, baixo e instrumentos, durações e sincronia</small>
          </span>
          <Icon name="next" />
        </button>
        <Slider
          label="Ajuste do som (julgamento)"
          value={s.offsetMs}
          min={-250}
          max={250}
          step={1}
          format={(v) => `${v > 0 ? '+' : ''}${v} ms`}
          onChange={(v) => void updateSettings({ offsetMs: Math.round(v) })}
        />
        <Slider
          label="Ajuste da imagem (notas na linha)"
          value={s.visualOffsetMs ?? 0}
          min={-150}
          max={150}
          step={1}
          format={(v) => `${v > 0 ? '+' : ''}${v} ms`}
          onChange={(v) => void updateSettings({ visualOffsetMs: Math.round(v) })}
        />
        <Toggle
          label="Ajuste fino automático"
          description="Depois de cada partida, corrige o ajuste do som pelos seus toques (só quando o desvio é consistente)"
          checked={s.autoCalibrate !== false}
          onChange={(v) => void updateSettings({ autoCalibrate: v })}
        />
      </div>

      <h2 className="section-title">Jogo</h2>
      <div className="settings-group">
        <Slider
          label="Velocidade das notas"
          value={s.speed}
          min={0.7}
          max={1.6}
          step={0.05}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => void updateSettings({ speed: Math.round(v * 100) / 100 })}
        />
        <Toggle label="Vibração" description="Quando o aparelho permitir" checked={s.haptics} onChange={(v) => void updateSettings({ haptics: v })} />
        <Toggle
          label="Mostrar adiantado/atrasado"
          description="Texto abaixo do julgamento quando não for PERFEITO+"
          checked={s.showDeltas}
          onChange={(v) => void updateSettings({ showDeltas: v })}
        />
        <Toggle
          label="Efeitos de luz"
          description="Brilho real (bloom), clarões e cores mais vivas na partida. Desligue se o aparelho ficar lento."
          checked={s.lightFx !== false}
          onChange={(v) => void updateSettings({ lightFx: v })}
        />
      </div>

      <h2 className="section-title">Acessibilidade</h2>
      <div className="settings-group">
        <Toggle
          label="Reduzir movimento"
          description="Desliga partículas, raios e animações de interface"
          checked={s.reduceMotion}
          onChange={(v) => void updateSettings({ reduceMotion: v })}
        />
        <Toggle
          label="Reduzir flashes"
          description="Atenua clarões e pulsos de luz (fotossensibilidade)"
          checked={s.reduceFlash}
          onChange={(v) => void updateSettings({ reduceFlash: v })}
        />
      </div>

      <h2 className="section-title">Dados</h2>
      <div className="settings-group">
        <Toggle
          label="Liberar tudo (demonstração)"
          description="Abre todas as músicas e dificuldades sem precisar de estrelas"
          checked={s.unlockAll}
          onChange={(v) => void updateSettings({ unlockAll: v })}
        />
        <button type="button" className="row-link" onClick={() => void download()}>
          <span>Exportar meus dados (JSON)</span>
          <Icon name="download" />
        </button>
        <button type="button" className="row-link" onClick={() => setConfirmReset(true)} style={{ color: 'var(--c-danger)' }}>
          <span>Apagar todo o progresso</span>
          <Icon name="trash" />
        </button>
      </div>

      <h2 className="section-title">Informações</h2>
      <div className="settings-group">
        <button type="button" className="row-link" onClick={() => navigate({ name: 'about' })}>
          <span>Sobre, créditos, privacidade e termos</span>
          <Icon name="next" />
        </button>
        <div className="row-setting">
          <span>Idioma</span>
          <span className="prose">Português (Brasil)</span>
        </div>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Apagar todo o progresso?"
        message="Recordes, estrelas, conquistas, histórico e ajustes deste aparelho serão apagados. Não dá para desfazer."
        confirmLabel="Apagar"
        danger
        onCancel={() => setConfirmReset(false)}
        onConfirm={async () => {
          setConfirmReset(false);
          await resetAll();
          toast('Progresso apagado');
          navigate({ name: 'onboarding' }, { reset: true });
        }}
      />
      <div style={{ height: 'var(--s-6)' }} />
      <Button variant="ghost" onClick={() => back()}>
        Voltar
      </Button>
    </main>
  );
}
