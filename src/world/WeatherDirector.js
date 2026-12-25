import * as THREE from 'three';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (t) => t * t * (3 - 2 * t);

function hexColor(hex) {
  return new THREE.Color(hex);
}

/**
 * Defines 5 dramatic alien ocean weather biomes with seamless interpolation,
 * lightning simulation, eclipse alignment, and updraft modulation.
 */
export const WEATHER_PRESETS = [
  {
    id: 'sunbreak',
    name: 'Pelagic Sunbreak',
    zenith: hexColor('#145a8a'),
    horizon: hexColor('#7fd4d8'),
    sunColor: hexColor('#fff1ce'),
    sunElevation: 32,
    sunAzimuth: 28,
    cloudColor: hexColor('#f9f4e6'),
    cloudShadow: hexColor('#3f6b84'),
    cloudCoverage: 0.48,
    cloudDensity: 0.72,
    oceanDeep: hexColor('#04293d'),
    oceanShallow: hexColor('#0b7b82'),
    sssColor: hexColor('#29e0be'),
    fogColor: hexColor('#7ac7cf'),
    fogDensity: 0.00028,
    foamTint: hexColor('#eef9fb'),
    biolumeColor: hexColor('#2cf5e8'),
    biolumeIntensity: 0.14,
    rainIntensity: 0.0,
    windSpeed: 12.0,
    windAngle: 0.4,
    waveAmp: 0.85,
    waveChop: 0.9,
    waveSpeed: 1.0,
    eclipse: 0.0,
    auroraIntensity: 0.05,
    starIntensity: 0.06,
    updraftBoost: 1.0,
    lightningFreq: 0.0,
    exposure: 1.02,
    ambientIntensity: 0.72,
  },
  {
    id: 'saffron',
    name: 'Saffron Mist',
    zenith: hexColor('#24436a'),
    horizon: hexColor('#e8a378'),
    sunColor: hexColor('#ffd08a'),
    sunElevation: 11,
    sunAzimuth: 44,
    cloudColor: hexColor('#ffd8b3'),
    cloudShadow: hexColor('#6d4c5c'),
    cloudCoverage: 0.56,
    cloudDensity: 0.65,
    oceanDeep: hexColor('#082334'),
    oceanShallow: hexColor('#1c6066'),
    sssColor: hexColor('#51caa8'),
    fogColor: hexColor('#d39c7f'),
    fogDensity: 0.00042,
    foamTint: hexColor('#ffe9d6'),
    biolumeColor: hexColor('#49e8d2'),
    biolumeIntensity: 0.25,
    rainIntensity: 0.0,
    windSpeed: 8.5,
    windAngle: 1.1,
    waveAmp: 0.58,
    waveChop: 0.62,
    waveSpeed: 0.82,
    eclipse: 0.12,
    auroraIntensity: 0.12,
    starIntensity: 0.22,
    updraftBoost: 1.25,
    lightningFreq: 0.0,
    exposure: 1.04,
    ambientIntensity: 0.62,
  },
  {
    id: 'monsoon',
    name: 'Monsoon Squall',
    zenith: hexColor('#0d1d29'),
    horizon: hexColor('#34525b'),
    sunColor: hexColor('#98b8c4'),
    sunElevation: 22,
    sunAzimuth: 18,
    cloudColor: hexColor('#5c737c'),
    cloudShadow: hexColor('#12202a'),
    cloudCoverage: 0.84,
    cloudDensity: 1.15,
    oceanDeep: hexColor('#03121a'),
    oceanShallow: hexColor('#0b3b42'),
    sssColor: hexColor('#1d8f82'),
    fogColor: hexColor('#304b54'),
    fogDensity: 0.00056,
    foamTint: hexColor('#c9dfe3'),
    biolumeColor: hexColor('#35f0dc'),
    biolumeIntensity: 0.52,
    rainIntensity: 0.92,
    windSpeed: 28.0,
    windAngle: -0.6,
    waveAmp: 1.65,
    waveChop: 1.38,
    waveSpeed: 1.28,
    eclipse: 0.0,
    auroraIntensity: 0.08,
    starIntensity: 0.12,
    updraftBoost: 1.55,
    lightningFreq: 0.22,
    exposure: 0.98,
    ambientIntensity: 0.48,
  },
  {
    id: 'eclipse',
    name: 'Gas-Giant Eclipse',
    zenith: hexColor('#040c17'),
    horizon: hexColor('#1c3c4f'),
    sunColor: hexColor('#ffaa66'),
    sunElevation: 26,
    sunAzimuth: 16,
    cloudColor: hexColor('#2d5264'),
    cloudShadow: hexColor('#07111a'),
    cloudCoverage: 0.36,
    cloudDensity: 0.58,
    oceanDeep: hexColor('#010810'),
    oceanShallow: hexColor('#062436'),
    sssColor: hexColor('#14d8c8'),
    fogColor: hexColor('#102636'),
    fogDensity: 0.00032,
    foamTint: hexColor('#8cf5ef'),
    biolumeColor: hexColor('#26fff0'),
    biolumeIntensity: 1.0,
    rainIntensity: 0.0,
    windSpeed: 14.0,
    windAngle: 0.85,
    waveAmp: 0.72,
    waveChop: 0.82,
    waveSpeed: 0.92,
    eclipse: 1.0,
    auroraIntensity: 0.95,
    starIntensity: 0.96,
    updraftBoost: 1.2,
    lightningFreq: 0.0,
    exposure: 1.12,
    ambientIntensity: 0.42,
  },
  {
    id: 'iongale',
    name: 'Ion Gale',
    zenith: hexColor('#0e2f40'),
    horizon: hexColor('#5ca6aa'),
    sunColor: hexColor('#d8f8ff'),
    sunElevation: 20,
    sunAzimuth: -22,
    cloudColor: hexColor('#a2d2d8'),
    cloudShadow: hexColor('#1e4352'),
    cloudCoverage: 0.70,
    cloudDensity: 0.96,
    oceanDeep: hexColor('#031b26'),
    oceanShallow: hexColor('#0b5d69'),
    sssColor: hexColor('#3ef2cc'),
    fogColor: hexColor('#4f8f96'),
    fogDensity: 0.00038,
    foamTint: hexColor('#e6fbff'),
    biolumeColor: hexColor('#52ffdd'),
    biolumeIntensity: 0.72,
    rainIntensity: 0.34,
    windSpeed: 32.0,
    windAngle: 0.12,
    waveAmp: 1.42,
    waveChop: 1.22,
    waveSpeed: 1.32,
    eclipse: 0.25,
    auroraIntensity: 0.68,
    starIntensity: 0.45,
    updraftBoost: 1.85,
    lightningFreq: 0.12,
    exposure: 1.04,
    ambientIntensity: 0.60,
  },
];

