import { useEffect } from 'react';
import { ToastHost } from '../ui/toast';
import { installHistory, onRouteChange, useNav, type Route } from './nav';
import { audio } from './store';
import { Splash } from '../screens/Splash';
import { Onboarding } from '../screens/Onboarding';
import { Home } from '../screens/Home';
import { Collection } from '../screens/Collection';
import { Game } from '../screens/Game';
import { Results } from '../screens/Results';
import { ProfileScreen } from '../screens/Profile';
import { SettingsScreen } from '../screens/Settings';
import { Calibration } from '../screens/Calibration';
import { About } from '../screens/About';
import { SongScreen } from '../screens/SongScreen';
import { Upload } from '../screens/Upload';
import { Audit } from '../screens/Audit';
import { ChartEditor } from '../screens/ChartEditor';
import { DatabaseScreen } from '../screens/Database';

function render(route: Route) {
  switch (route.name) {
    case 'splash':
      return <Splash />;
    case 'onboarding':
      return <Onboarding />;
    case 'home':
      return <Home />;
    case 'collection':
      return <Collection />;
    case 'song':
      return <SongScreen songId={route.songId} />;
    case 'game':
      return <Game {...route} />;
    case 'results':
      return <Results data={route.data} />;
    case 'profile':
      return <ProfileScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'calibration':
      return <Calibration />;
    case 'about':
      return <About />;
    case 'upload':
      return <Upload />;
    case 'audit':
      return <Audit />;
    case 'editor':
      return <ChartEditor />;
    case 'database':
      return <DatabaseScreen />;
  }
}

export function App() {
  const nav = useNav();
  useEffect(() => installHistory(), []);
  // som de troca de tela: sopro subindo ao avançar, mais grave ao voltar (a partida tem os próprios sons)
  useEffect(
    () =>
      onRouteChange((from, to, dir) => {
        if (from.name === 'game' || from.name === 'splash' || to.name === 'game' || to.name === 'results') return;
        audio.playSfx('swoosh', 'ui', 0, dir === 'back' ? 0.8 : 1);
      }),
    [],
  );
  const route = nav.stack[nav.stack.length - 1];
  const key = `${nav.stack.length}-${route.name}`;
  const wide = route.name === 'game';
  return (
    <div className={`app${wide ? ' app--wide' : ''}`}>
      <div key={key} className={nav.dir === 'back' ? 'screen-host is-back' : 'screen-host'} data-route={route.name}>
        {render(route)}
      </div>
      <ToastHost />
    </div>
  );
}
