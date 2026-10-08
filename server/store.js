// Persistent state (addons, library, settings) in one JSON file, shared by every device on the LAN.
import fs from 'node:fs';
import path from 'node:path';

const FILE = path.resolve(process.env.KOLNOA_DATA || 'data', 'state.json');
const DEFAULT_ADDONS = ['https://v3-cinemeta.strem.io/manifest.json', 'https://opensubtitles-v3.strem.io/manifest.json'];

export const DEFAULT_SETTINGS = {
  subtitlesLanguage: 'heb',
  subtitlesSecondary: 'eng',
  subtitlesSize: 100,
  subtitlesColor: '#ffffff',
  subtitlesBackground: 0,
  subtitlesOutline: true,
  audioLanguage: '',
  autoplayNext: true,
  seekStep: 10,
  encoder: 'auto',
};

let state;

export async function load() {
  try {
    state = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    state = { addons: [], library: {}, settings: {} };
    for (const transportUrl of DEFAULT_ADDONS) {
      try {
        const manifest = await (await fetch(transportUrl)).json();
        state.addons.push({ transportUrl, manifest, flags: { official: true, protected: transportUrl.includes('cinemeta') } });
      } catch (e) { console.warn('default addon failed', transportUrl, e.message); }
    }
    save();
  }
  state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
  return state;
}

export const get = () => state;

export function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
  fs.renameSync(FILE + '.tmp', FILE);
}