export class WeatherDirector {
  constructor() {
    this.currentIndex = 0;
    this.targetIndex = 0;
    this.transitionProgress = 1.0;
    this.transitionDuration = 9.0;
    this.cycleDuration = 50.0; // Frequent weather transitions (~50s)
    this.cycleElapsed = 0.0;
    this.overrideIndex = -1; // Used by Photo Mode
    this.sunElevationOverride = null; // Used by Photo Mode

    this.lightningTimer = 4.0;
    this.lightningFlash = 0.0;
    this.lightningPos = new THREE.Vector3(320, 260, -480);
    this.pendingLightningStrike = null;

    this.state = this._clonePreset(WEATHER_PRESETS[0]);
    this.state.sunDir = new THREE.Vector3();
    this.state.windDir = new THREE.Vector2(1, 0);
    this.state.planetDir = new THREE.Vector3();
    this.onWeatherChange = null;

    this._syncVectors();
  }

  _clonePreset(p) {
    return {
      id: p.id,
      name: p.name,
      zenith: p.zenith.clone(),
      horizon: p.horizon.clone(),
      sunColor: p.sunColor.clone(),
      sunElevation: p.sunElevation,
      sunAzimuth: p.sunAzimuth,
      cloudColor: p.cloudColor.clone(),
      cloudShadow: p.cloudShadow.clone(),
      cloudCoverage: p.cloudCoverage,
      cloudDensity: p.cloudDensity,
      oceanDeep: p.oceanDeep.clone(),
      oceanShallow: p.oceanShallow.clone(),
      sssColor: p.sssColor.clone(),
      fogColor: p.fogColor.clone(),
      fogDensity: p.fogDensity,
      foamTint: p.foamTint.clone(),
      biolumeColor: p.biolumeColor.clone(),
      biolumeIntensity: p.biolumeIntensity,
      rainIntensity: p.rainIntensity,
      windSpeed: p.windSpeed,
      windAngle: p.windAngle,
      waveAmp: p.waveAmp,
      waveChop: p.waveChop,
      waveSpeed: p.waveSpeed,
      eclipse: p.eclipse,
      auroraIntensity: p.auroraIntensity,
      starIntensity: p.starIntensity,
      updraftBoost: p.updraftBoost,
      lightningFreq: p.lightningFreq,
      exposure: p.exposure,
      ambientIntensity: p.ambientIntensity,
    };
  }

