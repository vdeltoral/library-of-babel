/* All sound is made here from noise and oscillators; there are no recordings. */

const KEY = "babel.muted";

type Puff = {
  type?: BiquadFilterType;
  from: number;
  to?: number;
  q?: number;
  gain: number;
  attack?: number;
  decay?: number;
  wet?: number;
};

export class Sound {
  muted = localStorage.getItem(KEY) === "1";
  private context: BaseAudioContext | null = null;
  private master!: GainNode;
  private hall!: AudioNode;
  private noise!: AudioBuffer;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private left = false;

  /** Needs a click or a key press first. */
  start(): void {
    if (this.context) return;
    const context = new AudioContext();
    this.build(context);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) void context.suspend();
      else void context.resume();
    });
    const later = () => {
      if (context.state === "running" && Math.random() < 0.7) this.far();
      setTimeout(later, 9000 + Math.random() * 17000);
    };
    setTimeout(later, 6000);
  }

  /** Also used with an offline context, to listen to the result. */
  build(context: BaseAudioContext): void {
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = this.muted ? 0 : 1;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    this.master.connect(limiter).connect(context.destination);

    const length = context.sampleRate * 3;
    this.noise = context.createBuffer(1, length, context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

    // the ring of a tall wooden room
    const tail = context.createBuffer(
      2,
      Math.round(context.sampleRate * 1.9),
      context.sampleRate
    );
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c);
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length;
        low += (Math.random() * 2 - 1 - low) * (0.5 - 0.42 * t);
        d[i] = low * Math.pow(1 - t, 3.2);
      }
    }
    const reverb = context.createConvolver();
    reverb.buffer = tail;
    const wet = context.createGain();
    wet.gain.value = 0.5;
    reverb.connect(wet).connect(this.master);
    this.hall = reverb;

    this.ambience(context);
  }

  toggle(): boolean {
    this.muted = !this.muted;
    localStorage.setItem(KEY, this.muted ? "1" : "0");
    if (this.context)
      this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.now, 0.05);
    return this.muted;
  }

  private loop(context: BaseAudioContext, rate: number): AudioNode {
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    source.playbackRate.value = rate;
    source.start();
    return source;
  }

  private filter(type: BiquadFilterType, frequency: number, q = 0.7) {
    const node = (this.context as BaseAudioContext).createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    return node;
  }

  private ambience(context: BaseAudioContext): void {
    // air moving in the shaft
    const air = context.createGain();
    air.gain.value = 0.05;
    const swell = context.createOscillator();
    swell.frequency.value = 0.07;
    const depth = context.createGain();
    depth.gain.value = 0.022;
    swell.connect(depth).connect(air.gain);
    swell.start();
    this.loop(context, 0.5)
      .connect(this.filter("lowpass", 240))
      .connect(this.filter("highpass", 50))
      .connect(air)
      .connect(this.master);

    this.windGain = context.createGain();
    this.windGain.gain.value = 0;
    this.windFilter = this.filter("bandpass", 400, 0.9);
    this.loop(context, 1)
      .connect(this.windFilter)
      .connect(this.windGain)
      .connect(this.master);
  }

  /** A burst of filtered noise. */
  private puff(at: number, options: Puff): void {
    const { context } = this;
    if (!context) return;
    const { from, gain, type = "bandpass", to = from, q = 0.8 } = options;
    const { attack = 0.004, decay = 0.1, wet = 0.15 } = options;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = this.filter(type, from, q);
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + attack + decay);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(gain, at + attack);
    envelope.gain.setTargetAtTime(0, at + attack, decay / 3);
    source.connect(filter).connect(envelope);
    this.out(envelope, wet);
    source.start(at, Math.random() * 2);
    source.stop(at + attack + decay * 2 + 0.05);
  }

  private out(node: AudioNode, wet: number): void {
    node.connect(this.master);
    const send = (this.context as BaseAudioContext).createGain();
    send.gain.value = wet;
    node.connect(send).connect(this.hall);
  }

  /** A knock on wood. */
  private knock(
    at: number,
    pitch: number,
    gain: number,
    decay = 0.07,
    wet = 0.2
  ): void {
    const { context } = this;
    if (!context) return;
    for (const [ratio, level] of [
      [1, 1],
      [2.32, 0.35],
      [3.9, 0.14],
    ]) {
      const tone = context.createOscillator();
      tone.frequency.setValueAtTime(pitch * ratio * 1.25, at);
      tone.frequency.exponentialRampToValueAtTime(pitch * ratio, at + 0.02);
      const envelope = context.createGain();
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(gain * level, at + 0.002);
      envelope.gain.setTargetAtTime(0, at + 0.002, decay / (1 + ratio) / 1.2);
      tone.connect(envelope);
      this.out(envelope, wet);
      tone.start(at);
      tone.stop(at + decay * 6);
    }
  }

  private get now(): number {
    return this.context?.currentTime ?? 0;
  }

  step(at = this.now): void {
    this.left = !this.left;
    const pitch = (this.left ? 205 : 236) * (0.93 + Math.random() * 0.14);
    // heel, then sole
    this.knock(at, pitch, 0.07, 0.035, 0.3);
    this.puff(at, { from: 1500, to: 800, q: 1.2, gain: 0.17, decay: 0.03 });
    this.puff(at + 0.07, { from: 2100, to: 1200, gain: 0.05, decay: 0.04 });
  }

  creak(at = this.now): void {
    const { context } = this;
    if (!context) return;
    const tone = context.createOscillator();
    tone.type = "sawtooth";
    tone.frequency.setValueAtTime(46, at);
    tone.frequency.linearRampToValueAtTime(74, at + 0.22);
    tone.frequency.linearRampToValueAtTime(58, at + 0.4);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(0.05, at + 0.08);
    envelope.gain.linearRampToValueAtTime(0, at + 0.42);
    tone.connect(this.filter("bandpass", 760, 5)).connect(envelope);
    this.out(envelope, 1);
    tone.start(at);
    tone.stop(at + 0.5);
  }

  /** Something in a room far away. */
  far(at = this.now): void {
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++)
      this.knock(
        at + i * (0.28 + Math.random() * 0.2),
        60 + Math.random() * 70,
        0.02 + Math.random() * 0.02,
        0.12,
        1.6
      );
  }

  /** A fingertip on a spine. */
  brush(at = this.now): void {
    this.puff(at, {
      from: 3200,
      to: 2200,
      gain: 0.018,
      attack: 0.008,
      decay: 0.05,
    });
  }

  slide(at = this.now): void {
    this.puff(at, {
      from: 700,
      to: 1900,
      gain: 0.09,
      attack: 0.09,
      decay: 0.12,
    });
    this.knock(at + 0.17, 170, 0.05, 0.05);
  }

  page(at = this.now): void {
    // paper crackles: many short grains, dense in the middle of the turn
    for (let i = 0; i < 110; i++) {
      const t = (Math.random() + Math.random()) / 2;
      this.puff(at + t * 0.42, {
        from: 2400 + Math.random() * 5200,
        q: 1.1,
        gain: 0.02 + Math.random() * 0.06 * (1 - Math.abs(t - 0.5)),
        attack: 0.001,
        decay: 0.012 + Math.random() * 0.04,
        wet: 0.08,
      });
    }
    this.puff(at + 0.05, {
      from: 2600,
      to: 4600,
      q: 0.4,
      gain: 0.045,
      attack: 0.12,
      decay: 0.18,
    });
    // it falls on the others
    this.puff(at + 0.42, { from: 1300, to: 700, gain: 0.07, decay: 0.05 });
  }

  leap(at = this.now): void {
    this.creak(at);
    this.puff(at + 0.1, {
      from: 500,
      to: 1300,
      gain: 0.08,
      attack: 0.15,
      decay: 0.3,
    });
  }

  /** An arm through the air. */
  swing(at = this.now): void {
    this.puff(at + 0.16, {
      from: 420,
      to: 1500,
      q: 1.1,
      gain: 0.11,
      attack: 0.12,
      decay: 0.16,
    });
  }

  /** Pages in the wind, further and further down. */
  flutter(seconds: number, at = this.now): void {
    for (let t = 0; t < seconds; t += 0.082 + Math.random() * 0.02) {
      const far = t / seconds;
      this.puff(at + t, {
        from: 2300 - 1500 * far,
        to: 1300 - 800 * far,
        q: 0.9,
        gain: 0.12 * Math.pow(1 - far, 1.6),
        attack: 0.008,
        decay: 0.04,
        wet: 0.2 + 1.2 * far,
      });
    }
  }

  /** Iron on iron, high above. */
  clank(at = this.now): void {
    for (const [ratio, gain] of [
      [1, 0.09],
      [2.76, 0.05],
      [5.4, 0.022],
    ])
      this.knock(at, 520 * ratio, gain, 0.16, 1.4);
    this.puff(at, {
      from: 3800,
      to: 2400,
      q: 2,
      gain: 0.12,
      decay: 0.04,
      wet: 1,
    });
    this.knock(at + 0.11, 610, 0.035, 0.1, 1.2);
  }

  /** A book catches fire: a gust, then crackling. */
  burn(at = this.now): void {
    this.puff(at, {
      type: "lowpass",
      from: 260,
      to: 900,
      gain: 0.34,
      attack: 0.16,
      decay: 0.7,
      wet: 0.3,
    });
    for (let i = 0; i < 46; i++) {
      const t = Math.pow(Math.random(), 1.4) * 3.2;
      this.puff(at + 0.1 + t, {
        from: 1400 + Math.random() * 3600,
        q: 2.4,
        gain: (0.05 + Math.random() * 0.13) * (1 - t / 3.6),
        attack: 0.001,
        decay: 0.008 + Math.random() * 0.022,
        wet: 0.25,
      });
    }
  }

  wind(on: boolean): void {
    if (this.context)
      this.windGain.gain.setTargetAtTime(
        on ? 0.2 : 0,
        this.now,
        on ? 0.35 : 0.12
      );
  }

  /** 0 to 1 */
  windSpeed(speed: number): void {
    if (this.context)
      this.windFilter.frequency.setTargetAtTime(
        240 + 700 * speed,
        this.now,
        0.1
      );
  }

  thud(at = this.now): void {
    this.knock(at, 58, 0.4, 0.22, 0.6);
    this.puff(at, {
      type: "lowpass",
      from: 700,
      to: 160,
      gain: 0.3,
      decay: 0.16,
      wet: 0.5,
    });
    this.puff(at + 0.06, { from: 1800, to: 900, gain: 0.03, decay: 0.4 });
  }
}
