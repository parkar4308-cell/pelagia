import * as THREE from 'three';
import './style.css';
import { WaveField } from './world/WaveField.js';
import { WeatherDirector } from './world/WeatherDirector.js';
import { createSkyDome } from './shaders/sky.glsl.js';
import { createOceanSurface } from './shaders/ocean.glsl.js';
import { PostProcessPipeline } from './engine/PostProcess.js';
import { LeviathanMesh } from './creature/LeviathanMesh.js';
import { LeviathanPhysics } from './creature/LeviathanPhysics.js';
import { ReinInput } from './input/ReinInput.js';
import { WorldStreamer, RESOURCE_META } from './world/WorldStreamer.js';
import { ResourceSystem } from './gameplay/ResourceSystem.js';
import { WeatherFX } from './fx/WeatherFX.js';
import { CombatFX } from './fx/CombatFX.js';
import { EncounterDirector } from './enemies/EncounterDirector.js';
import { CameraDirector } from './camera/CameraDirector.js';
import { AudioEngine } from './audio/AudioEngine.js';
import { HudController } from './ui/HudController.js';

const ORIGIN_RECENTER_DIST = 1400;

const QUALITY_PRESETS = {
  ultra: { dpr: 2.0, scale: 1.0, cloudSteps: 28, bloom: 0.72 },
  high: { dpr: 1.5, scale: 0.9, cloudSteps: 18, bloom: 0.65 },
  balanced: { dpr: 1.0, scale: 0.78, cloudSteps: 10, bloom: 0.52 },
};

