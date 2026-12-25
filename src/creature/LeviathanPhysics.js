import * as THREE from 'three';

/**
 * Weighty, joyful 5-state locomotion controller for the Tulkun-bow Sky-Leviathan:
 * SURFACE_SKIM, DEEP_DIVE (+ Bow Horn Supercavitation!), BREACH_LAUNCH, SKY_SOAR, ANCHORED_DRIFT.
 */
export class LeviathanPhysics {
  constructor() {
    this.position = new THREE.Vector3(0, 1.5, 0);
    this.velocity = new THREE.Vector3(0, 0, -18);
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.speed = 18; // m/s (multiply by 1.94 for knots)
    this.altitude = 0; // relative to live wave height (+ sky / - deep)
    this.state = 'SURFACE_SKIM';

    this.stamina = 100;
    this.maxStamina = 100;
    this.vitality = 100;

    this.cavitationLevel = 0; // 0..1 underwater bow supercavitation
    this.slowMoTimer = 0; // Brief epic hangtime on mega-breach apex
    this.wetness = 0;
    this.distanceMeters = 0;
    this.maxDiveDepth = -62;
    this.maxAltitude = 240;

    this.inUpdraft = false;
    this.lastWaveHeight = 0;
    this.justBreached = false;
    this.justSplashed = false;
    this.splashIntensity = 0;
  }

  toggleAnchor() {
    if (this.state === 'ANCHORED_DRIFT') {
      this.state = this.altitude < -2.2 ? 'DEEP_DIVE' : this.altitude > 6.0 ? 'SKY_SOAR' : 'SURFACE_SKIM';
      return false;
    } else {
      this.state = 'ANCHORED_DRIFT';
      this.cavitationLevel = 0;
      return true;
    }
  }

  boostSpeed(amount, staminaRestore = 24) {
    this.speed = Math.min(82, this.speed + amount);
    this.stamina = Math.min(this.maxStamina, this.stamina + staminaRestore);
  }

