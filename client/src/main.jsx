import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import './styles.css';
import { NavBar, TopBar, Spinner, Empty } from './components.jsx';
import { useRoute } from './lib/router.js';
import { load, useStore } from './lib/store.js';
import Board from './pages/Board.jsx';
import Discover from './pages/Discover.jsx';
import Library from './pages/Library.jsx';
import Search from './pages/Search.jsx';
import Detail from './pages/Detail.jsx';
import Player from './pages/Player.jsx';
import Addons from './pages/Addons.jsx';
import Calendar from './pages/Calendar.jsx';
import Settings from './pages/Settings.jsx';

const PAGES = { '': Board, discover: Discover, library: Library, search: Search, detail: Detail, addons: Addons, calendar: Calendar, settings: Settings };

function App() {
  const loaded = useStore((s) => s.loaded);
  const [error, setError] = useState(null);
  const { parts, hash } = useRoute();
  useEffect(() => { load().catch(setError); }, []);
  useEffect(() => { if (parts[0] !== 'player') window.scrollTo(0, 0); }, [parts[0], parts[1], parts[2], parts[3]]);

  if (error) return <Empty title="Can't reach the Kolnoa server">{error.message}</Empty>;
  if (!loaded) return <Spinner />;
  if (parts[0] === 'player') return <Player key={hash} />;
  const Page = PAGES[parts[0] || ''] || Board;
  return (
    <div className="app">
      <NavBar />
      <main>
        <TopBar />
        <Page key={parts[0] === 'detail' ? parts.slice(0, 3).join('/') : parts[0]} />
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