  _lerpState(from, to, t) {
    const s = this.state;
    const e = smoothstep(clamp01(t));
    s.id = e > 0.5 ? to.id : from.id;
    s.name = e > 0.5 ? to.name : from.name;
    s.zenith.lerpColors(from.zenith, to.zenith, e);
    s.horizon.lerpColors(from.horizon, to.horizon, e);
    s.sunColor.lerpColors(from.sunColor, to.sunColor, e);
    s.cloudColor.lerpColors(from.cloudColor, to.cloudColor, e);
    s.cloudShadow.lerpColors(from.cloudShadow, to.cloudShadow, e);
    s.oceanDeep.lerpColors(from.oceanDeep, to.oceanDeep, e);
    s.oceanShallow.lerpColors(from.oceanShallow, to.oceanShallow, e);
    s.sssColor.lerpColors(from.sssColor, to.sssColor, e);
    s.fogColor.lerpColors(from.fogColor, to.fogColor, e);
    s.foamTint.lerpColors(from.foamTint, to.foamTint, e);
    s.biolumeColor.lerpColors(from.biolumeColor, to.biolumeColor, e);

    const mix = (a, b) => a + (b - a) * e;
    s.sunElevation = mix(from.sunElevation, to.sunElevation);
    s.sunAzimuth = mix(from.sunAzimuth, to.sunAzimuth);
    s.cloudCoverage = mix(from.cloudCoverage, to.cloudCoverage);
    s.cloudDensity = mix(from.cloudDensity, to.cloudDensity);
    s.fogDensity = mix(from.fogDensity, to.fogDensity);
    s.biolumeIntensity = mix(from.biolumeIntensity, to.biolumeIntensity);
    s.rainIntensity = mix(from.rainIntensity, to.rainIntensity);
    s.windSpeed = mix(from.windSpeed, to.windSpeed);
    s.windAngle = mix(from.windAngle, to.windAngle);
    s.waveAmp = mix(from.waveAmp, to.waveAmp);
    s.waveChop = mix(from.waveChop, to.waveChop);
    s.waveSpeed = mix(from.waveSpeed, to.waveSpeed);
    s.eclipse = mix(from.eclipse, to.eclipse);
    s.auroraIntensity = mix(from.auroraIntensity, to.auroraIntensity);
    s.starIntensity = mix(from.starIntensity, to.starIntensity);
    s.updraftBoost = mix(from.updraftBoost, to.updraftBoost);
    s.lightningFreq = mix(from.lightningFreq, to.lightningFreq);
    s.exposure = mix(from.exposure, to.exposure);
    s.ambientIntensity = mix(from.ambientIntensity, to.ambientIntensity);
  }

  _syncVectors() {
    const elevDeg =
      this.sunElevationOverride !== null
        ? this.sunElevationOverride
        : this.state.sunElevation;
    const elev = THREE.MathUtils.degToRad(elevDeg);
    const azim = THREE.MathUtils.degToRad(this.state.sunAzimuth);
    this.state.sunDir.set(
      Math.cos(elev) * Math.sin(azim),
      Math.sin(elev),
      -Math.cos(elev) * Math.cos(azim)
    ).normalize();

    this.state.windDir.set(
      Math.cos(this.state.windAngle),
      Math.sin(this.state.windAngle)
    );

    // Gas giant rests majestically off-sun in clear sky, sliding across sun during Eclipse.
    const restElev = THREE.MathUtils.degToRad(27);
    const restAzim = THREE.MathUtils.degToRad(-28);
    const restDir = new THREE.Vector3(
      Math.cos(restElev) * Math.sin(restAzim),
      Math.sin(restElev),
      -Math.cos(restElev) * Math.cos(restAzim)
    ).normalize();

    this.state.planetDir.copy(restDir).lerp(this.state.sunDir, this.state.eclipse).normalize();
  }

