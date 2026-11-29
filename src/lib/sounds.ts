// Synthesized ambient sounds for the Focus tab — pure Web Audio,
// no audio files needed. Multiple sounds can be mixed together.

export type SoundId = "white" | "brown" | "rain" | "cafe" | "gamma";

export const SOUND_LIST: Array<{
  id: SoundId;
  name: string;
  emoji: string;
  hint: string;
}> = [
  { id: "white", name: "White noise", emoji: "📻", hint: "Masks distractions" },
  { id: "brown", name: "Brown noise", emoji: "🌊", hint: "Deep & calming" },
  { id: "rain", name: "Rainy day", emoji: "🌧️", hint: "Soft rainfall" },
  { id: "cafe", name: "Study café", emoji: "☕", hint: "Cozy murmur" },
  { id: "gamma", name: "40Hz focus", emoji: "🧠", hint: "Study wave · 🎧 best" },
];

type StopFn = () => void;
type Listener = (playing: SoundId[]) => void;

const VOLUME_KEY = "habit-focus-volume";

type NoiseKind = "white" | "pink" | "brown";

/**
 * 10-second noise loop whose end flows straight into its start (no tick every few seconds),
 * normalised so every colour has a similar, safe loudness.
 */
function makeNoiseBuffer(ctx: AudioContext, kind: NoiseKind): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = sr * 10;
  const fade = Math.floor(sr * 0.5);
  const raw = new Float32Array(length + fade);

  if (kind === "white") {
    for (let i = 0; i < raw.length; i += 1) raw[i] = Math.random() * 2 - 1;
  } else if (kind === "pink") {
    // Paul Kellet's filter: -3 dB per octave, much softer than white.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < raw.length; i += 1) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      raw[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
    }
  } else {
    let last = 0;
    for (let i = 0; i < raw.length; i += 1) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      raw[i] = last;
    }
  }

  let peak = 0;
  for (let i = 0; i < raw.length; i += 1) peak = Math.max(peak, Math.abs(raw[i]));
  const norm = peak > 0 ? 0.6 / peak : 1;

  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = raw[i] * norm;
  for (let i = 0; i < fade; i += 1) {
    const t = i / fade;
    data[i] = (raw[i] * Math.sin((t * Math.PI) / 2) + raw[length + i] * Math.cos((t * Math.PI) / 2)) * norm;
  }
  return buffer;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers: Partial<Record<NoiseKind, AudioBuffer>> = {};
  private active = new Map<SoundId, StopFn>();
  private listeners = new Set<Listener>();
  private volume = 0.7;

  constructor() {
    if (typeof window !== "undefined") {
      const saved = Number(window.localStorage.getItem(VOLUME_KEY));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 1) {
        this.volume = saved;
      }
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  getPlaying(): SoundId[] {
    return [...this.active.keys()];
  }

  isPlaying(id: SoundId): boolean {
    return this.active.has(id);
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(value: number) {
    this.volume = Math.min(1, Math.max(0, value));
    if (typeof window !== "undefined") {
      window.localStorage.setItem(VOLUME_KEY, String(this.volume));
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume ** 1.4, this.ctx.currentTime, 0.05);
    }
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx || !this.master) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume ** 1.4;
      // A soft limiter so mixing several sounds never distorts the phone speaker.
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 24;
      comp.ratio.value = 4;
      comp.attack.value = 0.01;
      comp.release.value = 0.3;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private noiseSource(kind: NoiseKind): AudioBufferSourceNode {
    const ctx = this.ensureCtx();
    this.buffers[kind] ??= makeNoiseBuffer(ctx, kind);
    const src = ctx.createBufferSource();
    src.buffer = this.buffers[kind] ?? null;
    src.loop = true;
    // Start each layer at a different spot so layers never line up into a pulse.
    src.loopStart = 0;
    return src;
  }

  private emit() {
    const playing = this.getPlaying();
    this.listeners.forEach((fn) => fn(playing));
  }

  async toggle(id: SoundId): Promise<boolean> {
    if (this.active.has(id)) {
      this.stop(id);
      return false;
    }
    const builders: Record<SoundId, (out: AudioNode) => StopFn> = {
      white: (o) => this.buildWhite(o),
      brown: (o) => this.buildBrown(o),
      rain: (o) => this.buildRain(o),
      cafe: (o) => this.buildCafe(o),
      gamma: (o) => this.buildGamma(o),
    };
    try {
      const ctx = this.ensureCtx();
      const bus = ctx.createGain();
      bus.gain.value = 0;
      bus.connect(this.master as GainNode);
      const cleanup = builders[id](bus);
      // Fade in / out so starting and stopping never clicks or startles.
      bus.gain.setTargetAtTime(1, ctx.currentTime, 0.45);
      this.active.set(id, () => {
        bus.gain.setTargetAtTime(0, ctx.currentTime, 0.07);
        setTimeout(() => {
          try {
            cleanup();
          } catch {
            /* ignore */
          }
          bus.disconnect();
        }, 400);
      });
    } catch {
      return false;
    }
    this.emit();
    return true;
  }

  stop(id: SoundId) {
    const fn = this.active.get(id);
    if (!fn) return;
    try {
      fn();
    } catch {
      /* ignore */
    }
    this.active.delete(id);
    this.emit();
  }

  stopAll() {
    [...this.active.keys()].forEach((id) => this.stop(id));
  }

  /** Gentle two-note bell when a phase finishes. */
  chime(kind: "focus" | "break") {
    try {
      const ctx = this.ensureCtx();
      const out = this.master;
      if (!out) return;
      const notes = kind === "focus" ? [880, 1174.66] : [659.25, 880];
      notes.forEach((freq, index) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + index * 0.3;
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.3, t + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc.stop(t + 0.65);
      });
    } catch {
      /* audio unavailable — vibration + toast still fire */
    }
  }

  /** Soft "airy" noise: pink (not harsh white), roll the sharp top end off. */
  private buildWhite(out: AudioNode): StopFn {
    const ctx = this.ctx;
    if (!ctx) throw new Error("no audio");
    const src = this.noiseSource("pink");
    const low = ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 5200;
    low.Q.value = 0.4;
    const high = ctx.createBiquadFilter();
    high.type = "highpass";
    high.frequency.value = 90;
    const gain = ctx.createGain();
    gain.gain.value = 1.2;
    // very slow breathing so it never feels static
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.08;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    src.connect(high);
    high.connect(low);
    low.connect(gain);
    gain.connect(out);
    src.start(0, Math.random() * 6);
    lfo.start();
    return () => {
      [src, lfo].forEach((n) => {
        try {
          n.stop();
        } catch {
          /* ignore */
        }
        n.disconnect();
      });
      [low, high, gain, lfoGain].forEach((n) => n.disconnect());
    };
  }

  /** Deep, warm rumble: brown noise with the sub-bass and the hiss both removed. */
  private buildBrown(out: AudioNode): StopFn {
    const ctx = this.ctx;
    if (!ctx) throw new Error("no audio");
    const src = this.noiseSource("brown");
    const high = ctx.createBiquadFilter();
    high.type = "highpass";
    high.frequency.value = 45;
    const low = ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 650;
    low.Q.value = 0.5;
    const gain = ctx.createGain();
    gain.gain.value = 1.5;
    src.connect(high);
    high.connect(low);
    low.connect(gain);
    gain.connect(out);
    src.start(0, Math.random() * 6);
    return () => {
      try {
        src.stop();
      } catch {
        /* ignore */
      }
      src.disconnect();
      [high, low, gain].forEach((n) => n.disconnect());
    };
  }

  /** Soft rainfall: warm patter + a few gentle drops, no static hiss. */
  private buildRain(out: AudioNode): StopFn {
    const ctx = this.ctx;
    if (!ctx) throw new Error("no audio");
    const nodes: AudioNode[] = [];
    const sources: AudioBufferSourceNode[] = [];

    // Body of the rain: pink noise, mids only.
    const body = this.noiseSource("pink");
    const bodyHigh = ctx.createBiquadFilter();
    bodyHigh.type = "highpass";
    bodyHigh.frequency.value = 320;
    const bodyLow = ctx.createBiquadFilter();
    bodyLow.type = "lowpass";
    bodyLow.frequency.value = 4200;
    bodyLow.Q.value = 0.5;
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 1.0;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.1;
    lfo.connect(lfoGain);
    lfoGain.connect(bodyGain.gain);
    body.connect(bodyHigh);
    bodyHigh.connect(bodyLow);
    bodyLow.connect(bodyGain);
    bodyGain.connect(out);

    // Very quiet, smooth shimmer on top of it (no sharp hiss).
    const air = this.noiseSource("pink");
    const airBand = ctx.createBiquadFilter();
    airBand.type = "bandpass";
    airBand.frequency.value = 3200;
    airBand.Q.value = 0.6;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.12;
    air.connect(airBand);
    airBand.connect(airGain);
    airGain.connect(out);

    // Far-away low rumble.
    const rumble = this.noiseSource("brown");
    const rumbleLow = ctx.createBiquadFilter();
    rumbleLow.type = "lowpass";
    rumbleLow.frequency.value = 180;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.55;
    rumble.connect(rumbleLow);
    rumbleLow.connect(rumbleGain);
    rumbleGain.connect(out);

    sources.push(body, air, rumble);
    nodes.push(bodyHigh, bodyLow, bodyGain, lfoGain, airBand, airGain, rumbleLow, rumbleGain);
    body.start(0, Math.random() * 6);
    air.start(0, Math.random() * 6);
    rumble.start(0, Math.random() * 6);
    lfo.start();

    // Individual soft drops, spread across the stereo field.
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const dropBuffer = this.buffers.pink as AudioBuffer;
    const drop = () => {
      if (!alive) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = dropBuffer;
        const band = ctx.createBiquadFilter();
        band.type = "bandpass";
        band.frequency.value = 1500 + Math.random() * 2600;
        band.Q.value = 3 + Math.random() * 3;
        const env = ctx.createGain();
        const t = ctx.currentTime;
        const peak = 0.12 + Math.random() * 0.14;
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(peak, t + 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.05 + Math.random() * 0.05);
        const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        src.connect(band);
        band.connect(env);
        if (pan) {
          pan.pan.value = Math.random() * 1.6 - 0.8;
          env.connect(pan);
          pan.connect(out);
        } else {
          env.connect(out);
        }
        src.start(t, Math.random() * 8, 0.12);
        src.onended = () => {
          [src, band, env, pan].forEach((n) => n?.disconnect());
        };
      } catch {
        /* ignore */
      }
      timer = setTimeout(drop, 70 + Math.random() * 190);
    };
    timer = setTimeout(drop, 200);

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      sources.forEach((s) => {
        try {
          s.stop();
        } catch {
          /* ignore */
        }
        s.disconnect();
      });
      try {
        lfo.stop();
      } catch {
        /* ignore */
      }
      lfo.disconnect();
      nodes.forEach((n) => n.disconnect());
    };
  }

  private buildCafe(out: AudioNode): StopFn {
    const ctx = this.ctx;
    if (!ctx) throw new Error("no audio");
    const nodes: AudioNode[] = [];
    const sources: AudioBufferSourceNode[] = [];

    // Warm crowd murmur: band-passed brown noise with slow swells.
    const src = this.noiseSource("brown");
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 480;
    band.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0.6;
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.18;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    src.connect(band);
    band.connect(gain);
    gain.connect(out);

    // Distant clinks / chatter shimmer.
    const srcTop = this.noiseSource("white");
    const bandTop = ctx.createBiquadFilter();
    bandTop.type = "bandpass";
    bandTop.frequency.value = 2800;
    bandTop.Q.value = 3;
    const gainTop = ctx.createGain();
    gainTop.gain.value = 0.035;
    const lfoTop = ctx.createOscillator();
    lfoTop.type = "sine";
    lfoTop.frequency.value = 0.17;
    const lfoTopGain = ctx.createGain();
    lfoTopGain.gain.value = 0.02;
    lfoTop.connect(lfoTopGain);
    lfoTopGain.connect(gainTop.gain);
    srcTop.connect(bandTop);
    bandTop.connect(gainTop);
    gainTop.connect(out);

    sources.push(src, srcTop);
    nodes.push(band, gain, lfo, lfoGain, bandTop, gainTop, lfoTop, lfoTopGain);
    sources.forEach((s) => s.start());
    lfo.start();
    lfoTop.start();

    return () => {
      sources.forEach((s) => {
        try {
          s.stop();
        } catch {
          /* ignore */
        }
        s.disconnect();
      });
      [lfo, lfoTop].forEach((o) => {
        try {
          o.stop();
        } catch {
          /* ignore */
        }
      });
      nodes.forEach((n) => n.disconnect());
    };
  }

  private buildGamma(out: AudioNode): StopFn {
    // 40Hz "study wave": a soft 196Hz tone pulsing 40x per second
    // (isochronic-style, audible on phone speakers) + a quiet 40Hz
    // sub you can feel on earphones.
    const ctx = this.ctx;
    if (!ctx) throw new Error("no audio");
    const carrier = ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.value = 196;
    const mod = ctx.createGain();
    mod.gain.value = 0.5;
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 40;
    const level = ctx.createGain();
    level.gain.value = 0.34;
    lfo.connect(depth);
    depth.connect(mod.gain);
    carrier.connect(mod);
    mod.connect(level);
    level.connect(out);

    const sub = ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.value = 40;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.05;
    sub.connect(subGain);
    subGain.connect(out);

    carrier.start();
    lfo.start();
    sub.start();

    return () => {
      [carrier, lfo, sub].forEach((o) => {
        try {
          o.stop();
        } catch {
          /* ignore */
        }
        o.disconnect();
      });
      [mod, depth, level, subGain].forEach((g) => g.disconnect());
    };
  }
}

export const soundEngine = new SoundEngine();