  update(dt, input, waveField, weatherState, upgrades, buffMods = {}) {
    this.justBreached = false;
    this.justSplashed = false;
    this.splashIntensity = 0;
    this.inUpdraft = false;

    const hornBonus = 1 + (upgrades.hornPlate || 0) * 0.14;
    const winchTurn = 1 + (upgrades.winch || 0) * 0.12;
    const sailEfficiency = Math.max(0.5, 1 - (upgrades.sail || 0) * 0.15);
    const buffSpeed = buffMods.speedMult || 1.0;
    const buffStamina = buffMods.staminaRegen || 1.0;
    const buffDrain = buffMods.drainMult || 1.0;

    this.maxStamina = 100 + (upgrades.sail || 0) * 20 + (upgrades.hornPlate || 0) * 15;

    const wave = waveField.sample(this.position.x, this.position.z);
    this.lastWaveHeight = wave.height;
    const prevAlt = this.altitude;

    // Steering from Left / Right Maker Hooks
    const steer = input.leftPull - input.rightPull; // + left turn (+yaw), - right turn (-yaw)
    const turnRate = (this.state === 'SKY_SOAR' ? 1.08 : this.state === 'DEEP_DIVE' ? 1.18 : 1.32) * winchTurn;
    this.yaw += steer * turnRate * dt;

    // Epic apex slow-mo decay
    if (this.slowMoTimer > 0) this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
    this.wetness = Math.max(0, this.wetness - dt * 0.45);

    // State transitions & dynamics
    if (this.state === 'ANCHORED_DRIFT') {
      this.speed += (0 - this.speed) * Math.min(1, dt * 3.5);
      this.cavitationLevel = Math.max(0, this.cavitationLevel - dt * 2.5);
      // Float calmly either on surface or hovering gently in sky
      const targetY = this.altitude > 10 ? this.position.y + Math.sin(waveField.waveTime * 0.9) * 0.08 : wave.height + 0.55;
      this.position.y += (targetY - this.position.y) * Math.min(1, dt * 2.8);
      this.pitch += (0 - this.pitch) * Math.min(1, dt * 3.0);
      this.roll += (0 - this.roll) * Math.min(1, dt * 3.0);
      this.stamina = Math.min(this.maxStamina, this.stamina + dt * 22 * buffStamina);
      this.vitality = Math.min(100, this.vitality + dt * (2.5 + (upgrades.shrine || 0) * 1.4));
    } else if (this.state === 'SURFACE_SKIM') {
      const targetSpeed = (16 + input.surge * 22 + input.spurImpulse * 9) * buffSpeed;
      this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 2.2);
      this.cavitationLevel = Math.max(0, this.cavitationLevel - dt * 3.0);
      this.stamina = Math.min(this.maxStamina, this.stamina + dt * 11 * buffStamina);

      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      this.position.x += forwardX * this.speed * dt;
      this.position.z += forwardZ * this.speed * dt;
      this.velocity.set(forwardX * this.speed, 0, forwardZ * this.speed);

      const newWave = waveField.sample(this.position.x, this.position.z);
      const targetY = newWave.height + 0.45;
      this.position.y += (targetY - this.position.y) * Math.min(1, dt * 7.5);
      const wavePitch = Math.atan2(
        newWave.normal.z * -forwardZ + newWave.normal.x * -forwardX,
        newWave.normal.y
      );
      this.pitch += (wavePitch * 0.48 - this.pitch) * Math.min(1, dt * 5.0);
      this.roll += (steer * 0.36 - this.roll) * Math.min(1, dt * 5.0);

      // Dive beneath waves
      if (input.dive > 0.35) {
        this.state = 'DEEP_DIVE';
        this.velocity.y = -11;
        this.pitch = -0.35;
        this.wetness = 0.85;
        this.justSplashed = true;
        this.splashIntensity = 0.5;
      }
      // Breach launch into sky!
      else if (input.bothHeave && this.stamina > 12) {
        this.state = 'BREACH_LAUNCH';
        const crestBoost = Math.max(0, newWave.height) * 2.6;
        const launchVel = (30 + this.speed * 0.55 + crestBoost) * hornBonus;
        this.velocity.set(forwardX * this.speed * 1.15, launchVel, forwardZ * this.speed * 1.15);
        this.stamina = Math.max(0, this.stamina - 14 * buffDrain);
        this.wetness = 1.0;
        this.justBreached = true;
        this.splashIntensity = 1.0;
      }
    } else if (this.state === 'DEEP_DIVE') {
      // Check supercavitation ignition (underwater + surge + stamina)
      const wantsCav = input.surge > 0.4 && this.stamina > 8 && this.position.y < wave.height - 2.2;
      if (wantsCav) {
        this.cavitationLevel = Math.min(1.0, this.cavitationLevel + dt * 1.9);
        this.stamina = Math.max(0, this.stamina - dt * 12.5 * buffDrain / hornBonus);
      } else {
        this.cavitationLevel = Math.max(0.0, this.cavitationLevel - dt * 2.4);
        this.stamina = Math.min(this.maxStamina, this.stamina + dt * 7.5 * buffStamina);
      }

      const maxUnderSpeed = (22 + input.surge * 14 + this.cavitationLevel * 38) * hornBonus * buffSpeed;
      this.speed += (maxUnderSpeed - this.speed) * Math.min(1, dt * (wantsCav ? 3.2 : 2.1));

      // Pitch control underwater: Space / Both Heave pitches upward to surface/breach; Dive pushes deeper
      let targetPitch = 0;
      if (input.bothHeave) targetPitch = 0.62;
      else if (input.dive > 0.2) targetPitch = -0.58 * input.dive;
      else targetPitch = 0.0;

      this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 3.8);
      this.roll += (steer * 0.45 - this.roll) * Math.min(1, dt * 4.5);

      const cosP = Math.cos(this.pitch);
      const forwardX = -Math.sin(this.yaw) * cosP;
      const forwardY = Math.sin(this.pitch);
      const forwardZ = -Math.cos(this.yaw) * cosP;
      this.velocity.set(forwardX * this.speed, forwardY * this.speed, forwardZ * this.speed);
      this.position.addScaledVector(this.velocity, dt);

      if (this.position.y < this.maxDiveDepth) {
        this.position.y = this.maxDiveDepth;
        this.pitch = Math.max(this.pitch, 0.05);
      }