  setCycleDuration(seconds) {
    this.cycleDuration = seconds;
  }

  advanceWeather(instant = false) {
    const next = (this.targetIndex + 1) % WEATHER_PRESETS.length;
    this.transitionTo(next, instant);
  }

  transitionTo(index, instant = false) {
    const safeIdx = ((index % WEATHER_PRESETS.length) + WEATHER_PRESETS.length) % WEATHER_PRESETS.length;
    this.currentIndex = this.targetIndex;
    this.targetIndex = safeIdx;
    this.cycleElapsed = 0;
    if (instant) {
      this.currentIndex = safeIdx;
      this.transitionProgress = 1.0;
      this._lerpState(WEATHER_PRESETS[safeIdx], WEATHER_PRESETS[safeIdx], 1.0);
    } else {
      this.transitionProgress = 0.0;
    }
    this._syncVectors();
    if (this.onWeatherChange) {
      this.onWeatherChange(WEATHER_PRESETS[safeIdx]);
    }
  }

  setPhotoOverride(weatherIndex, sunElev) {
    this.overrideIndex = weatherIndex;
    this.sunElevationOverride = sunElev >= 0 ? sunElev : null;
    if (weatherIndex >= 0 && weatherIndex < WEATHER_PRESETS.length) {
      this._lerpState(WEATHER_PRESETS[weatherIndex], WEATHER_PRESETS[weatherIndex], 1.0);
    } else {
      this._lerpState(
        WEATHER_PRESETS[this.currentIndex],
        WEATHER_PRESETS[this.targetIndex],
        this.transitionProgress
      );
    }
    this._syncVectors();
  }

  clearPhotoOverride() {
    this.overrideIndex = -1;
    this.sunElevationOverride = null;
    this._lerpState(
      WEATHER_PRESETS[this.currentIndex],
      WEATHER_PRESETS[this.targetIndex],
      this.transitionProgress
    );
    this._syncVectors();
  }

  getCycleProgress() {
    if (this.cycleDuration <= 0) return 0;
    return clamp01(this.cycleElapsed / this.cycleDuration);
  }

  getTargetName() {
    if (this.overrideIndex >= 0) return WEATHER_PRESETS[this.overrideIndex].name;
    return WEATHER_PRESETS[this.targetIndex].name;
  }

  update(dt, playerPos, elapsedTime) {
    this.pendingLightningStrike = null;

    if (this.overrideIndex < 0) {
      if (this.cycleDuration > 0) {
        this.cycleElapsed += dt;
        if (this.cycleElapsed >= this.cycleDuration) {
          this.advanceWeather(false);
        }
      }

      if (this.transitionProgress < 1.0) {
        this.transitionProgress = Math.min(1.0, this.transitionProgress + dt / this.transitionDuration);
        this._lerpState(
          WEATHER_PRESETS[this.currentIndex],
          WEATHER_PRESETS[this.targetIndex],
          this.transitionProgress
        );
      }
    }

    // Subtle organic sun sway so sky stays alive
    if (this.sunElevationOverride === null && this.overrideIndex < 0) {
      this.state.sunDir.x += Math.sin(elapsedTime * 0.04) * 0.002;
    }
    this._syncVectors();

    // Decay lightning flash
    this.lightningFlash = Math.max(0.0, this.lightningFlash - dt * 3.6);

    if (this.state.lightningFreq > 0.01) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = (1.0 / this.state.lightningFreq) * (0.45 + Math.random() * 0.9);
        const angle = Math.random() * Math.PI * 2;
        const dist = 260 + Math.random() * 680;
        const x = playerPos.x + Math.cos(angle) * dist;
        const z = playerPos.z + Math.sin(angle) * dist;
        this.lightningPos.set(x, 300, z);
        this.lightningFlash = 1.0;
        this.pendingLightningStrike = new THREE.Vector3(x, 0, z);
      }
    }
  }
}
