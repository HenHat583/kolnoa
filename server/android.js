// Engine entry inside the Android app (nodejs-mobile via capacitor-nodejs). The UI is bundled in the APK and
// talks to this engine on 127.0.0.1:8787; playback is native (Media3), so no ffmpeg is needed here.
import path from 'node:path';

process.env.KOLNOA_PLATFORM = 'android';
process.env.HOST = '127.0.0.1';
process.env.PORT ||= '8787';
process.env.KOLNOA_DATA ||= path.join(process.env.DATADIR || '.', 'kolnoa');
process.env.KOLNOA_DIST ||= path.join(process.env.DATADIR || '.', 'no-ui'); // the APK serves the UI itself

process.on('uncaughtException', (e) => console.error('[kolnoa] uncaught', e));
process.on('unhandledRejection', (e) => console.error('[kolnoa] unhandled', e));

await import('./index.js');
