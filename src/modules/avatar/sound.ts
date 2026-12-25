// Original synthesized cues: no recordings, external samples or audio downloads.
type CueProfile = {
 notes: number[];
 step?: number;
 duration?: number;
 bend?: number;
 endBend?: number;
 waveA?: OscillatorType;
 waveB?: OscillatorType;
 ratio?: number;
 levelA?: number;
 levelB?: number;
};

let context: AudioContext | undefined;
let pending = '';
let installed = false;
let lastTime = -1000;

const cues: Record<string, CueProfile> = {
 // Classic UI & assistant cues
 curious: { notes: [523, 622, 587], step: 0.08, bend: 0.96 },
 wave: { notes: [392, 494, 659, 784] },
 expand: { notes: [392, 494], bend: 0.95 },
 fold: { notes: [494, 392], endBend: 0.95 },
 navigate: { notes: [587], duration: 0.14 },
 project: { notes: [440, 554, 659] },
 plugin: { notes: [523, 659, 784], ratio: 3, levelB: 0.016 },
 radialOpen: { notes: [480, 640], duration: 0.18, bend: 0.94 },
 radialClose: { notes: [580, 430], duration: 0.16, endBend: 0.94 },
 greet: { notes: [392, 523, 659] },
 finish: { notes: [523, 784], ratio: 3, duration: 0.26 },
 response: { notes: [523, 659, 784, 1047] },
 connected: { notes: [392, 523, 659, 784], ratio: 3 },
 toggle: { notes: [660, 880], duration: 0.14 },
 pin: { notes: [740, 988], duration: 0.14 },
 unpin: { notes: [740, 554], duration: 0.14 },
 clear: { notes: [587, 440], duration: 0.18 },
 love: { notes: [659, 784, 988], step: 0.082, duration: 0.26, bend: 0.96, ratio: 2 },
 slap: { notes: [260, 175], step: 0.06, duration: 0.18, bend: 1.15, endBend: 0.88, waveA: 'triangle' },
 open: { notes: [392, 523] },
 send: { notes: [659, 880], bend: 0.92 },
 question: { notes: [440, 587], bend: 0.95 },
 error: { notes: [220, 196], step: 0.09, duration: 0.22, waveA: 'triangle', endBend: 0.94 },
 close: { notes: [523, 392], duration: 0.18 },

 // State-specific & newly generated character cues
 happy: { notes: [523, 659, 784], step: 0.068, duration: 0.22, bend: 0.96 },
 wink: { notes: [740, 1047], step: 0.06, duration: 0.16, bend: 0.94, ratio: 3 },
 celebrate: { notes: [523, 659, 784, 1047, 1319], step: 0.062, duration: 0.28, ratio: 3, levelB: 0.018 },
 concerned: { notes: [392, 349, 311], step: 0.095, duration: 0.24, endBend: 0.96 },
 thinking: { notes: [440, 523, 494], step: 0.105, duration: 0.20, levelA: 0.065, ratio: 2 },
 listening: { notes: [494, 659], step: 0.08, duration: 0.20, levelA: 0.065 },
 sleep: { notes: [523, 440, 349, 294], step: 0.13, duration: 0.34, endBend: 0.96, ratio: 1.5, levelA: 0.065, levelB: 0.01 },
 wake: { notes: [330, 440, 554, 659], step: 0.08, duration: 0.24, bend: 0.94, ratio: 2 },
 scan: { notes: [659, 880, 740, 988], step: 0.056, duration: 0.15, ratio: 3, levelA: 0.07, levelB: 0.018 },
 focus: { notes: [587, 880], step: 0.062, duration: 0.16, bend: 0.96, ratio: 2 },
 dizzy: { notes: [523, 440, 370, 294], step: 0.088, duration: 0.21, bend: 1.14, endBend: 0.87, waveA: 'triangle', ratio: 1.5 },
 annoyed: { notes: [247, 196], step: 0.10, duration: 0.19, bend: 1.07, endBend: 0.92, waveA: 'triangle', waveB: 'sawtooth', levelA: 0.075, levelB: 0.012 },
 shy: { notes: [587, 698, 659], step: 0.085, duration: 0.24, bend: 0.95, levelA: 0.062, ratio: 1.5 },
 proud: { notes: [523, 659, 784, 988], step: 0.072, duration: 0.28, ratio: 3, levelB: 0.018 },
 idea: { notes: [659, 1047, 1319], step: 0.055, duration: 0.34, bend: 0.95, ratio: 3, levelB: 0.02 },
 glitch: { notes: [311, 220, 277, 175], step: 0.048, duration: 0.11, endBend: 0.84, waveA: 'square', waveB: 'sawtooth', ratio: 1.41, levelA: 0.036, levelB: 0.011 }
};

export const Sound = {
 enabled: true,
 cues: Object.keys(cues),
 setup() {
  if (installed) return;
  installed = true;
  const activate = () => void this.unlock();
  window.addEventListener('pointerdown', activate, { capture: true, passive: true });
  window.addEventListener('keydown', activate, { capture: true });
 },
 async unlock() {
  if (!this.enabled) return;
  try {
   context ??= new AudioContext();
   if (context.state !== 'running') await context.resume();
   if (context.state === 'running' && pending) {
    const cue = pending;
    pending = '';
    this.play(cue);
   }
  } catch {
   /* No sound device or autoplay blocked; retry on the next interaction. */
  }
 },
 play(name: string) {
  const cue = cues[name];
  if (!this.enabled || !cue) return;
  try {
   context ??= new AudioContext();
   if (context.state !== 'running') {
    pending = name;
    void this.unlock();
    return;
   }
   const now = performance.now();
   if (now - lastTime < 65) return;
   lastTime = now;

   const start = context.currentTime;
   const step = cue.step ?? 0.075;
   const duration = cue.duration ?? 0.22;
   const bend = cue.bend ?? 1;
   const endBend = cue.endBend ?? 1;
   const ratio = cue.ratio ?? 2;
   const layers: [number, number, OscillatorType][] = [
    [1, cue.levelA ?? 0.085, cue.waveA ?? 'sine'],
    [ratio, cue.levelB ?? 0.014, cue.waveB ?? 'triangle']
   ];

   cue.notes.forEach((frequency, index) => {
    const time = start + index * step;
    // A quiet harmonic gives each short cue a distinct rounded character timbre.
    for (const [mult, level, type] of layers) {
     const oscillator = context!.createOscillator();
     const gain = context!.createGain();
     oscillator.type = type;
     const baseFreq = frequency * mult;
     oscillator.frequency.setValueAtTime(baseFreq * bend, time);
     oscillator.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.045);
     if (endBend !== 1) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, baseFreq * endBend), time + duration);
     }
     gain.gain.setValueAtTime(0, time);
     gain.gain.linearRampToValueAtTime(level / (1 + index * 0.08), time + 0.012);
     gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
     oscillator.connect(gain);
     gain.connect(context!.destination);
     oscillator.start(time);
     oscillator.stop(time + duration + 0.01);
     oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
     };
    }
   });
  } catch {
   /* Audio remains optional when an output device is unavailable. */
  }
 }
};

