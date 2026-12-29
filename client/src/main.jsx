import './lib/engine.js'; // must run first: routes engine URLs on Android
import { createRoot } from 'react-dom/client';
import { useEffect, useLayoutEffect, useState } from 'react';
import './fonts.css';
import './styles.css';
import './live.css';
import { NavBar, TopBar, Spinner, Empty, Ambient } from './components.jsx';
import { useRoute, href, restorePlace } from './lib/router.js';
import { ALL } from './lib/tv.js';
import { preloadLive } from './pages/LiveTV.jsx';
import { load, useStore, getState } from './lib/store.js';
import { initPlatform, waitForEngine } from './lib/platform.js';
import Board from './pages/Board.jsx';
import Discover from './pages/Discover.jsx';
import Browse from './pages/Browse.jsx';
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
import UpdatePopup from './UpdatePopup.jsx';
import { PreviewHost, usePreview, previewOwns } from './Preview.jsx';

const PAGES = { '': Board, browse: Browse, discover: Discover, library: Library, search: Search, detail: Detail, addons: Addons, calendar: Calendar, settings: Settings, tv: LiveTV, recordings: Recordings };
const QUIET = new Set(['settings', 'addons', 'calendar', 'recordings']);

let resumed = false;
function App() {
  const loaded = useStore((s) => s.loaded);
  const profileId = useStore((s) => s.profileId);
  const [error, setError] = useState(null);
  const { parts, hash } = useRoute();
  useEffect(() => { initPlatform(); waitForEngine(load).catch(setError); }, []);
  useLayoutEffect(() => { if (parts[0] !== 'player') restorePlace(); }, [parts[0], parts[1], parts[2], parts[3]]);
  // Like a TV box: open on the last channel watched (once per start, and only from the home screen).
  const resume = useStore((s) => (s.settings?.startOnLive && s.iptvSources?.length && s.tv?.recent?.[0]) || null);
  useEffect(() => { if (profileId) preloadLive(getState()); }, [profileId]);
  useEffect(() => {
    if (resumed || !profileId) return;
    resumed = true;
    if (resume && !parts[0]) location.replace(href(['tv', 'watch'], { g: ALL, ch: resume }));
  }, [profileId, resume]);

  usePreview(); // re-render when a preview card grows into the player (it then owns the player route)
  if (error) return <Empty title="Can't reach the Kolnoa server">{error.message}</Empty>;
  if (!loaded) return <div className="boot"><Spinner label="Starting Kolnoa…" /></div>;
  if (!profileId || parts[0] === 'profiles') return <><Ambient quiet /><Profiles /></>;
  // The preview card is always the second child here, whatever the page, so its player is never remounted (no reload)
  // when the card grows into the full-screen player.
  let page;
  if (parts[0] === 'player') page = previewOwns(hash) ? null : <Player key={hash} />;
  else if (parts[0] === 'tv' && (parts[1] === 'watch')) page = <LiveTV />;
  else {
    const Page = PAGES[parts[0] || ''] || Board;
    page = (
      <>
        <Ambient quiet={QUIET.has(parts[0])} />
        <div className="app">
          <NavBar />
          <main>
            <TopBar />
            <Page key={(parts[0] === 'detail' ? parts.slice(0, 3).join('/') : parts[0]) + ':' + profileId} />
          </main>
          <UpdatePopup />
        </div>
      </>
    );
  }
  return <>{page}<PreviewHost /></>;
}

createRoot(document.getElementById('root')).render(<App />);
