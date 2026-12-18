/**
 * Sound (milestone 11): every cue is synthesized with WebAudio from the voices in data/game.json,
 * so the game ships no sound files. The context starts on the first click or key (browsers allow
 * audio only after a gesture). M or the SND button mutes; the choice is kept in the browser.
 */
import type { SoundCueId, SoundData, SoundVoice } from '../data/types';

const MUTE_KEY = 'fleet-wars-muted';

/** A voice's schedule: when it starts, peaks and ends, and its peak level (pure, for tests). */
export function voicePlan(v: SoundVoice, data: Pick<SoundData, 'volume' | 'attack'>, now: number): { start: number; peak: number; end: number; level: number } {
  const start = now + (v.delay ?? 0);
  return { start, peak: start + data.attack, end: start + v.dur, level: v.gain * data.volume };
}

/** How long a cue lasts, its last voice included. */
export function cueLength(voices: SoundVoice[]): number {
  return Math.max(0, ...voices.map((v) => (v.delay ?? 0) + v.dur));
}

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private ambientOn = false;
  muted: boolean;
  onChange: () => void = () => {};

  constructor(private data: SoundData) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(MUTE_KEY);
    } catch {
      /* storage unavailable */
    }
    this.muted = saved === '1';
    const wake = () => {
      this.ensure();
      if (this.ambientOn) this.startAmbient();
    };
    window.addEventListener('pointerdown', wake, { once: true, capture: true });
    window.addEventListener('keydown', wake, { once: true, capture: true });
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    try {
      this.ctx = new C();
    } catch {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 1;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }

  toggleMute(): void {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.05);
    this.onChange();
  }

  play(cue: SoundCueId): void {
    if (this.muted) return;
    const ctx = this.ensure();
    const master = this.master;
    if (!ctx || !master) return;
    if (ctx.state !== 'running') {
      void ctx.resume?.();
      return;
    }
    for (const v of this.data.cues[cue] ?? []) {
      const p = voicePlan(v, this.data, ctx.currentTime);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = v.wave;
      osc.frequency.setValueAtTime(v.from, p.start);
      osc.frequency.exponentialRampToValueAtTime(v.to, p.end);
      g.gain.setValueAtTime(0.0001, p.start);
      g.gain.exponentialRampToValueAtTime(p.level, p.peak);
      g.gain.exponentialRampToValueAtTime(0.0001, p.end);
      osc.connect(g).connect(master);
      osc.start(p.start);
      osc.stop(p.end + 0.02);
    }
  }

  /** The low drone under the theater. */
  ambient(on: boolean): void {
    this.ambientOn = on;
    if (on) this.startAmbient();
    else this.stopAmbient();
  }

  private startAmbient(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.ambientNodes.length) return;
    const a = this.data.ambient;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = a.filterFrom;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 1 / a.sweepSeconds;
    const depth = ctx.createGain();
    depth.gain.value = (a.filterTo - a.filterFrom) / 2;
    lfo.connect(depth).connect(filter.frequency);
    filter.frequency.value = (a.filterFrom + a.filterTo) / 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(a.gain * this.data.volume, ctx.currentTime + 3);
    filter.connect(g).connect(this.master);
    const oscs = a.freqs.flatMap((f) =>
      [-a.detune, a.detune].map((d) => {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = d;
        o.connect(filter);
        o.start();
        return o;
      }),
    );
    lfo.start();
    this.ambientNodes = [...oscs, lfo, filter, g, depth];
  }

  private stopAmbient(): void {
    for (const n of this.ambientNodes) {
      if (n instanceof OscillatorNode) n.stop();
      n.disconnect();
    }
    this.ambientNodes = [];
  }
}
