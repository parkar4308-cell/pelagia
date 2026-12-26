/**
 * 100% Procedural Web Audio API synthesizer — zero external MP3 dependencies.
 * Generates ocean surf, altitude wind, rain, rolling thunder, underwater hydrophone
 * muffling, bow supercavitation jet roar, Maker Hook rope creaking, breach splash,
 * Tulkun whale-song harmonics, and crisp harvest/cooking/caretaking chimes.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.volume = 0.7;
    this.muted = false;

    this.master = null;
    this.worldFilter = null;
    this.surfGain = null;
    this.windGain = null;
    this.rainGain = null;
    this.cavGain = null;
    this.ropeGain = null;
    this.ropeOsc = null;

    // Pelagia 2.0 immersion layers
    this.skyChoirGain = null;
    this.skyChoirFilter = null;
    this.abyssGain = null;
    this.abyssFilter = null;
    this._abyssPingTimer = 3.5;
    this.combatIntensity = 0;
    this._combatTarget = 0;
    this._pulseTimer = 0;
  }

  init() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);

      // Hydrophone low-pass filter smoothly muffles world underwater!
      this.worldFilter = this.ctx.createBiquadFilter();
      this.worldFilter.type = 'lowpass';
      this.worldFilter.frequency.value = 18000;
      this.worldFilter.Q.value = 0.7;
      this.worldFilter.connect(this.master);

      const noiseBuf = this._createPinkNoiseBuffer(3.0);

      // Surf bed
      const surfSrc = this.ctx.createBufferSource();
      surfSrc.buffer = noiseBuf;
      surfSrc.loop = true;
      const surfFilt = this.ctx.createBiquadFilter();
      surfFilt.type = 'lowpass';
      surfFilt.frequency.value = 460;
      this.surfGain = this.ctx.createGain();
      this.surfGain.gain.value = 0.14;
      surfSrc.connect(surfFilt).connect(this.surfGain).connect(this.worldFilter);
      surfSrc.start();

      // Wind rush bed
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilt = this.ctx.createBiquadFilter();
      windFilt.type = 'bandpass';
      windFilt.frequency.value = 540;
      windFilt.Q.value = 0.9;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.04;
      windSrc.connect(windFilt).connect(this.windGain).connect(this.worldFilter);
      windSrc.start();

      // Rain bed
      const rainSrc = this.ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilt = this.ctx.createBiquadFilter();
      rainFilt.type = 'highpass';
      rainFilt.frequency.value = 1600;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0.0;
      rainSrc.connect(rainFilt).connect(this.rainGain).connect(this.worldFilter);
      rainSrc.start();

      // Supercavitation hydro-jet roar
      const cavSrc = this.ctx.createBufferSource();
      cavSrc.buffer = noiseBuf;
      cavSrc.loop = true;
      const cavFilt = this.ctx.createBiquadFilter();
      cavFilt.type = 'bandpass';
      cavFilt.frequency.value = 260;
      cavFilt.Q.value = 1.6;
      this.cavGain = this.ctx.createGain();
      this.cavGain.gain.value = 0.0;
      cavSrc.connect(cavFilt).connect(this.cavGain).connect(this.master);
      cavSrc.start();

      // Maker Hook rope tension hum
      this.ropeOsc = this.ctx.createOscillator();
      this.ropeOsc.type = 'sawtooth';
      this.ropeOsc.frequency.value = 62;
      const ropeFilt = this.ctx.createBiquadFilter();
      ropeFilt.type = 'bandpass';
      ropeFilt.frequency.value = 190;
      ropeFilt.Q.value = 4.2;
      this.ropeGain = this.ctx.createGain();
      this.ropeGain.gain.value = 0.0;
      this.ropeOsc.connect(ropeFilt).connect(this.ropeGain).connect(this.worldFilter);
      this.ropeOsc.start();

      // Sky Choir Pad: soft detuned fifth/ninth sine+triangle pad through slow lowpass (280..620Hz)
      this.skyChoirFilter = this.ctx.createBiquadFilter();
      this.skyChoirFilter.type = 'lowpass';
      this.skyChoirFilter.frequency.value = 450;
      this.skyChoirFilter.Q.value = 0.8;
      this.skyChoirGain = this.ctx.createGain();
      this.skyChoirGain.gain.value = 0.0;
      this.skyChoirFilter.connect(this.skyChoirGain).connect(this.worldFilter);

      const choirLfo = this.ctx.createOscillator();
      choirLfo.type = 'sine';
      choirLfo.frequency.value = 0.085;
      const choirLfoDepth = this.ctx.createGain();
      choirLfoDepth.gain.value = 170; // 450 +/- 170 => 280..620 Hz
      choirLfo.connect(choirLfoDepth).connect(this.skyChoirFilter.frequency);
      choirLfo.start();

      const choirVoices = [
        { freq: 146.83, type: 'sine', gain: 0.34 },     // D3 root
        { freq: 220.0, type: 'triangle', gain: 0.24 },  // A3 fifth
        { freq: 220.95, type: 'sine', gain: 0.2 },      // A3 gentle detune
        { freq: 293.0, type: 'triangle', gain: 0.14 },  // D4 subtle shimmer
        { freq: 329.63, type: 'sine', gain: 0.18 },     // E4 airy ninth
      ];
      for (const v of choirVoices) {
        const osc = this.ctx.createOscillator();
        osc.type = v.type;
        osc.frequency.value = v.freq;
        const vg = this.ctx.createGain();
        vg.gain.value = v.gain;
        osc.connect(vg).connect(this.skyChoirFilter);
        osc.start();
      }

      // Deep Abyss Bio-Resonance: warm sub-harmonic drone
      this.abyssFilter = this.ctx.createBiquadFilter();
      this.abyssFilter.type = 'lowpass';
      this.abyssFilter.frequency.value = 150;
      this.abyssFilter.Q.value = 1.1;
      this.abyssGain = this.ctx.createGain();
      this.abyssGain.gain.value = 0.0;
      this.abyssFilter.connect(this.abyssGain).connect(this.worldFilter);

      const abyssLfo = this.ctx.createOscillator();
      abyssLfo.type = 'sine';
      abyssLfo.frequency.value = 0.06;
      const abyssLfoDepth = this.ctx.createGain();
      abyssLfoDepth.gain.value = 35;
      abyssLfo.connect(abyssLfoDepth).connect(this.abyssFilter.frequency);
      abyssLfo.start();

      const abyssSub = this.ctx.createOscillator();
      abyssSub.type = 'sine';
      abyssSub.frequency.value = 55.0;
      const abyssSubGain = this.ctx.createGain();
      abyssSubGain.gain.value = 0.58;
      abyssSub.connect(abyssSubGain).connect(this.abyssFilter);
      abyssSub.start();

      const abyssFifth = this.ctx.createOscillator();
      abyssFifth.type = 'triangle';
      abyssFifth.frequency.value = 82.41;
      const abyssFifthGain = this.ctx.createGain();
      abyssFifthGain.gain.value = 0.24;
      abyssFifth.connect(abyssFifthGain).connect(this.abyssFilter);
      abyssFifth.start();

      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  _createPinkNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.04) * 1.4;
    }
    return buffer;
  }

  setVolume(vol) {
    this.volume = vol;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setCombatIntensity(level = 0) {
    this._combatTarget = Math.max(0, Math.min(1, Number(level) || 0));
  }

  update(dt, physics, weatherState, input, underwater) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const step = Math.max(0, dt || 0);
    const targetCutoff = underwater ? 540 : 18000;
    this.worldFilter.frequency.setTargetAtTime(targetCutoff, t, 0.14);

    const speedNorm = Math.min(1, physics.speed / 55);
    this.surfGain.gain.setTargetAtTime(underwater ? 0.09 : 0.12 + speedNorm * 0.14, t, 0.18);
    this.windGain.gain.setTargetAtTime(
      underwater ? 0.0 : 0.04 + (weatherState.windSpeed / 40) * 0.12 + speedNorm * 0.16,
      t,
      0.18
    );
    this.rainGain.gain.setTargetAtTime(underwater ? 0.0 : weatherState.rainIntensity * 0.18, t, 0.2);
    this.cavGain.gain.setTargetAtTime(physics.cavitationLevel * 0.34, t, 0.12);

    const tension = Math.max(input.leftPull, input.rightPull);
    this.ropeGain.gain.setTargetAtTime(tension * 0.055 * (physics.state === 'ANCHORED_DRIFT' ? 0.3 : 1), t, 0.08);
    this.ropeOsc.frequency.setTargetAtTime(58 + tension * 52, t, 0.08);

    // 1. Hogwarts/Genshin Sky Choir Pad swell above 28m
    if (this.skyChoirGain) {
      const skyTarget = !underwater && physics.altitude > 28
        ? Math.min(1, (physics.altitude - 28) / 67) * 0.045
        : 0.0;
      this.skyChoirGain.gain.setTargetAtTime(skyTarget, t, 0.9);
    }

    // 2. Subnautica Deep Abyss Bio-Resonance + occasional biolume water-drop ping
    const inDeepAbyss = underwater && physics.altitude < -12;
    if (this.abyssGain) {
      const abyssTarget = inDeepAbyss
        ? Math.min(1, (-12 - physics.altitude) / 38) * 0.085
        : 0.0;
      this.abyssGain.gain.setTargetAtTime(abyssTarget, t, 0.7);
    }
    if (inDeepAbyss) {
      this._abyssPingTimer -= step;
      if (this._abyssPingTimer <= 0) {
        this._abyssPingTimer = 3.2 + Math.random() * 4.8;
        this._playBioPing();
      }
    } else if (this._abyssPingTimer < 2.2) {
      this._abyssPingTimer = 2.8;
    }

    // 3. Dynamic Combat Pulse (~95 BPM muffled heartbeat/tom pulse)
    const rate = this._combatTarget > this.combatIntensity ? 1.4 : 0.45;
    this.combatIntensity += (this._combatTarget - this.combatIntensity) * Math.min(1, step * rate);
    if (this.combatIntensity > 0.03) {
      this._pulseTimer -= step;
      if (this._pulseTimer <= 0) {
        this._pulseTimer = 60 / 95;
        this._playCombatBeat(this.combatIntensity);
      }
    } else {
      this._pulseTimer = 0.05;
    }
  }

  _playBioPing() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const base = 700 + Math.random() * 520;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 1.18, t + 0.14);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = base * 1.05;
    filt.Q.value = 3.5;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(0.026, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.45);

    osc.connect(filt).connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.48);
  }

  _playCombatBeat(intensity) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const hits = [
      { delay: 0.0, fStart: 96, fEnd: 42, vol: 0.16 * intensity, dur: 0.28 },
      { delay: 0.19, fStart: 74, fEnd: 36, vol: 0.1 * intensity, dur: 0.22 },
    ];
    for (const h of hits) {
      const start = t + h.delay;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(h.fStart, start);
      osc.frequency.exponentialRampToValueAtTime(h.fEnd, start + h.dur * 0.8);

      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 180 + intensity * 140;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(h.vol, start + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, start + h.dur);

      osc.connect(filt).connect(g).connect(this.master);
      osc.start(start);
      osc.stop(start + h.dur + 0.03);
    }
  }

  playWhaleSong(pitchMult = 1.0) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const freqs = [118 * pitchMult, 177 * pitchMult, 236 * pitchMult];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      const g = this.ctx.createGain();
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(520, t);
      f.frequency.exponentialRampToValueAtTime(220, t + 2.8);

      osc.frequency.setValueAtTime(freqs[i] * 0.92, t);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.16, t + 0.85);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.84, t + 3.2);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.12 : 0.045, t + 0.55);
      g.gain.exponentialRampToValueAtTime(0.001, t + 3.4);

      osc.connect(f).connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + 3.5);
    }
  }

  playSplash(intensity = 0.8) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const buf = this._createPinkNoiseBuffer(1.1);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(2400 * intensity + 600, t);
    filt.frequency.exponentialRampToValueAtTime(180, t + 0.95);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28 * intensity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
    src.connect(filt).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 1.05);
  }

  playThunder() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const buf = this._createPinkNoiseBuffer(3.2);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(340, t);
    filt.frequency.exponentialRampToValueAtTime(65, t + 2.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 3.0);
    src.connect(filt).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 3.1);
  }

  playChime(baseFreq = 587, count = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const notes = [1, 1.25, 1.5, 2];
    for (let i = 0; i < Math.min(count, 4); i++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = baseFreq * notes[i];
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t + i * 0.08);
      g.gain.linearRampToValueAtTime(0.09, t + i * 0.08 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.65);
      osc.connect(g).connect(this.master);
      osc.start(t + i * 0.08);
      osc.stop(t + i * 0.08 + 0.7);
    }
  }

  _getSfxNoiseBuffer() {
    if (!this._sfxNoiseBuf) {
      this._sfxNoiseBuf = this._createPinkNoiseBuffer(2.5);
    }
    return this._sfxNoiseBuf;
  }

  playPredatorRoar(kind = 'reaver') {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const noiseBuf = this._getSfxNoiseBuffer();

    if (kind === 'wyrm') {
      // High storm-dragon metallic shriek/bellow
      const freqs = [285, 368, 570];
      for (let i = 0; i < freqs.length; i++) {
        const osc = this.ctx.createOscillator();
        osc.type = i === 0 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freqs[i] * 0.85, t);
        osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.45, t + 0.32);
        osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.52, t + 1.75);

        const filt = this.ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(1400, t);
        filt.frequency.exponentialRampToValueAtTime(420, t + 1.75);
        filt.Q.value = 1.6;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(i === 0 ? 0.14 : 0.075, t + 0.16);
        g.gain.exponentialRampToValueAtTime(0.001, t + 1.8);

        osc.connect(filt).connect(g).connect(this.master);
        osc.start(t);
        osc.stop(t + 1.85);
      }

      const src = this.ctx.createBufferSource();
      src.buffer = noiseBuf;
      const nFilt = this.ctx.createBiquadFilter();
      nFilt.type = 'bandpass';
      nFilt.frequency.setValueAtTime(2200, t);
      nFilt.frequency.exponentialRampToValueAtTime(580, t + 1.6);
      nFilt.Q.value = 1.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.2, t + 0.12);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 1.65);
      src.connect(nFilt).connect(ng).connect(this.master);
      src.start(t);
      src.stop(t + 1.7);
      return;
    }

    if (kind === 'raptor') {
      // Crisp agile aerial hunter screech
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(680, t);
      osc.frequency.exponentialRampToValueAtTime(1180, t + 0.12);
      osc.frequency.exponentialRampToValueAtTime(420, t + 0.52);

      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1600, t);
      filt.frequency.exponentialRampToValueAtTime(820, t + 0.52);
      filt.Q.value = 3.0;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.54);

      osc.connect(filt).connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + 0.58);
      return;
    }

    // Default 'reaver': deep guttural abyssal Reaper-leviathan bellow
    const oscA = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(92, t);
    oscA.frequency.exponentialRampToValueAtTime(132, t + 0.28);
    oscA.frequency.exponentialRampToValueAtTime(42, t + 2.05);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(99, t);
    oscB.frequency.exponentialRampToValueAtTime(140, t + 0.28);
    oscB.frequency.exponentialRampToValueAtTime(46, t + 2.05);

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(62, t);
    sub.frequency.exponentialRampToValueAtTime(34, t + 2.05);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(920, t);
    filt.frequency.exponentialRampToValueAtTime(210, t + 2.05);
    filt.Q.value = 2.4;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.24, t + 0.14);
    g.gain.setValueAtTime(0.21, t + 0.65);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.1);

    oscA.connect(filt);
    oscB.connect(filt);
    sub.connect(filt);
    filt.connect(g).connect(this.master);
    oscA.start(t);
    oscB.start(t);
    sub.start(t);
    oscA.stop(t + 2.15);
    oscB.stop(t + 2.15);
    sub.stop(t + 2.15);

    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = noiseBuf;
    const nFilt = this.ctx.createBiquadFilter();
    nFilt.type = 'bandpass';
    nFilt.frequency.setValueAtTime(580, t);
    nFilt.frequency.exponentialRampToValueAtTime(180, t + 1.9);
    nFilt.Q.value = 1.4;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, t);
    ng.gain.linearRampToValueAtTime(0.2, t + 0.18);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 1.95);
    nSrc.connect(nFilt).connect(ng).connect(this.master);
    nSrc.start(t);
    nSrc.stop(t + 2.0);
  }

  playRamImpact(heavy = true) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const scale = heavy ? 1.0 : 0.62;

    // Deep sub-bass body slam
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(heavy ? 148 : 120, t);
    sub.frequency.exponentialRampToValueAtTime(32, t + 0.38);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.001, t);
    subG.gain.linearRampToValueAtTime(0.42 * scale, t + 0.012);
    subG.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    sub.connect(subG).connect(this.master);
    sub.start(t);
    sub.stop(t + 0.48);

    // Chitin/armor crunch noise burst
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this._getSfxNoiseBuffer();
    const nFilt = this.ctx.createBiquadFilter();
    nFilt.type = 'lowpass';
    nFilt.frequency.setValueAtTime(heavy ? 2800 : 1800, t);
    nFilt.frequency.exponentialRampToValueAtTime(220, t + 0.34);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32 * scale, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    nSrc.connect(nFilt).connect(ng).connect(this.master);
    nSrc.start(t);
    nSrc.stop(t + 0.38);

    // Crisp metallic plate snap overtone
    const snap = this.ctx.createOscillator();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(520, t);
    snap.frequency.exponentialRampToValueAtTime(140, t + 0.14);
    const snapG = this.ctx.createGain();
    snapG.gain.setValueAtTime(0.16 * scale, t);
    snapG.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    snap.connect(snapG).connect(this.master);
    snap.start(t);
    snap.stop(t + 0.18);
  }

  playSonicStun() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const tones = [
      { f0: 880, f1: 1320, type: 'sine', vol: 0.12, dur: 0.85 },
      { f0: 440, f1: 659.25, type: 'triangle', vol: 0.1, dur: 0.9 },
      { f0: 1174.66, f1: 880, type: 'sine', vol: 0.08, dur: 0.72 },
    ];
    for (let i = 0; i < tones.length; i++) {
      const tone = tones[i];
      const osc = this.ctx.createOscillator();
      osc.type = tone.type;
      osc.frequency.setValueAtTime(tone.f0, t + i * 0.03);
      osc.frequency.exponentialRampToValueAtTime(tone.f1, t + 0.25 + i * 0.03);

      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(tone.f0 * 1.1, t);
      filt.Q.value = 3.2;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t + i * 0.03);
      g.gain.linearRampToValueAtTime(tone.vol, t + i * 0.03 + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + tone.dur + i * 0.03);

      osc.connect(filt).connect(g).connect(this.master);
      osc.start(t + i * 0.03);
      osc.stop(t + tone.dur + i * 0.03 + 0.04);
    }
  }

  playHarpoonShot() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;

    // Mechanical launcher bolt crack
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this._getSfxNoiseBuffer();
    const nFilt = this.ctx.createBiquadFilter();
    nFilt.type = 'bandpass';
    nFilt.frequency.setValueAtTime(1900, t);
    nFilt.Q.value = 1.4;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.24, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    nSrc.connect(nFilt).connect(ng).connect(this.master);
    nSrc.start(t);
    nSrc.stop(t + 0.16);

    // Metallic clank + cable zip
    const zip = this.ctx.createOscillator();
    zip.type = 'sawtooth';
    zip.frequency.setValueAtTime(420, t + 0.02);
    zip.frequency.exponentialRampToValueAtTime(1480, t + 0.24);
    const zFilt = this.ctx.createBiquadFilter();
    zFilt.type = 'bandpass';
    zFilt.frequency.value = 1100;
    zFilt.Q.value = 2.6;
    const zg = this.ctx.createGain();
    zg.gain.setValueAtTime(0.001, t + 0.02);
    zg.gain.linearRampToValueAtTime(0.11, t + 0.05);
    zg.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    zip.connect(zFilt).connect(zg).connect(this.master);
    zip.start(t + 0.02);
    zip.stop(t + 0.3);
  }

  playTetherSnap() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;

    // Metallic recoil twang
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(780, t);
    osc.frequency.exponentialRampToValueAtTime(112, t + 0.34);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(1350, t);
    filt.frequency.exponentialRampToValueAtTime(280, t + 0.32);
    filt.Q.value = 3.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    osc.connect(filt).connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.38);

    // Crisp whiplash crack
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this._getSfxNoiseBuffer();
    const nFilt = this.ctx.createBiquadFilter();
    nFilt.type = 'highpass';
    nFilt.frequency.setValueAtTime(1400, t);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.18, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    nSrc.connect(nFilt).connect(ng).connect(this.master);
    nSrc.start(t);
    nSrc.stop(t + 0.14);
  }

  playWaygateChime() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const arp = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    for (let i = 0; i < arp.length; i++) {
      const start = t + i * 0.095;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = arp[i];

      const over = this.ctx.createOscillator();
      over.type = 'triangle';
      over.frequency.value = arp[i] * 2.0;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.095, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 1.45);

      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.001, start);
      og.gain.linearRampToValueAtTime(0.032, start + 0.015);
      og.gain.exponentialRampToValueAtTime(0.0008, start + 0.9);

      osc.connect(g).connect(this.master);
      over.connect(og).connect(this.master);
      osc.start(start);
      over.start(start);
      osc.stop(start + 1.5);
      over.stop(start + 0.95);
    }
  }
}
