import { Icon, Empty, LogoImg } from '../components.jsx';
import { useRecordings, stopRecording, deleteRecording, recordingUrl } from '../lib/recordings.js';
import { playStream } from './Detail.jsx';
import { fmtBytes } from '../lib/util.js';

const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const LABEL = { recording: 'Recording', scheduled: 'Scheduled', done: 'Recorded', failed: 'Failed', missed: 'Missed', cancelled: 'Cancelled' };

function Row({ r }) {
  const play = () => playStream({
    stream: { url: recordingUrl(r), name: r.channel, title: `${r.title} · ${when(r.start)}` },
    type: 'tv', id: `iptv:c:${r.ch}`, videoId: `iptv:c:${r.ch}`,
  });
  const canPlay = r.bytes > 0;
  return (
    <li className={'rec-row ' + r.status}>
      <LogoImg src={r.logo} className="ch-logo" style={{ width: 52, height: 52 }} fallback={<div className="ch-logo fallback" style={{ width: 52, height: 52 }}>{r.channel.slice(0, 2)}</div>} />
      <div className="rec-text">
        <b>{r.title}</b>
        <small className="muted">{r.channel} · {when(r.start)}–{hm(r.end)}{r.bytes ? ` · ${fmtBytes(r.bytes)}` : ''}</small>
        {r.error && <small className="error">{r.error}</small>}
      </div>
      <span className={'rec-status ' + r.status}>{LABEL[r.status] || r.status}</span>
      <div className="actions">
        {canPlay && <button className="btn" onClick={play}><Icon name="play" size={16} />{r.status === 'recording' ? 'Watch' : 'Play'}</button>}
        {r.status === 'recording' && <button className="btn" onClick={() => stopRecording(r.id)}><Icon name="stop" size={16} />Stop</button>}
        {r.status === 'scheduled' && <button className="btn" onClick={() => stopRecording(r.id)}>Cancel</button>}
        {r.status !== 'recording' && (
          <button className="btn danger" aria-label={`Delete ${r.title}`} onClick={() => (r.status !== 'done' || confirm(`Delete the recording “${r.title}”?`)) && deleteRecording(r.id)}><Icon name="trash" size={16} /></button>
        )}
      </div>
    </li>
  );
}

export default function Recordings() {
  const list = useRecordings();
  const sections = [
    ['Recording now', list.filter((r) => r.status === 'recording')],
    ['Scheduled', list.filter((r) => r.status === 'scheduled').sort((a, b) => a.start - b.start)],
    ['Recorded', list.filter((r) => r.status === 'done').sort((a, b) => b.start - a.start)],
    ['Other', list.filter((r) => ['failed', 'missed', 'cancelled'].includes(r.status)).sort((a, b) => b.start - a.start)],
  ];
  return (
    <div className="page recordings">
      <h1 className="page-title">Recordings</h1>
      {!list.length && <Empty icon="tv" title="No recordings yet">Press Record on a channel, or on a programme in the TV guide, to record it.</Empty>}
      {sections.filter(([, l]) => l.length).map(([title, l]) => (
        <section key={title}>
          <h2>{title}</h2>
          <ul className="rec-list">{l.map((r) => <Row key={r.id} r={r} />)}</ul>
        </section>
      ))}
    </div>
  );
}
