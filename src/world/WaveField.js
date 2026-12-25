import * as THREE from 'three';

/**
 * Deterministic 8-wave directional Gerstner solver shared identically
 * between the GPU ocean vertex shader and CPU buoyancy/collision sampling.
 */
export class WaveField {
  constructor() {
    // Sum of steepness <= 0.72 so wave crests stay smooth and never self-fold.
    const rawWaves = [
      { angle: 0.25, steepness: 0.16, wavelength: 145.0, speed: 1.05 },
      { angle: 0.78, steepness: 0.12, wavelength: 92.0, speed: 1.18 },
      { angle: -0.45, steepness: 0.10, wavelength: 64.0, speed: 1.12 },
      { angle: 1.32, steepness: 0.08, wavelength: 43.0, speed: 1.24 },
      { angle: -1.10, steepness: 0.07, wavelength: 29.0, speed: 1.28 },
      { angle: 0.08, steepness: 0.06, wavelength: 19.5, speed: 1.32 },
      { angle: 2.15, steepness: 0.05, wavelength: 13.0, speed: 1.36 },
      { angle: -0.82, steepness: 0.04, wavelength: 8.8, speed: 1.42 },
    ];

    this.waves = rawWaves.map((w) => {
      const k = (Math.PI * 2) / w.wavelength;
      const c = Math.sqrt(9.81 / k) * w.speed;
      return {
        dirX: Math.cos(w.angle),
        dirZ: Math.sin(w.angle),
        steepness: w.steepness,
        wavelength: w.wavelength,
        k,
        c,
      };
    });

    this.amplitudeScale = 1.0;
    this.chopScale = 1.0;
    this.timeScale = 1.0;
    this.waveTime = 0;

    // Floating-origin accumulation so Gerstner phases never jump on recenter.
    this.worldOffset = new THREE.Vector2(0, 0);

    // Pre-allocated uniform arrays for GLSL (vec4(dirX, dirZ, steepness, wavelength))
    this.waveUniforms = this.waves.map(
      (w) => new THREE.Vector4(w.dirX, w.dirZ, w.steepness, w.wavelength)
    );
    this.waveSpeeds = this.waves.map((w) => w.c);

    // Reusable scratch vector to avoid per-frame allocations.
    this._normal = new THREE.Vector3();
  }

  update(dt, ampScale = 1.0, chopScale = 1.0, speedScale = 1.0) {
    const smooth = 1.0 - Math.exp(-dt * 1.4);
    this.amplitudeScale += (ampScale - this.amplitudeScale) * smooth;
    this.chopScale += (chopScale - this.chopScale) * smooth;
    this.timeScale += (speedScale - this.timeScale) * smooth;
    this.waveTime += dt * this.timeScale;
  }

  applyOriginShift(dx, dz) {
    this.worldOffset.x += dx;
    this.worldOffset.y += dz;
  }

  /**
   * Samples world height and analytical normal at local scene coordinates (x, z).
   * Matches the GLSL Gerstner displacement identically.
   */
  sample(localX, localZ, time = this.waveTime) {
    const wx = localX + this.worldOffset.x;
    const wz = localZ + this.worldOffset.y;

    let y = 0.0;
    let tx = 1.0;
    let ty = 0.0;
    let tz = 0.0;
    let bx = 0.0;
    let by = 0.0;
    let bz = 1.0;
    let jacobian = 1.0;

    const ampScale = this.amplitudeScale;
    const chop = this.chopScale;

    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      const d = w.dirX * wx + w.dirZ * wz;
      const f = w.k * (d - w.c * time);
      const cosF = Math.cos(f);
      const sinF = Math.sin(f);
      const st = w.steepness * ampScale * (i > 3 ? chop : 1.0);
      const a = st / w.k;

      y += a * sinF;

      const wa = w.k * a; // == st
      const stSin = st * sinF;
      const stCos = st * cosF;

      tx -= w.dirX * w.dirX * stSin;
      ty += w.dirX * stCos;
      tz -= w.dirX * w.dirZ * stSin;

      bx -= w.dirX * w.dirZ * stSin;
      by += w.dirZ * stCos;
      bz -= w.dirZ * w.dirZ * stSin;

      jacobian -= wa * sinF * 0.55;
    }

    // Cross(B, T) gives upward normal
    const nx = by * tz - bz * ty;
    const ny = bz * tx - bx * tz;
    const nz = bx * ty - by * tx;
    const len = Math.hypot(nx, ny, nz) || 1.0;

    this._normal.set(nx / len, Math.abs(ny / len), nz / len);
    const slope = 1.0 - Math.min(1.0, Math.max(0.0, this._normal.y));
    const foamFactor = Math.max(0.0, Math.min(1.0, (0.58 - jacobian) * 2.2));

    return {
      height: y,
      normal: this._normal,
      slope,
      foamFactor,
    };
  }

  sampleHeight(localX, localZ, time = this.waveTime) {
    const wx = localX + this.worldOffset.x;
    const wz = localZ + this.worldOffset.y;
    let y = 0.0;
    const ampScale = this.amplitudeScale;
    const chop = this.chopScale;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      const f = w.k * (w.dirX * wx + w.dirZ * wz - w.c * time);
      const st = w.steepness * ampScale * (i > 3 ? chop : 1.0);
      y += (st / w.k) * Math.sin(f);
    }
    return y;
  }
}
