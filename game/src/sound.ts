/* All sound is made here from noise and oscillators, except the music. */

import { preference, savePreference } from "./save";

const KEY = "babel.volume";
const MUSIC_KEY = "babel.music";

function level(key: string, fallback: number): number {
  const value = Number(preference(key) ?? fallback);
  return value >= 0 && value <= 1 ? value : fallback;
}

/** A loop with half a second to spare on both sides (`tools/pack_music.sh`). */
const MUSIC = { url: "/music/lamps.mp3", from: 0.25, seconds: 111, gain: 0.9 };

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
  /** 0 to 1 */
  volume = level(KEY, 1);
  /** 0 to 1, under `volume`. */
  music = level(MUSIC_KEY, 0.5);
  private context: BaseAudioContext | null = null;
  private musicGain!: GainNode;
  private musicAsked = false;
  private master!: GainNode;
  private hall!: AudioNode;
  /** An echo from far away in the library. */
  private deep!: AudioNode;
  private hearth!: { level: GainNode; pan: StereoPannerNode };
  private noise!: AudioBuffer;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private left = false;

  /** Needs a click or a key press first. */
  start(): void {
    if (this.context) return;
    const context = new AudioContext();
    this.build(context);
    void this.play();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) void context.suspend();
      else void context.resume();
    });
    const later = () => {
      if (context.state === "running" && Math.random() < 0.7) this.far();
      setTimeout(later, 9000 + Math.random() * 17000);
    };
    setTimeout(later, 6000);

    // about once a minute, something louder
    const next = () => setTimeout(event, 45000 + Math.random() * 60000);
    const event = () => {
      if (context.state === "running") this.stir();
      next();
    };
    setTimeout(event, 25000 + Math.random() * 20000);
  }

  /** Also used with an offline context, to listen to the result. */
  build(context: BaseAudioContext): void {
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = this.volume;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    this.master.connect(limiter).connect(context.destination);
    this.musicGain = context.createGain();
    this.musicGain.gain.value = this.music * MUSIC.gain;
    this.musicGain.connect(this.master);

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

    // repeats that get darker, in a much larger ring
    const cave = context.createBuffer(
      2,
      Math.round(context.sampleRate * 4.5),
      context.sampleRate
    );
    for (let c = 0; c < 2; c++) {
      const d = cave.getChannelData(c);
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length;
        low += (Math.random() * 2 - 1 - low) * (0.32 - 0.27 * t);
        d[i] = low * Math.pow(1 - t, 4) * Math.min(1, i / 900);
      }
    }
    const far = context.createConvolver();
    far.buffer = cave;
    const delay = context.createDelay(1);
    delay.delayTime.value = 0.47;
    const again = context.createGain();
    again.gain.value = 0.42;
    const dull = this.filter("lowpass", 1500);
    delay.connect(dull).connect(again).connect(delay);
    this.deep = context.createGain();
    this.deep.connect(far);
    this.deep.connect(delay);
    again.connect(far);
    far.connect(this.master);

    this.ambience(context);
    this.kindle(context);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    savePreference(KEY, `${volume}`);
    if (this.context) this.master.gain.setTargetAtTime(volume, this.now, 0.05);
    void this.play();
  }

  setMusic(music: number): void {
    this.music = music;
    savePreference(MUSIC_KEY, `${music}`);
    if (!this.context) return;
    this.musicGain.gain.setTargetAtTime(music * MUSIC.gain, this.now, 0.05);
    void this.play();
  }

  /** Load the music once somebody can hear it, and repeat it for ever. */
  async play(): Promise<void> {
    const { context } = this;
    if (!context || this.musicAsked || !this.music || !this.volume) return;
    this.musicAsked = true;
    try {
      const file = await fetch(MUSIC.url);
      if (!file.ok) throw new Error(`${file.status}`);
      // it has nothing above 7 kHz, and half the rate takes half the memory
      const decoder = new OfflineAudioContext(2, 1, 24000);
      const source = context.createBufferSource();
      source.buffer = await decoder.decodeAudioData(await file.arrayBuffer());
      source.loop = true;
      source.loopStart = MUSIC.from;
      source.loopEnd = MUSIC.from + MUSIC.seconds;
      const fade = context.createGain();
      fade.gain.setValueAtTime(0, this.now);
      fade.gain.linearRampToValueAtTime(1, this.now + 5);
      source.connect(fade).connect(this.musicGain);
      source.start(0, MUSIC.from);
    } catch {
      // the next change of the volume asks again
      this.musicAsked = false;
    }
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

  /** A fire that burns all the time, and is heard only close by. */
  private kindle(context: BaseAudioContext): void {
    const rate = context.sampleRate;
    const seconds = 13;
    const loop = context.createBuffer(1, rate * seconds, rate);
    const d = loop.getChannelData(0);
    const crack = (t: number, loud: number) => {
      const start = Math.floor(t * rate);
      const length = (0.0004 + 0.0035 * loud * Math.random()) * rate;
      // the first splinter is the sharpest; the smaller, the brighter
      const dull = 0.12 + 0.75 * Math.random() * (1 - 0.5 * loud);
      let low = 0;
      for (let k = 0; k < length * 7 && start + k < d.length; k++) {
        low += (Math.random() * 2 - 1 - low) * dull;
        d[start + k] += (loud * low * Math.exp(-k / length)) / Math.sqrt(dull);
      }
    };
    // a bed of small ticks that swells and thins, and now and then a snap
    for (let t = 0; t < seconds; t += -Math.log(1 - Math.random()) / 55) {
      const swell = 0.55 + 0.45 * Math.sin((t / seconds) * Math.PI * 6);
      crack(t, 0.015 + 0.1 * swell * Math.pow(Math.random(), 3));
    }
    for (let t = 0.2; t < seconds - 0.4; ) {
      const loud = 0.15 + 0.85 * Math.pow(Math.random(), 2.5);
      const splinters = 2 + Math.floor(Math.random() * 9 * loud);
      for (let i = 0; i < splinters; i++)
        crack(
          t + Math.random() * Math.random() * 0.16,
          i ? loud * 0.5 * Math.random() : loud
        );
      t += -Math.log(1 - Math.random()) * 0.42;
    }
    const level = context.createGain();
    level.gain.value = 0;
    const pan = context.createStereoPanner();
    const cracks = context.createBufferSource();
    cracks.buffer = loop;
    cracks.loop = true;
    cracks.connect(level);
    cracks.start();

    // the draught in the chimney flutters
    const roar = context.createGain();
    roar.gain.value = 0.42;
    for (const [frequency, depth] of [
      [3.1, 0.1],
      [7.7, 0.09],
      [0.43, 0.1],
    ]) {
      const flutter = context.createOscillator();
      flutter.frequency.value = frequency;
      const amount = context.createGain();
      amount.gain.value = depth;
      flutter.connect(amount).connect(roar.gain);
      flutter.start();
    }
    this.loop(context, 0.6)
      .connect(this.filter("lowpass", 340))
      .connect(roar)
      .connect(level);
    const hiss = context.createGain();
    hiss.gain.value = 0.02;
    this.loop(context, 1.3)
      .connect(this.filter("bandpass", 3400, 0.5))
      .connect(hiss)
      .connect(level);

    level.connect(pan);
    this.out(pan, 0.12);
    this.hearth = { level, pan };
  }

  /** How near the fire is, 0 to 1 and above for a blaze, and on which side. */
  fire(near: number, side: number): void {
    if (!this.context) return;
    const { level, pan } = this.hearth;
    level.gain.setTargetAtTime(near * 0.5, this.now, 0.15);
    pan.pan.setTargetAtTime(
      Math.max(-0.7, Math.min(0.7, side)),
      this.now,
      0.15
    );
  }

  /** Somewhere else in the library. */
  private away(node: AudioNode, dry: number, wet: number): void {
    const { context } = this;
    if (!context) return;
    const pan = context.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    const near = context.createGain();
    near.gain.value = dry;
    const send = context.createGain();
    send.gain.value = wet;
    node.connect(near).connect(pan).connect(this.master);
    node.connect(send).connect(this.deep);
  }

  /** Wood that sticks and slips under a load: a creak, or a long groan. */
  private strain(
    at: number,
    seconds: number,
    [slow, fast]: [number, number],
    pitch: number,
    gain: number
  ): AudioNode | null {
    const { context } = this;
    if (!context) return null;
    const rate = context.sampleRate;
    const slips = context.createBuffer(1, Math.ceil(seconds * rate), rate);
    const d = slips.getChannelData(0);
    // the pushes change all the time, and the pitch glides after them
    let speed = slow;
    let goal = fast;
    let next = 0;
    for (let t = 0; t < seconds; ) {
      const k = t / seconds;
      if (t >= next) {
        const push = Math.sin(Math.PI * Math.min(1, k * 1.15 + 0.08));
        goal = slow + (fast - slow) * Math.random() * push;
        next = t + 0.06 + 0.16 * Math.random();
      }
      speed += (goal - speed) * 0.12;
      const force =
        Math.min(1, k / 0.08, (1 - k) / 0.25) *
        (Math.random() > 0.06 ? 0.6 + 0.4 * Math.random() : 0.06);
      const start = Math.floor(t * rate);
      for (let i = 0; i < 60 && start + i < d.length; i++)
        d[start + i] += force * Math.exp(-i / 10) * (0.5 + Math.random());
      t += (0.95 + 0.1 * Math.random()) / speed;
    }
    const source = context.createBufferSource();
    source.buffer = slips;
    const sum = context.createGain();
    sum.gain.value = gain;
    for (const [ratio, level, q] of [
      [1, 0.5, 6],
      [1.83, 1, 9],
      [2.71, 1, 11],
      [4.36, 0.8, 10],
      [6.9, 0.6, 8],
      [9.7, 0.3, 6],
    ]) {
      const body = this.filter("bandpass", pitch * ratio, q);
      body.frequency.setValueAtTime(pitch * ratio * 0.96, at);
      body.frequency.linearRampToValueAtTime(
        pitch * ratio * 1.07,
        at + seconds
      );
      const part = context.createGain();
      part.gain.value = level * Math.sqrt(q);
      source.connect(body).connect(part).connect(sum);
    }
    source.start(at);
    return sum;
  }

  /** A stair or a shelf in another room gives way a little. */
  groan(at = this.now): void {
    let t = at;
    for (const seconds of [
      1 + Math.random() * 0.9,
      0.4 + Math.random() * 0.4,
    ]) {
      const node = this.strain(
        t,
        seconds,
        [34, 130 + Math.random() * 60],
        390 + Math.random() * 90,
        0.5
      );
      if (node) this.away(node, 0.8, 0.16);
      t += seconds + 0.25 + Math.random() * 0.4;
    }
  }

  /** Steps on old boards, a few rooms away. */
  boards(at = this.now): void {
    const n = 2 + Math.floor(Math.random() * 3);
    const pitch = 420 + Math.random() * 110;
    for (let i = 0; i < n; i++) {
      const t = at + i * (0.66 + Math.random() * 0.12);
      const node = this.strain(
        t + 0.04,
        0.26 + Math.random() * 0.2,
        [45, 170 + Math.random() * 80],
        pitch * (0.92 + Math.random() * 0.2),
        0.36
      );
      if (node) this.away(node, 0.8, 0.16);
      this.knock(t, 84 + Math.random() * 14, 0.1, 0.09, 0.6);
    }
  }

  /** A gust goes through the shaft. */
  gust(at = this.now): void {
    const { context } = this;
    if (!context) return;
    const seconds = 2.6 + Math.random() * 1.8;
    const peak = at + seconds * (0.35 + Math.random() * 0.2);
    const end = at + seconds;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.34, peak);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    const top = 520 + Math.random() * 380;
    for (const [ratio, q, level] of [
      [1, 1.1, 1],
      [2.1, 5, 0.3],
      [0.4, 0.8, 0.9],
    ]) {
      const source = context.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const band = this.filter("bandpass", 150, q);
      band.frequency.setValueAtTime(150 * ratio, at);
      band.frequency.exponentialRampToValueAtTime(top * ratio, peak);
      band.frequency.exponentialRampToValueAtTime(120 * ratio, end);
      const part = context.createGain();
      part.gain.value = level;
      source.connect(band).connect(part).connect(envelope);
      source.start(at, Math.random() * 2);
      source.stop(end + 0.1);
    }
    const pan = context.createStereoPanner();
    const from = Math.random() < 0.5 ? -0.8 : 0.8;
    pan.pan.setValueAtTime(from, at);
    pan.pan.linearRampToValueAtTime(-from, end);
    envelope.connect(pan).connect(this.master);
    const send = context.createGain();
    send.gain.value = 0.5;
    envelope.connect(send).connect(this.deep);
  }

  /** Books fall from a shelf that nobody is near. */
  tumble(at = this.now): void {
    const { context } = this;
    if (!context) return;
    const room = context.createGain();
    this.away(room, 0.5, 0.8);
    let t = at;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      this.thump(t, 0.5 - i * 0.08, room);
      t += 0.1 + Math.random() * 0.3;
    }
  }

  /** A closed book lands flat. */
  private thump(at: number, gain: number, to: AudioNode): void {
    const { context } = this;
    if (!context) return;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(gain, at + 0.002);
    envelope.gain.setTargetAtTime(0, at + 0.004, 0.028);
    source
      .connect(this.filter("lowpass", 420 + Math.random() * 500))
      .connect(envelope)
      .connect(to);
    source.start(at, Math.random() * 2);
    source.stop(at + 0.3);
    const tone = context.createOscillator();
    tone.frequency.setValueAtTime(120 + Math.random() * 40, at);
    tone.frequency.exponentialRampToValueAtTime(62, at + 0.06);
    const body = context.createGain();
    body.gain.setValueAtTime(gain * 0.7, at);
    body.gain.setTargetAtTime(0, at + 0.005, 0.03);
    tone.connect(body).connect(to);
    tone.start(at);
    tone.stop(at + 0.3);
  }

  private last = -1;

  /** One of the things that an old library does at night. */
  stir(at = this.now): void {
    const sounds = [this.gust, this.boards, this.groan, this.gust, this.tumble];
    let i = Math.floor(Math.random() * sounds.length);
    if (i === this.last) i = (i + 1) % sounds.length;
    this.last = i;
    sounds[i].call(this, at);
  }

  /** An armful of books. */
  heap(at = this.now): void {
    const { context } = this;
    if (!context) return;
    const near = context.createGain();
    this.out(near, 0.25);
    for (let i = 0; i < 6; i++)
      this.thump(at + i * 0.07 + Math.random() * 0.05, 0.16, near);
  }

  /** The lantern on the floor. */
  set(at = this.now): void {
    this.knock(at, 240, 0.09, 0.05);
    this.knock(at + 0.02, 1240, 0.03, 0.12, 0.4);
    this.knock(at + 0.06, 1730, 0.015, 0.1, 0.4);
  }

  /** From one line of the menu to the next, and into it. */
  tick(at = this.now): void {
    this.knock(at, 310, 0.035, 0.03, 0.25);
    this.puff(at, { from: 2600, gain: 0.03, decay: 0.02 });
  }

  choose(at = this.now): void {
    this.knock(at, 150, 0.14, 0.09, 0.6);
    this.knock(at + 0.05, 225, 0.07, 0.08, 0.6);
    this.puff(at, { from: 900, to: 500, gain: 0.1, decay: 0.06, wet: 0.5 });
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
  flutter(seconds: number, wait = 0): void {
    const at = this.now + wait;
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

  /** One beat of large wings. */
  flap(near = 1, at = this.now): void {
    this.puff(at, {
      type: "lowpass",
      from: 900,
      to: 260,
      gain: 0.3 * near,
      attack: 0.03,
      decay: 0.09,
      wet: 0.5,
    });
    // the feathers
    this.puff(at + 0.02, {
      from: 2600,
      to: 1500,
      gain: 0.05 * near,
      attack: 0.02,
      decay: 0.05,
      wet: 0.4,
    });
  }

  /** A raven: two hoarse calls from deep in the throat. */
  crow(at = this.now): void {
    this.croak(at, 0.34, 1);
    this.croak(at + 0.52, 0.42, 0.92);
  }

  private croak(at: number, seconds: number, pitch: number): void {
    const { context } = this;
    if (!context) return;
    const rate = context.sampleRate;
    const length = Math.ceil((seconds + 0.05) * rate);
    const throat = context.createBuffer(1, length, rate);
    const d = throat.getChannelData(0);
    // every push of air is a little early or late, and some are weak
    for (let t = 0; t < seconds; ) {
      const k = t / seconds;
      const tone =
        pitch * (225 + 95 * Math.sin(Math.PI * Math.min(1, k * 1.3)));
      const force = Math.min(1, k / 0.07) * Math.min(1, (1 - k) / 0.3);
      const push = force * (0.45 + 0.55 * Math.random());
      const start = Math.floor(t * rate);
      for (let i = 0; i < 90 && start + i < length; i++)
        d[start + i] +=
          push * Math.exp(-i / 16) * (0.55 + 0.9 * (Math.random() - 0.5));
      t += (0.86 + 0.28 * Math.random()) / tone;
    }
    const source = context.createBufferSource();
    source.buffer = throat;
    const sum = context.createGain();
    sum.gain.value = 0.62;
    for (const [formant, level, q] of [
      [720, 0.7, 3],
      [1280, 1, 5],
      [1950, 0.8, 6],
      [3100, 0.35, 5],
    ]) {
      const mouth = this.filter("bandpass", formant * pitch, q);
      mouth.frequency.setValueAtTime(formant * pitch * 0.82, at);
      mouth.frequency.linearRampToValueAtTime(
        formant * pitch * 1.06,
        at + seconds * 0.35
      );
      mouth.frequency.linearRampToValueAtTime(
        formant * pitch * 0.84,
        at + seconds
      );
      const part = context.createGain();
      part.gain.value = level * Math.sqrt(q);
      source.connect(mouth).connect(part).connect(sum);
    }
    this.out(sum, 0.5);
    const send = context.createGain();
    send.gain.value = 0.25;
    sum.connect(send).connect(this.deep);
    source.start(at);
  }

  /** Moths take off. */
  whirr(at = this.now): void {
    for (let t = 0; t < 0.9; t += 0.04 + Math.random() * 0.035)
      this.puff(at + t, {
        from: 900 + 900 * Math.random(),
        to: 600,
        q: 0.6,
        gain: (0.02 + 0.035 * Math.random()) * (1 - t),
        attack: 0.009,
        decay: 0.03,
        wet: 0.3,
      });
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