      // Erupt through ocean surface! Supercavitation triggers MEGA-BREACH!
      const liveW = waveField.sampleHeight(this.position.x, this.position.z);
      if (this.position.y > liveW + 0.15) {
        if (this.velocity.y > 6.5 || this.cavitationLevel > 0.25) {
          this.state = 'BREACH_LAUNCH';
          const superBoost = 1.0 + this.cavitationLevel * 0.85 * hornBonus;
          this.velocity.y = Math.max(26, this.velocity.y * 1.45) * superBoost;
          this.velocity.x *= 1.18;
          this.velocity.z *= 1.18;
          if (this.cavitationLevel > 0.45) {
            this.slowMoTimer = 0.55;
          }
          this.cavitationLevel = 0;
          this.wetness = 1.0;
          this.justBreached = true;
          this.splashIntensity = 1.0;
        } else {
          this.state = 'SURFACE_SKIM';
          this.position.y = liveW + 0.45;
          this.cavitationLevel = 0;
        }
      }
    } else if (this.state === 'BREACH_LAUNCH') {
      // Ballistic vault curving into triumphant Sky Soaring near apex!
      this.velocity.y -= 26.0 * dt;
      this.position.addScaledVector(this.velocity, dt);
      const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      this.speed = Math.hypot(hSpeed, this.velocity.y);
      this.pitch = Math.atan2(this.velocity.y, Math.max(1.0, hSpeed)) * 0.85;
      this.roll += (steer * 0.48 - this.roll) * Math.min(1, dt * 4.5);

      if (this.velocity.y < 14 && this.position.y > wave.height + 10) {
        this.state = 'SKY_SOAR';
      } else if (this.position.y <= wave.height + 0.2 && this.velocity.y < 0) {
        this.state = input.dive > 0.3 ? 'DEEP_DIVE' : 'SURFACE_SKIM';
        this.wetness = 1.0;
        this.justSplashed = true;
        this.splashIntensity = Math.min(1, Math.abs(this.velocity.y) / 36);
      }
    } else if (this.state === 'SKY_SOAR') {
      const updraftLift = this.inUpdraft ? 18.0 * weatherState.updraftBoost : 0;
      let climbVel = -3.8; // Gentle glide sink

      if (input.bothHeave && this.stamina > 3) {
        climbVel = 14.5 * weatherState.updraftBoost * buffSpeed;
        this.stamina = Math.max(0, this.stamina - dt * 11.0 * sailEfficiency * buffDrain);
      } else if (input.dive > 0.2) {
        climbVel = -16.5 * input.dive;
        this.speed = Math.min(64 * buffSpeed, this.speed + dt * 16.0);
      } else {
        this.stamina = Math.min(this.maxStamina, this.stamina + dt * (this.inUpdraft ? 24.0 : 2.8) * buffStamina);
      }

      if (this.inUpdraft) {
        climbVel += updraftLift;
      }

      const cruiseSpeed = (26 + input.surge * 18) * buffSpeed;
      this.speed += (cruiseSpeed - this.speed) * Math.min(1, dt * 1.4);

      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      const windPushX = weatherState.windDir.x * weatherState.windSpeed * 0.14;
      const windPushZ = weatherState.windDir.y * weatherState.windSpeed * 0.14;

      this.velocity.set(
        forwardX * this.speed + windPushX,
        this.velocity.y + (climbVel - this.velocity.y) * Math.min(1, dt * 2.8),
        forwardZ * this.speed + windPushZ
      );
      this.position.addScaledVector(this.velocity, dt);

      if (this.position.y > this.maxAltitude) {
        this.position.y = this.maxAltitude;
        this.velocity.y = Math.min(0, this.velocity.y);
      }

      const targetPitch = Math.atan2(this.velocity.y, Math.max(8.0, this.speed)) * 0.72;
      this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 4.0);
      this.roll += (steer * 0.62 - this.roll) * Math.min(1, dt * 4.8);

      // Gentle auto-return when low stamina so there's never a harsh game-over
      const liveW = waveField.sampleHeight(this.position.x, this.position.z);
      if (this.position.y <= liveW + 0.55) {
        this.wetness = 0.95;
        this.justSplashed = true;
        this.splashIntensity = Math.min(1.0, Math.abs(this.velocity.y) / 22 + 0.35);
        if (input.dive > 0.35 || this.velocity.y < -12) {
          this.state = 'DEEP_DIVE';
          this.velocity.y = Math.min(-10, this.velocity.y * 0.85);
        } else {
          this.state = 'SURFACE_SKIM';
          this.position.y = liveW + 0.45;
        }
      }
    }

    this.altitude = this.position.y - waveField.sampleHeight(this.position.x, this.position.z);
    if (this.state !== 'ANCHORED_DRIFT') {
      this.distanceMeters += Math.hypot(this.velocity.x, this.velocity.z) * dt;
    }

    // Track waterline crossings cleanly
    if (prevAlt >= 0 && this.altitude < 0 && !this.justSplashed) {
      this.wetness = 0.85;
    }
  }

  applyUpdraft(strength = 1.0) {
    if (this.state === 'SKY_SOAR' || this.state === 'BREACH_LAUNCH') {
      this.inUpdraft = true;
      this.stamina = Math.min(this.maxStamina, this.stamina + 0.35 * strength);
    }
  }

  shiftOrigin(dx, dz) {
    this.position.x -= dx;
    this.position.z -= dz;
  }

  getKnots() {
    return this.speed * 1.94384;
  }

  getRealm() {
    if (this.altitude < -2.0) return 'DEEP';
    if (this.altitude > 6.5) return 'SKY';
    return 'SEA';
  }
}