class PelagiaGame {
  constructor() {
    this.canvas = document.getElementById('pelagia-canvas');
    this.started = false;
    this.elapsedTime = 0;
    this.qualityKey = 'high';
    this._lastTime = performance.now();
    this._wakeEmitTimer = 0;
    this._damageFlash = 0;
    this._shieldFlash = 0;
    this._hitstopTimer = 0;
    this._lastBiomeId = null;
    this._biomeCooldown = 0;
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();
    this._sunProj = new THREE.Vector3();

    this.photoParams = {
      fov: 58,
      roll: 0,
      sun: -1,
      bloom: 0.65,
      vignette: 0.28,
      grain: 0.03,
      weatherIdx: -1,
      pose: 'current',
      filter: 0,
      hideRider: false,
    };

    this._initRenderer();
    this._initSystems();
    this._initResize();

    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    const preset = QUALITY_PRESETS[this.qualityKey];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.dpr));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.4, 9000);

    // Three.js lights illuminating the Tulkun-bow leviathan & world monuments
    this.sunLight = new THREE.DirectionalLight('#fff1ce', 2.4);
    this.scene.add(this.sunLight);
    this.hemiLight = new THREE.HemisphereLight('#7fd4d8', '#083244', 0.92);
    this.scene.add(this.hemiLight);
    this.fillLight = new THREE.DirectionalLight('#4deee0', 0.55);
    this.fillLight.position.set(-20, -15, 30);
    this.scene.add(this.fillLight);

    this.post = new PostProcessPipeline(this.renderer, window.innerWidth, window.innerHeight);
    this.post.resize(window.innerWidth, window.innerHeight, preset.scale);
  }

  _initSystems() {
    this.waveField = new WaveField();
    this.weather = new WeatherDirector();
    this.sky = createSkyDome();
    this.sky.uniforms.uCloudSteps.value = QUALITY_PRESETS[this.qualityKey].cloudSteps;
    this.scene.add(this.sky.mesh);

    this.ocean = createOceanSurface(this.waveField);
    this.scene.add(this.ocean.mesh);

    this.resources = new ResourceSystem();
    this.leviathan = new LeviathanMesh(this.scene);
    this.leviathan.setPalette(this.resources.state.palette);
    this.leviathan.syncBaseModules(this.resources.state.modules);
    this.leviathan.syncBarnacles(this.resources.state.cleanliness);

    this.physics = new LeviathanPhysics();
    this.physics.maxDiveDepth = -74;
    this.world = new WorldStreamer(this.scene);
    this.fx = new WeatherFX(this.scene);
    this.combatFX = new CombatFX(this.scene);
    this.camDir = new CameraDirector(this.camera, this.canvas);
    this.audio = new AudioEngine();
    this.input = new ReinInput(this.canvas);
    this.encounters = new EncounterDirector(this.scene, {
      combatFX: this.combatFX,
      audio: this.audio,
      camDir: this.camDir,
      onEvent: (ev) => this._handleEncounterEvent(ev),
    });
    this.encounters.setMode(this.resources.state.voyageMode);

    this.weather.onWeatherChange = (preset) => {
      if (this.started && !this.camDir.photoMode) {
        this.hud.showToast(`Weather shifting · ${preset.name}`, 'amber');
      }
    };

    this.hud = new HudController({
      onStart: () => {
        this.started = true;
        this.input.enabled = true;
        this.audio.init();
        this.audio.playWhaleSong(1.0);
        this.hud.showToast('Carve with Left & Right Click · Space to Breach · H Apex Horn');
      },
      onAnchorToggle: () => this._handleAnchorToggle(),
      onChallenge: () => this._challengeApex(),
      onSonar: () => this._triggerSonar(),
      onCameraCycle: () => {
        const mode = this.camDir.cycleMode();
        const names = { chase: 'Rider Chase', shoulder: 'Maker Hook Shoulder', vista: 'Cinematic Vista', crest: 'Bow Crest' };
        this.hud.showToast(`Camera: ${names[mode]}`);
      },
      onWeatherShift: () => {
        this.weather.advanceWeather(false);
      },
      onPhotoToggle: () => this._togglePhotoMode(),
      onCampStateChange: (open, tab) => {
        this.input.blockedByUI = open;
        this.camDir.caretakeActive = open && tab === 'caretake';
        if (open) {
          this._refreshCamp();
        }
      },
      onTabChange: (tab) => {
        this.camDir.caretakeActive = this.hud.campOpen && tab === 'caretake';
      },
      onRefreshCamp: () => this._refreshCamp(),
      onHarvestSide: (side) => this._harvestSide(side),
      onBrush: () => {
        this.audio.init();
        const res = this.resources.brushBarnacles(this.physics);
        this.leviathan.syncBarnacles(res.cleanliness);
        this.leviathan.biolumeBoost = 1.1;
        this.fx.spawnSprayBurst(this.physics.position, 28, 10, 12);
        this.audio.playChime(660, 3);
        this.hud.showToast(res.cleaned ? 'Barnacles cleared · Bioluminescence restored!' : 'Hull already gleaming clean', 'amber');
        this._refreshCamp();
      },
      onSing: () => {
        this.audio.init();
        this.resources.harmonizeSong(this.physics);
        this.leviathan.biolumeBoost = 1.4;
        this.audio.playWhaleSong(1.12);
        this.fx.triggerSonar(this.physics.position, this.resources.getSonarRange());
        this.hud.showToast('Harmonized Whale-Song · Stamina & Bond lifted');
        this._refreshCamp();
      },
      onFeedMeal: (idx) => {
        this.audio.init();
        const res = this.resources.feedMeal(idx, this.physics);
        if (res) {
          this.leviathan.biolumeBoost = 1.25;
          this.audio.playChime(523, 4);
          this.hud.showToast(`Fed ${res.meal.label} · ${res.buff.label} active!`, 'amber');
          this._refreshCamp();
        }
      },
      onCookFinish: (recipeId, quality) => {
        this.audio.init();
        const meal = this.resources.cookRecipe(recipeId, quality);
        if (meal) {
          this.audio.playChime(quality === 'delicious' ? 784 : 523, quality === 'delicious' ? 4 : 2);
          this.hud.showToast(`Cooked ${meal.label}!`, quality === 'delicious' ? 'amber' : '');
          this._refreshCamp();
        }
      },
      onSelectPalette: (id) => {
        if (this.resources.setPalette(id)) {
          this.leviathan.setPalette(id);
          this.leviathan.biolumeBoost = 1.2;
          this.audio.playChime(698, 2);
          this._refreshCamp();
        }
      },
      onUpgradeModule: (id) => {
        const res = this.resources.upgradeModule(id);
        if (res) {
          this.leviathan.syncBaseModules(this.resources.state.modules);
          this.leviathan.biolumeBoost = 1.4;
          this.audio.playChime(440, 4);
          this.hud.showToast(`Constructed ${res.module.name} Lv ${res.level}!`, 'amber');
          this._refreshCamp();
        }
      },
      onQualityChange: (q) => this._applyQuality(q),
      onVoyageModeChange: (mode) => {
        const active = this.resources.setVoyageMode(mode);
        this.encounters.setMode(active);
        const labels = { adventure: 'Adventure', apex: 'Apex Hunt', peaceful: 'Peaceful Voyage' };
        this.hud.showToast(`Voyage Mode: ${labels[active] || active}`, 'amber');
      },
      onWeatherPaceChange: (sec) => this.weather.setCycleDuration(sec),
      onVolumeChange: (v) => this.audio.setVolume(v),
      onMuteChange: (m) => this.audio.setMuted(m),
      onResetSave: () => {
        this.resources.resetSave();
        this.leviathan.setPalette('sapphire');
        this.leviathan.syncBaseModules(this.resources.state.modules);
        this.leviathan.syncBarnacles(this.resources.state.cleanliness);
        this.encounters.setMode(this.resources.state.voyageMode);
        this.hud.setVoyageModeUI(this.resources.state.voyageMode);
        this._damageFlash = 0;
        this._shieldFlash = 0;
        this._refreshCamp();
      },
      onPhotoParams: (params) => this._applyPhotoParams(params),
      onCapturePNG: () => this.post.capturePNG(this.scene, this.camera),
      getWeatherName: () => this.weather.getTargetName(),
    });
    this.hud.setVoyageModeUI(this.resources.state.voyageMode);

    // Hook up Input callbacks
    this.input.bindTouchControls(
      document.getElementById('touch-left-rein'),
      document.getElementById('touch-right-rein'),
      document.getElementById('touch-breach-btn')
    );
    this.input.onAnchorToggle = () => this._handleAnchorToggle();
    this.input.onCampToggle = () => this.hud.toggleCamp();
    this.input.onSonar = () => this._triggerSonar();
    this.input.onCameraCycle = () => {
      const m = this.camDir.cycleMode();
      this.hud.showToast(`Camera: ${m}`);
    };
    this.input.onWeatherShift = () => this.weather.advanceWeather(false);
    this.input.onPhotoToggle = () => this._togglePhotoMode();
    this.input.onHarvestSide = (side) => {
      if (this.physics.state === 'ANCHORED_DRIFT' || this._nearestNearbyNodes() > 0 || this.encounters.enemies.length > 0) {
        this._harvestSide(side);
      }
    };

    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyH' || e.repeat) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (!this.started || this.camDir.photoMode || this.hud.campOpen) return;
      this._challengeApex();
    });
  }

  _challengeApex() {
    if (!this.started || this.camDir.photoMode) return;
    this.audio.init();
    this.encounters.summonApexNow(this.physics, this.waveField);
  }

  _handleEncounterEvent(ev) {
    if (!ev) return;
    switch (ev.type) {
      case 'loot': {
        const qty = ev.qty || 1;
        this.resources.addResource(ev.resource, qty);
        this.hud.showToast(`+${qty} ${RESOURCE_META[ev.resource]?.name || ev.resource}`, 'amber');
        if (this.hud.campOpen) this._refreshCamp();
        break;
      }
      case 'toast':
        this.hud.showToast(ev.message, ev.style || '');
        break;
      case 'codex': {
        const entry = this.resources.unlockCodex(ev.entryId);
        if (entry) {
          this.hud.showToast(`Codex Recorded: ${entry.title}`, 'amber');
          if (this.hud.campOpen) this._refreshCamp();
        }
        break;
      }
      case 'damage':
        this._damageFlash = 0.85;
        break;
      case 'shield':
        this._shieldFlash = 1.0;
        this.leviathan.triggerShieldPulse();
        this.audio.playSonicStun();
        break;
      case 'hitstop':
        this._hitstopTimer = Math.max(this._hitstopTimer, ev.duration || 0.11);
        break;
      case 'bossDefeated':
        this.resources.state.leviathansSlain = (this.resources.state.leviathansSlain || 0) + 1;
        this.resources.gainBondXP(65);
        this.resources.save();
        this.audio.playWaygateChime();
        this.hud.showToast(`Apex Rival Bested: ${ev.name}! +65 Bond XP`, 'amber');
        if (this.hud.campOpen) this._refreshCamp();
        break;
      default:
        break;
    }
  }

  _nearestNearbyNodes() {
    return this.world.countNearbyNodes(this.physics.position, this.resources.getGrappleRange(), this._tmpA);
  }

  _handleAnchorToggle() {
    if (!this.started || this.camDir.photoMode) return;
    this.audio.init();
    const anchored = this.physics.toggleAnchor();
    if (anchored) {
      this.audio.playSplash(0.5);
      this.fx.spawnSprayBurst(this.physics.position, 28, 12, 8);
      this.hud.setCampOpen(true);
      this.hud.showToast('Anchored · Harvest, Cook, Caretake & Build');
    } else {
      this.hud.setCampOpen(false);
      this.hud.showToast('Reins cast · Underway!');
    }
  }

  _triggerSonar() {
    if (!this.started) return;
    this.audio.init();
    this.audio.playWhaleSong(1.0);
    this.leviathan.biolumeBoost = 1.15;
    const sonarRange = this.resources.getSonarRange();
    this.fx.triggerSonar(this.physics.position, sonarRange);
    this.encounters.onPlayerSonar(this.physics.position, sonarRange, this.physics);
    const ns = this.world.findNearestSanctuary(this.physics.position, this._tmpA);
    if (ns) {
      this.hud.showToast(`Sonar echo: ${ns.sanctuary.label} (${Math.round(ns.dist)}m)`);
    }
    // Distant whale answer echo after 1.6s!
    setTimeout(() => this.audio.playWhaleSong(0.76), 1600);
  }

  _harvestSide(side) {
    const range = this.resources.getGrappleRange();
    const hookRes = this.encounters.onPlayerHook(side, this.physics, range);
    if (hookRes?.hit && hookRes.targetPos) {
      this.leviathan.triggerGrapple(side, hookRes.targetPos);
      this.audio.playChime(587, 2);
      if (this.hud.campOpen) this._refreshCamp();
    }
    const harvested = this.world.harvestNodesInRange(this.physics.position, range, side, this.physics.yaw, this._tmpA);
    if (harvested.length === 0) return;
    for (const h of harvested) {
      this.resources.addResource(h.type, 1);
      this.resources.gainBondXP(6);
      this.leviathan.triggerGrapple(h.side, h.pos);
      this.audio.playChime(659, 2);
      this.hud.showToast(`Hooked +1 ${RESOURCE_META[h.type]?.name || h.type}`);
    }
    if (this.hud.campOpen) this._refreshCamp();
  }

  _refreshCamp() {
    const count = this.world.countNearbyNodes(this.physics.position, this.resources.getGrappleRange(), this._tmpA);
    const ns = this.world.findNearestSanctuary(this.physics.position, this._tmpB);
    const label = ns && ns.dist < ns.sanctuary.radius * 1.4 ? ns.sanctuary.label : null;
    this.hud.refreshCampUI(this.resources, this.physics, count, label);
  }

  _togglePhotoMode() {
    if (!this.started) return;
    const entering = !this.camDir.photoMode;
    this.camDir.setPhotoMode(entering, this.physics.position, this.physics.yaw);
    this.hud.setPhotoMode(entering);
    this.input.blockedByUI = entering;
    if (entering) {
      this._applyPhotoParams(this.photoParams);
    } else {
      this.weather.clearPhotoOverride();
      this.leviathan.poseOverride = 'current';
      this.leviathan.setRiderVisible(true);
      this.post.compositeMat.uniforms.uFilterMode.value = 0;
      this.post.compositeMat.uniforms.uBloomStrength.value = QUALITY_PRESETS[this.qualityKey].bloom;
      this.post.compositeMat.uniforms.uVignette.value = 0.28;
      this.post.compositeMat.uniforms.uGrain.value = 0.025;
    }
  }

  _applyPhotoParams(params) {
    this.photoParams = { ...this.photoParams, ...params };
    this.camDir.photoFov = this.photoParams.fov;
    this.camDir.photoRoll = this.photoParams.roll;
    this.weather.setPhotoOverride(this.photoParams.weatherIdx, this.photoParams.sun);
    this.leviathan.poseOverride = this.photoParams.pose;
    this.leviathan.setRiderVisible(!this.photoParams.hideRider);
    this.post.compositeMat.uniforms.uBloomStrength.value = this.photoParams.bloom;
    this.post.compositeMat.uniforms.uVignette.value = this.photoParams.vignette;
    this.post.compositeMat.uniforms.uGrain.value = this.photoParams.grain;
    this.post.compositeMat.uniforms.uFilterMode.value = this.photoParams.filter;
  }

  _applyQuality(qKey) {
    this.qualityKey = qKey;
    const p = QUALITY_PRESETS[qKey] || QUALITY_PRESETS.high;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.dpr));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.post.resize(window.innerWidth, window.innerHeight, p.scale);
    this.sky.uniforms.uCloudSteps.value = p.cloudSteps;
    this.post.compositeMat.uniforms.uBloomStrength.value = p.bloom;
  }

  _initResize() {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const p = QUALITY_PRESETS[this.qualityKey];
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      this.post.resize(w, h, p.scale);
    });
  }

  _recenterIfNeeded() {
    const px = this.physics.position.x;
    const pz = this.physics.position.z;
    if (Math.hypot(px, pz) > ORIGIN_RECENTER_DIST) {
      const dx = Math.round(px / 100) * 100;
      const dz = Math.round(pz / 100) * 100;
      this.physics.shiftOrigin(dx, dz);
      this.leviathan.shiftOrigin(dx, dz);
      this.world.shiftOrigin(dx, dz);
      this.ocean.shiftOrigin(dx, dz);
      this.fx.shiftOrigin(dx, dz);
      this.combatFX.shiftOrigin(dx, dz);
      this.encounters.shiftOrigin(dx, dz);
      this.camDir.shiftOrigin(dx, dz);
      this.waveField.applyOriginShift(dx, dz);
    }
  }

  _syncShaderUniforms() {
    const ws = this.weather.state;
    const su = this.sky.uniforms;
    su.uTime.value = this.elapsedTime;
    su.uWorldOffset.value.copy(this.waveField.worldOffset);
    su.uSunDir.value.copy(ws.sunDir);
    su.uPlanetDir.value.copy(ws.planetDir);
    su.uZenith.value.copy(ws.zenith);
    su.uHorizon.value.copy(ws.horizon);
    su.uSunColor.value.copy(ws.sunColor);
    su.uCloudColor.value.copy(ws.cloudColor);
    su.uCloudShadow.value.copy(ws.cloudShadow);
    su.uCloudCoverage.value = ws.cloudCoverage;
    su.uCloudDensity.value = ws.cloudDensity;
    su.uEclipse.value = ws.eclipse;
    su.uAurora.value = ws.auroraIntensity;
    su.uStars.value = ws.starIntensity;
    su.uLightningFlash.value = this.weather.lightningFlash;
    su.uLightningPos.value.copy(this.weather.lightningPos);
    su.uWindDir.value.copy(ws.windDir);
    su.uWindSpeed.value = ws.windSpeed;
    su.uOceanDeep.value.copy(ws.oceanDeep);
    su.uBiolumeColor.value.copy(ws.biolumeColor);

    const ou = this.ocean.uniforms;
    ou.uWaveTime.value = this.waveField.waveTime;
    ou.uAmpScale.value = this.waveField.amplitudeScale;
    ou.uChopScale.value = this.waveField.chopScale;
    ou.uSunDir.value.copy(ws.sunDir);
    ou.uPlanetDir.value.copy(ws.planetDir);
    ou.uSunColor.value.copy(ws.sunColor);
    ou.uZenith.value.copy(ws.zenith);
    ou.uHorizon.value.copy(ws.horizon);
    ou.uCloudColor.value.copy(ws.cloudColor);
    ou.uOceanDeep.value.copy(ws.oceanDeep);
    ou.uOceanShallow.value.copy(ws.oceanShallow);
    ou.uSssColor.value.copy(ws.sssColor);
    ou.uFogColor.value.copy(ws.fogColor);
    ou.uFogDensity.value = ws.fogDensity;
    ou.uFoamTint.value.copy(ws.foamTint);
    ou.uBiolumeColor.value.copy(ws.biolumeColor);
    ou.uBiolumeIntensity.value = ws.biolumeIntensity;
    ou.uEclipse.value = ws.eclipse;
    ou.uLightningFlash.value = this.weather.lightningFlash;
    ou.uLightningPos.value.copy(this.weather.lightningPos);

    const sonar = this.fx.getSonarUniforms();
    ou.uSonarOrigin.value.copy(sonar.origin);
    ou.uSonarRadius.value = sonar.radius;
    ou.uSonarAlpha.value = sonar.alpha;

    // Sync Three.js directional/hemi lights to weather
    this.sunLight.position.copy(ws.sunDir).multiplyScalar(320);
    this.sunLight.color.copy(ws.sunColor);
    this.sunLight.intensity = 1.65 + (1 - ws.eclipse * 0.55) * 0.9 + this.weather.lightningFlash * 1.4;
    this.hemiLight.color.copy(ws.horizon);
    this.hemiLight.groundColor.copy(ws.oceanDeep);
    this.hemiLight.intensity = ws.ambientIntensity * 1.25;

    // Grid-snap ocean surface XZ around camera to prevent vertex shimmer
    const snap = 24;
    ou.uCenterSnap.value.set(
      Math.floor(this.camera.position.x / snap) * snap,
      Math.floor(this.camera.position.z / snap) * snap
    );
    this.sky.mesh.position.set(this.camera.position.x, 0, this.camera.position.z);

    // Post-process dynamic effects
    const cu = this.post.compositeMat.uniforms;
    cu.uTime.value = this.elapsedTime;
    cu.uExposure.value = ws.exposure;
    cu.uSpeedFactor.value = Math.min(1, Math.max(0, (this.physics.speed - 28) / 50));
    cu.uCavitation.value = this.physics.cavitationLevel;
    cu.uWetness.value = this.physics.wetness;
    cu.uRain.value = ws.rainIntensity;
    const camWaveH = this.waveField.sampleHeight(this.camera.position.x, this.camera.position.z);
    const camDepth = camWaveH - this.camera.position.y;
    cu.uUnderwaterDepth.value = camDepth > 0 ? Math.min(1, camDepth / 18) : 0;
    cu.uDeepTint.value.copy(ws.oceanDeep);
    cu.uCausticColor.value.copy(ws.sssColor);

    // Project sun direction to screen UV for crepuscular god-rays
    this._sunProj.copy(ws.sunDir).multiplyScalar(3000).add(this.camera.position);
    this._sunProj.project(this.camera);
    const inFront = this._sunProj.z >= -1 && this._sunProj.z <= 1;
    const sunX = this._sunProj.x * 0.5 + 0.5;
    const sunY = this._sunProj.y * 0.5 + 0.5;
    if (cu.uSunScreenPos) cu.uSunScreenPos.value.set(sunX, sunY);
    let sunVis = 0;
    if (inFront && camDepth <= 4) {
      const edgeX = Math.max(0, 1 - Math.max(0, Math.abs(this._sunProj.x) - 0.85) / 0.65);
      const edgeY = Math.max(0, 1 - Math.max(0, Math.abs(this._sunProj.y) - 0.85) / 0.65);
      const depthFade = camDepth > 0 ? Math.max(0, 1 - camDepth / 4) : 1;
      sunVis = edgeX * edgeY * depthFade * (1 - ws.eclipse * 0.55);
    }
    if (cu.uSunVisible) cu.uSunVisible.value = sunVis;
    if (cu.uDamageFlash) cu.uDamageFlash.value = this.camDir.photoMode ? 0 : this._damageFlash;
    if (cu.uShieldFlash) cu.uShieldFlash.value = this.camDir.photoMode ? 0 : this._shieldFlash;
  }

  _loop(now) {
    requestAnimationFrame(this._loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) * 0.001));
    this._lastTime = now;

    // Photo Mode freezes simulation completely while letting camera orbit & shaders adjust!
    if (this.camDir.photoMode) {
      this.camDir.update(rawDt, this.physics, false, this.elapsedTime);
      const pmWaveH = this.waveField.sampleHeight(this.physics.position.x, this.physics.position.z);
      const pmUnder = Math.max(0, Math.min(1, (pmWaveH - this.physics.position.y) / 10));
      this.leviathan.update(0.0001, this.elapsedTime, this.physics, this.input, this.weather.state, this.resources.state.bondLevel, pmUnder);
      this._syncShaderUniforms();
      this.post.render(this.scene, this.camera);
      return;
    }

    // Smooth decay of vignette flashes and biome debounce timer
    this._damageFlash = Math.max(0, this._damageFlash - rawDt * 1.9);
    this._shieldFlash = Math.max(0, this._shieldFlash - rawDt * 1.4);
    this._biomeCooldown = Math.max(0, this._biomeCooldown - rawDt);

    // Epic slow-mo hangtime during supersonic Mega-Breach apex & crisp combat hitstop
    let timeScale = this.physics.slowMoTimer > 0 ? 0.45 : 1.0;
    if (this._hitstopTimer > 0) {
      this._hitstopTimer = Math.max(0, this._hitstopTimer - rawDt);
      timeScale = 0.08;
    }
    const dt = rawDt * timeScale;
    this.elapsedTime += dt;

    // Keep live cooking minigame silky smooth
    this.hud.updateCooking(rawDt);

    // Update weather & shared Gerstner waves
    this.weather.update(dt, this.physics.position, this.elapsedTime);
    const ws = this.weather.state;
    this.waveField.update(dt, ws.waveAmp, ws.waveChop, ws.waveSpeed);

    if (this.weather.pendingLightningStrike) {
      this.fx.spawnLightning(this.weather.pendingLightningStrike);
      this.audio.playThunder();
    }

    // On title screen: graceful auto-cruise over live alien ocean!
    if (!this.started) {
      this.physics.yaw = Math.sin(this.elapsedTime * 0.08) * 0.25;
      this.physics.speed = 18;
      this.physics.position.y = this.waveField.sampleHeight(this.physics.position.x, this.physics.position.z) + 0.55;
      this._wakeEmitTimer += dt;
      if (this._wakeEmitTimer > 0.14) {
        this._wakeEmitTimer = 0;
        this.ocean.emitWake(this.physics.position.x, this.physics.position.z, 0.9);
      }
      this.ocean.updateWakes(dt);
      this.leviathan.update(dt, this.elapsedTime, this.physics, this.input, ws, 1, 0);
      this.world.update(dt, this.elapsedTime, this.physics.position, 1);
      this.leviathan.getWingtipWorldPositions(this._tmpA, this._tmpB);
      this.fx.update(dt, this.elapsedTime, this.camera.position, this.physics, ws, this._tmpA, this._tmpB);
      this.combatFX.update(dt, this.elapsedTime);
      this.camDir.update(rawDt, this.physics, true, this.elapsedTime);
      this._syncShaderUniforms();
      this.post.render(this.scene, this.camera);
      return;
    }

    // Active Gameplay Update
    this.input.update(rawDt);
    const buffMods = this.resources.getBuffMods();
    this.physics.update(dt, this.input, this.waveField, ws, this.resources.state.modules, buffMods);

    if (this.physics.justBreached) {
      this.audio.playSplash(1.0);
      this.audio.playWhaleSong(1.08);
      this.fx.spawnSprayBurst(this.physics.position, 90, 22, 34);
      this.ocean.emitWake(this.physics.position.x, this.physics.position.z, 1.5);
    }
    if (this.physics.justSplashed) {
      this.audio.playSplash(this.physics.splashIntensity);
      this.fx.spawnSprayBurst(this.physics.position, 65, 18, 22 * this.physics.splashIntensity);
      this.ocean.emitWake(this.physics.position.x, this.physics.position.z, 1.3);
    }

    // Wake emitter scaled by speed & bioluminescence
    this._wakeEmitTimer += dt;
    if (this._wakeEmitTimer >= 0.08 && this.physics.altitude > -3 && this.physics.altitude < 6) {
      this._wakeEmitTimer = 0;
      const intensity = Math.min(1.4, 0.35 + this.physics.speed * 0.032);
      this.ocean.emitWake(this.physics.position.x, this.physics.position.z, intensity);
    }
    this.ocean.updateWakes(dt);

    // Passive on-the-move salvage magnetism boosted by Dorsal Base Winch!
    const passiveRange = 16 + (this.resources.state.modules.winch || 0) * 11;
    const autoHits = this.world.harvestNodesInRange(this.physics.position, passiveRange, 'all', this.physics.yaw, this._tmpC);
    for (const h of autoHits) {
      this.resources.addResource(h.type, 1);
      this.resources.gainBondXP(5);
      this.leviathan.triggerGrapple(h.side, h.pos);
      this.audio.playChime(700, 1);
      this.hud.showToast(`Snagged +1 ${RESOURCE_META[h.type]?.name || h.type}`);
    }

    const hit = this.world.checkWorldInteractions(this.physics, this._tmpC);
    if (hit === 'windring') {
      this.audio.playChime(880, 3);
      this.leviathan.biolumeBoost = 0.85;
      this.hud.showToast('Wind Ring Boost!');
    } else if (hit === 'waygate') {
      this.physics.stamina = Math.min(this.physics.maxStamina, this.physics.stamina + 5);
      this.resources.addResource('astralShards', 1);
      this.resources.gainBondXP(25);
      this.audio.playWaygateChime();
      this.leviathan.triggerShieldPulse();
      this._shieldFlash = Math.max(this._shieldFlash, 0.55);
      this.combatFX.spawnShockwave(this.physics.position, '#f5c869', 64, 0.9);
      const entry = this.resources.unlockCodex('astral_waygate');
      this.hud.showToast(
        entry ? 'Astral Waygate Slingshot! +1 Astral Shard · Codex Unlocked' : 'Astral Waygate Slingshot! +1 Astral Shard',
        'amber'
      );
      if (this.hud.campOpen) this._refreshCamp();
    } else if (hit === 'vent') {
      this.physics.stamina = Math.min(this.physics.maxStamina, this.physics.stamina + 12);
      this.physics.velocity.y += 4;
      this.hud.showToast('Hydrothermal Vent Plume · Stamina lifted');
    }

    // Biome discovery banner & Codex unlocks (4s debounce between transitions)
    if (typeof this.world.getCurrentBiomeInfo === 'function') {
      const biome = this.world.getCurrentBiomeInfo(this.physics);
      if (biome && biome.id !== this._lastBiomeId && this._biomeCooldown <= 0) {
        const isFirst = this._lastBiomeId === null;
        this._lastBiomeId = biome.id;
        this._biomeCooldown = 4.0;
        if (!isFirst || biome.id !== 'pelagic_sea') {
          this.hud.showBiomeBanner(biome.name, biome.subtitle);
        }
        const entry = biome.codexId ? this.resources.unlockCodex(biome.codexId) : null;
        if (entry) {
          this.hud.showToast(`Codex Recorded: ${entry.title}`, 'amber');
          if (this.hud.campOpen) this._refreshCamp();
        }
      }
    }

    this.resources.update(dt, this.physics, ws);
    this.leviathan.syncBarnacles(this.resources.state.cleanliness);
    const waveH = this.waveField.sampleHeight(this.physics.position.x, this.physics.position.z);
    const underAmt = Math.max(0, Math.min(1, (waveH - this.physics.position.y) / 10));
    this.leviathan.update(dt, this.elapsedTime, this.physics, this.input, ws, this.resources.state.bondLevel, underAmt);
    this.world.update(dt, this.elapsedTime, this.physics.position, this.resources.state.bondLevel);

    const nearest = this.world.findNearestSanctuary(this.physics.position, this._tmpC);
    const inSafeSanctuary = Boolean(nearest && nearest.dist < nearest.sanctuary.radius);

    this.encounters.update(
      dt,
      this.elapsedTime,
      this.physics,
      this.input,
      this.waveField,
      ws,
      this.resources.state.modules,
      buffMods,
      inSafeSanctuary
    );
    this.combatFX.update(dt, this.elapsedTime);

    const activeBoss = this.encounters.getActiveBoss();
    const threatPips = this.encounters.getThreatPips(this.physics.position);

    this.leviathan.getWingtipWorldPositions(this._tmpA, this._tmpB);
    this.fx.update(dt, this.elapsedTime, this.camera.position, this.physics, ws, this._tmpA, this._tmpB);
    this.camDir.update(rawDt, this.physics, false, this.elapsedTime, activeBoss?.position || null);

    const camUnderwater = this.camera.position.y < this.waveField.sampleHeight(this.camera.position.x, this.camera.position.z);
    this.audio.setCombatIntensity(activeBoss ? 1.0 : 0.0);
    this.audio.update(dt, this.physics, ws, this.input, camUnderwater);

    this.hud.updateFrame(this.physics, this.weather, this.input, this.resources, nearest, {
      boss: activeBoss,
      threatPips,
      isTethered: this.encounters.isTethered(),
    });

    this._recenterIfNeeded();
    this._syncShaderUniforms();
    this.post.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__PELAGIA__ = new PelagiaGame();
});
