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

  update(dt, physics, weatherState, input, underwater) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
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
}
