// Timing of the fake subtitles, shared by the fake provider and the tests. Cue i sits in its 5 s slot but starts at an
// uneven point that never repeats, like speech: with evenly spaced (or repeating) cues, subtitle sync could fit a file
// one cue (or one block) off just as well, and it rightly refuses such an ambiguous match.
const JITTER = [0.2, 2.3, 1.1, 0.4, 1.9, 0.8, 2.5, 0.1, 1.5, 2.0, 0.6, 1.3, 2.4, 0.3, 1.7, 0.9, 2.2, 0.5, 1.2, 2.1, 0, 1.6, 0.7, 1.8];
export const CUES = JITTER.length;
export const cueStart = (i) => i * 5 + JITTER[i];
export const cueEnd = (i) => i * 5 + 4.5;
/** Index of the cue on screen at `t` seconds, or -1 between cues. */
export const cueAt = (t) => { const i = Math.floor(t / 5); return i < CUES && t >= cueStart(i) && t < cueEnd(i) ? i : -1; };
