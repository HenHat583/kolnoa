import './lib/engine.js'; // must run first: routes engine URLs on Android
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import '@fontsource-variable/rubik'; // Latin + Hebrew, bundled: the desktop app works offline
import './styles.css';
import './live.css';
import { NavBar, TopBar, Spinner, Empty, Ambient } from './components.jsx';
import { useRoute, href } from './lib/router.js';
import { ALL } from './lib/tv.js';
import { load, useStore } from './lib/store.js';
import { initPlatform, waitForEngine } from './lib/platform.js';
import Board from './pages/Board.jsx';
import Discover from './pages/Discover.jsx';
import Library from './pages/Library.jsx';
import Search from './pages/Search.jsx';
import Detail from './pages/Detail.jsx';
import Player from './pages/Player.jsx';
import Addons from './pages/Addons.jsx';
import Calendar from './pages/Calendar.jsx';
import Settings from './pages/Settings.jsx';
import LiveTV from './pages/LiveTV.jsx';
import Profiles from './pages/Profiles.jsx';
import Recordings from './pages/Recordings.jsx';

const PAGES = { '': Board, discover: Discover, library: Library, search: Search, detail: Detail, addons: Addons, calendar: Calendar, settings: Settings, tv: LiveTV, recordings: Recordings };

let resumed = false;
function App() {
  const loaded = useStore((s) => s.loaded);
  const profileId = useStore((s) => s.profileId);
  const [error, setError] = useState(null);
  const { parts, hash } = useRoute();
  useEffect(() => { initPlatform(); waitForEngine(load).catch(setError); }, []);
  useEffect(() => { if (parts[0] !== 'player') window.scrollTo(0, 0); }, [parts[0], parts[1], parts[2], parts[3]]);
  // Like a TV box: open on the last channel watched (once per start, and only from the home screen).
  const resume = useStore((s) => (s.settings?.startOnLive && s.iptvSources?.length && s.tv?.recent?.[0]) || null);
  useEffect(() => {
    if (resumed || !profileId) return;
    resumed = true;
    if (resume && !parts[0]) location.replace(href(['tv', 'watch'], { g: ALL, ch: resume }));
  }, [profileId, resume]);

  if (error) return <Empty title="Can't reach the Kolnoa server">{error.message}</Empty>;
  if (!loaded) return <div className="boot"><Spinner label="Starting Kolnoa…" /></div>;
  if (!profileId || parts[0] === 'profiles') return <><Ambient /><Profiles /></>;
  if (parts[0] === 'player') return <Player key={hash} />;
  if (parts[0] === 'tv' && (parts[1] === 'watch')) return <LiveTV />;
  const Page = PAGES[parts[0] || ''] || Board;
  return (
    <>
      <Ambient />
      <div className="app">
        <NavBar />
        <main>
          <TopBar />
          <Page key={(parts[0] === 'detail' ? parts.slice(0, 3).join('/') : parts[0]) + ':' + profileId} />
        </main>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
