import * as THREE from 'three';
import { ENEMY_TYPES, createEnemyRig } from './EnemyMeshes.js';

const BOSS_META = {
  [ENEMY_TYPES.BONE_REAVER]: {
    name: 'Abyssal Bone-Reaver',
    title: 'Apex Trench Predator',
    baseHp: 320,
    maxArmor: 4,
    codexId: 'bone_reaver',
    roarKind: 'reaver',
    telegraphColor: '#ff4238',
    lungeSpeed: 58,
    minAlt: -38,
    maxAlt: 2,
    circleMin: 65,
    circleMax: 110,
  },
  [ENEMY_TYPES.SKY_WYRM]: {
    name: 'Tempest Sky-Wyrm',
    title: 'Sovereign of the Ion Clouds',
    baseHp: 300,
    maxArmor: 4,
    codexId: 'sky_wyrm',
    roarKind: 'wyrm',
    telegraphColor: '#f5b841',
    lungeSpeed: 62,
    minAlt: 35,
    maxAlt: 190,
    circleMin: 72,
    circleMax: 122,
  },
};

const MOB_META = {
  [ENEMY_TYPES.HARPOON_SKIFF]: {
    name: 'Ironclad Harpoon Dredger',
    hp: 75,
    codexId: 'harpoon_skiff',
    sightRange: 185,
  },
  [ENEMY_TYPES.SKY_RAPTOR]: {
    name: 'Gale-Raptor',
    hp: 40,
    codexId: 'gale_raptor',
    sightRange: 155,
  },
  [ENEMY_TYPES.ABYSSAL_EEL]: {
    name: 'Phantom Maw-Eel',
    hp: 42,
    codexId: 'phantom_eel',
    sightRange: 145,
  },
};

const VALID_MODES = new Set(['adventure', 'apex', 'peaceful']);
const HARPOON_RANGE = 78;
const HARPOON_LOCK_TIME = 2.2;
const SANCTUARY_VEER_RADIUS = 110;
const BOSS_TELEGRAPH_TIME = 2.2;

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function sampleWaveHeight(waveField, x, z) {
  if (!waveField || typeof waveField.sampleHeight !== 'function') return 0;
  return waveField.sampleHeight(x, z);
}

/**
 * Orchestrates pelagic voyage encounters: Voyage Modes, ambient Sky/Sea/Abyss packs,
 * Rival Apex Bosses, Supercavitation Ramming, Sonic Parries, Maker-Hook Rips,
 * Harpoon Skiff tethers, Acoustic Aegis Spire defense, and Zero-Permadeath shields.
 */
export class EncounterDirector {
  constructor(scene, { combatFX, audio, camDir, onEvent } = {}) {
    this.scene = scene;
    this.combatFX = combatFX || null;
    this.audio = audio || null;
    this.camDir = camDir || null;
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;

    this.mode = 'adventure';
    this.enemies = [];
    this._wrecks = [];
    this._nextId = 1;
    this._seenCodex = new Set();

    // Timers & player protection state
    this._cruiseTimer = 0;
    this._bossCooldown = 38;
    this._spawnTimer = 3.0;
    this._aegisTimer = 0;
    this._raptorRoarCooldown = 0;
    this._armorDeflectToastCooldown = 0;
    this.invulnTimer = 0;
    this.aegisEmergencyCooldown = 0;

    this._upgrades = {};
    this._tether = null;

    // Reusable scratch vectors to minimize GC churn
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();
    this._desiredDir = new THREE.Vector3();
    this._toPlayer = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
  }

  _emit(ev) {
    if (this.onEvent) this.onEvent(ev);
  }

  setMode(mode) {
    const next = VALID_MODES.has(mode) ? mode : 'adventure';
    if (next === this.mode && next !== 'peaceful') return;
    this.mode = next;

    if (next === 'peaceful') {
      this._clearAllHostiles();
      this._bossCooldown = 38;
      this._cruiseTimer = 0;
      return;
    }

    if (next === 'apex') {
      this._bossCooldown = Math.min(this._bossCooldown, 18);
      this._spawnTimer = Math.min(this._spawnTimer, 1.5);
    } else {
      this._bossCooldown = Math.min(Math.max(this._bossCooldown, 12), 38);
    }
  }

  getMode() {
    return this.mode;
  }

  _clearAllHostiles() {
    this._releaseTether(false);
    for (const enemy of this.enemies) {
      this._disposeEnemyRig(enemy);
    }
    this.enemies.length = 0;

    for (const wreck of this._wrecks) {
      this._disposeEnemyRig(wreck);
    }
    this._wrecks.length = 0;
  }

  _disposeEnemyRig(entry) {
    if (!entry?.rig) return;
    if (entry.rig.root && this.scene) {
      this.scene.remove(entry.rig.root);
    }
    try {
      entry.rig.dispose?.();
    } catch {
      // Ignore disposal errors from optional rig internals
    }
  }

  _getBossEntry() {
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].isBoss && !this.enemies[i].dead) {
        return this.enemies[i];
      }
    }
    return null;
  }

  _spawnEnemy(type, pos, yaw = 0, waveField = null) {
    const rig = createEnemyRig(type);
    const isBoss = Boolean(rig.isBoss || BOSS_META[type]);
    const bossMeta = BOSS_META[type] || null;
    const mobMeta = MOB_META[type] || null;
    const hpMult = isBoss && this.mode === 'apex' ? 1.25 : 1.0;
    const maxHp = Math.round(((bossMeta ? bossMeta.baseHp : mobMeta?.hp) || 40) * hpMult);
    const maxArmor = bossMeta ? bossMeta.maxArmor : 0;

    const position = pos.clone();
    if (rig.root) {
      rig.root.rotation.order = 'YXZ';
      rig.root.position.copy(position);
      rig.root.rotation.set(0, yaw, 0);
      this.scene?.add(rig.root);
    }

    const entry = {
      id: this._nextId++,
      type,
      rig,
      isBoss,
      name: bossMeta ? bossMeta.name : mobMeta?.name || type,
      title: bossMeta ? bossMeta.title : '',
      codexId: bossMeta ? bossMeta.codexId : mobMeta?.codexId || null,
      sightRange: isBoss ? 260 : mobMeta?.sightRange || 160,
      hitRadius: rig.hitRadius || (isBoss ? 15 : 5),
      hp: maxHp,
      maxHp,
      armor: maxArmor,
      maxArmor,
      position,
      velocity: new THREE.Vector3(-Math.sin(yaw) * 18, 0, -Math.cos(yaw) * 18),
      knockbackVel: new THREE.Vector3(),
      lungeDir: new THREE.Vector3(0, 0, -1),
      yaw,
      pitch: 0,
      roll: 0,
      turnRate: 0,
      speed: isBoss ? 26 : type === ENEMY_TYPES.HARPOON_SKIFF ? 14 : 24,
      orbitDir: Math.random() < 0.5 ? 1 : -1,
      orbitAngle: Math.random() * Math.PI * 2,
      phaseOffset: Math.random() * Math.PI * 2,
      bossPhase: 'circle',
      phaseTimer: 3.4 + Math.random() * 2.2,
      telegraph: 0,
      stunned: false,
      stunTimer: 0,
      hitFlash: 0,
      ramCooldown: 0,
      attackCooldown: 0,
      lockTimer: 0,
      searchlightAlert: 0,
      dead: false,
      age: 0,
      retreating: false,
      spawnWaveH: sampleWaveHeight(waveField, position.x, position.z),
    };

    this.enemies.push(entry);
    return entry;
  }

  _tryUnlockCodex(entry) {
    if (!entry?.codexId || this._seenCodex.has(entry.codexId)) return;
    this._seenCodex.add(entry.codexId);
    this._emit({ type: 'codex', entryId: entry.codexId });
  }

  summonApexNow(physics, waveField) {
    if (this.mode === 'peaceful') {
      this._emit({
        type: 'toast',
        message: 'Switch Voyage Mode to Adventure or Apex Hunt to summon rivals',
        style: 'amber',
      });
      return null;
    }
    if (!physics) return null;

    const fwdX = -Math.sin(physics.yaw);
    const fwdZ = -Math.cos(physics.yaw);
    const existing = this._getBossEntry();

    if (existing) {
      const dist = existing.position.distanceTo(physics.position);
      const targetWaveH = sampleWaveHeight(
        waveField,
        physics.position.x + fwdX * 135,
        physics.position.z + fwdZ * 135
      );
      if (dist > 170) {
        const meta = BOSS_META[existing.type];
        existing.position.set(
          physics.position.x + fwdX * 135,
          existing.type === ENEMY_TYPES.SKY_WYRM
            ? THREE.MathUtils.clamp(physics.position.y + 22, targetWaveH + meta.minAlt, targetWaveH + meta.maxAlt)
            : THREE.MathUtils.clamp(physics.position.y - 6, targetWaveH + meta.minAlt, targetWaveH + meta.maxAlt),
          physics.position.z + fwdZ * 135
        );
        existing.yaw = Math.atan2(-(-fwdX), -(-fwdZ));
        if (existing.rig?.root) {
          existing.rig.root.position.copy(existing.position);
          existing.rig.root.rotation.y = existing.yaw;
        }
      }
      existing.retreating = false;
      existing.stunned = false;
      existing.stunTimer = 0;
      existing.bossPhase = 'circle';
      existing.phaseTimer = 1.6;
      existing.telegraph = 0;
      existing.knockbackVel.set(0, 0, 0);

      const meta = BOSS_META[existing.type];
      this.audio?.playPredatorRoar?.(meta.roarKind);
      this.combatFX?.spawnShockwave?.(existing.position, meta.telegraphColor, 58, 0.9);
      this._emit({ type: 'toast', message: 'Apex Rival Approaches!', style: 'amber' });
      this._tryUnlockCodex(existing);
      return existing;
    }

    const type = physics.altitude > 22 ? ENEMY_TYPES.SKY_WYRM : ENEMY_TYPES.BONE_REAVER;
    const meta = BOSS_META[type];
    const spawnDist = 130;
    const sx = physics.position.x + fwdX * spawnDist;
    const sz = physics.position.z + fwdZ * spawnDist;
    const waveH = sampleWaveHeight(waveField, sx, sz);
    const sy =
      type === ENEMY_TYPES.SKY_WYRM
        ? THREE.MathUtils.clamp(physics.position.y + 18, waveH + meta.minAlt + 5, waveH + meta.maxAlt - 10)
        : THREE.MathUtils.clamp(physics.position.y - 8, waveH + meta.minAlt + 4, waveH - 6);

    const yawFacingPlayer = Math.atan2(fwdX, fwdZ);
    const boss = this._spawnEnemy(type, this._tmpA.set(sx, sy, sz), yawFacingPlayer, waveField);
    boss.phaseTimer = 2.6;

    this.audio?.playPredatorRoar?.(meta.roarKind);
    this.combatFX?.spawnShockwave?.(boss.position, meta.telegraphColor, 62, 0.95);
    this._emit({ type: 'toast', message: 'Apex Rival Approaches!', style: 'amber' });
    this._tryUnlockCodex(boss);
    return boss;
  }

  _releaseTether(playSnapSound = false) {
    if (!this._tether) return;
    if (this._tether.enemy) {
      this._tether.enemy.lockTimer = Math.min(this._tether.enemy.lockTimer, -2.8);
      this._tether.enemy.searchlightAlert = 0;
    }
    this._tether = null;
    this.combatFX?.setHarpoonTether?.(false);
    if (playSnapSound) {
      this.audio?.playTetherSnap?.();
    }
  }

  isTethered() {
    return Boolean(this._tether);
  }

  onPlayerSonar(origin, radius = 160, physics = null) {
    if (this.mode === 'peaceful') return;

    const src = origin || physics?.position;
    if (!src) return;

    if (this._tether) {
      this._releaseTether(true);
      this.combatFX?.spawnShockwave?.(src, '#5ef7ea', 36, 0.6);
      this._emit({ type: 'toast', message: 'Sonar wave snapped the harpoon tether!', style: 'amber' });
    }

    const parryRange = Math.min(radius, 220);
    const aegisLv = this._upgrades.aegis || 0;
    const toRemove = [];

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const dist = e.position.distanceTo(src);

      if (e.isBoss) {
        if (e.telegraph > 0.15 && dist <= parryRange) {
          e.stunned = true;
          e.stunTimer = 5.5 + aegisLv * 1.2;
          e.telegraph = 0;
          e.bossPhase = 'stunned';
          e.hitFlash = 1.0;
          if (e.armor > 0) {
            e.armor -= 1;
            this.combatFX?.spawnArmorShatter?.(e.position, 22, '#f5c869');
          }
          this.combatFX?.spawnShockwave?.(e.position, '#f5c869', 64, 0.9);
          this.audio?.playSonicStun?.();
          this.camDir?.addTrauma?.(0.35);
          this._emit({
            type: 'toast',
            message: 'Sonic Parry! Boss Stunned — Ram or Hook!',
            style: 'amber',
          });
        } else if (dist <= 130) {
          e.stunned = true;
          e.stunTimer = Math.max(e.stunTimer, 2.5);
          e.telegraph = 0;
          e.bossPhase = 'stunned';
          e.hitFlash = 0.65;
          this.combatFX?.spawnShockwave?.(e.position, '#7ce8ff', 42, 0.65);
          this.audio?.playSonicStun?.();
        }
      } else if (
        (e.type === ENEMY_TYPES.SKY_RAPTOR || e.type === ENEMY_TYPES.ABYSSAL_EEL) &&
        dist <= 95
      ) {
        this._tmpB.copy(e.position).sub(src).normalize().multiplyScalar(32);
        this._tmpB.y += e.type === ENEMY_TYPES.SKY_RAPTOR ? 10 : 4;
        this.combatFX?.spawnShockwave?.(e.position, '#7ce8ff', 28, 0.55);
        this.combatFX?.spawnArmorShatter?.(e.position, 14, '#7ce8ff');
        this.audio?.playSonicStun?.();
        toRemove.push({ enemy: e, launchVel: this._tmpB.clone() });
      } else if (dist <= 130) {
        e.stunned = true;
        e.stunTimer = Math.max(e.stunTimer, 2.5);
        e.lockTimer = 0;
        e.searchlightAlert = 0;
        e.hitFlash = 0.7;
        this.combatFX?.spawnShockwave?.(e.position, '#7ce8ff', 30, 0.55);
        this.audio?.playSonicStun?.();
      }
    }

    for (const item of toRemove) {
      this._defeatEnemy(item.enemy, item.launchVel);
    }
  }

  onPlayerHook(side, physics, range = 42) {
    if (this.mode === 'peaceful' || !physics) return { hit: false };

    const maxRange = range + 26;
    const rightX = Math.cos(physics.yaw);
    const rightZ = -Math.sin(physics.yaw);

    let best = null;
    let bestDist = Infinity;
    let armoredBossInRange = null;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const dx = e.position.x - physics.position.x;
      const dy = e.position.y - physics.position.y;
      const dz = e.position.z - physics.position.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxRange + e.hitRadius * 0.45) continue;

      const dotRight = dx * rightX + dz * rightZ;
      const sideOk =
        side === 'left' ? dotRight <= 10 : side === 'right' ? dotRight >= -10 : true;
      if (!sideOk) continue;

      if (e.isBoss && !e.stunned && e.armor > 0) {
        if (!armoredBossInRange) armoredBossInRange = e;
        continue;
      }

      if (dist < bestDist) {
        bestDist = dist;
        best = e;
      }
    }

    if (!best) {
      if (armoredBossInRange && this._armorDeflectToastCooldown <= 0) {
        this._armorDeflectToastCooldown = 2.6;
        this.combatFX?.spawnArmorShatter?.(armoredBossInRange.position, 8, '#f0d8a8');
        this._emit({
          type: 'toast',
          message: 'Armored hide deflects hook — Sonic Parry [E] or Ram first!',
          style: 'amber',
        });
      }
      return { hit: false };
    }

    const targetPos = best.position.clone();
    const isSkiff = best.type === ENEMY_TYPES.HARPOON_SKIFF;
    const lootRes = isSkiff
      ? Math.random() < 0.5
        ? 'astralShards'
        : 'stormAmber'
      : 'apexScales';

    best.hp -= 42;
    best.hitFlash = 1.0;
    if (best.isBoss && best.armor > 0) {
      best.armor = Math.max(0, best.armor - 1);
    }

    this.combatFX?.spawnArmorShatter?.(best.position, 16, isSkiff ? '#ffaa44' : '#ff6b4a');
    this.combatFX?.spawnShockwave?.(best.position, '#f5c869', 26, 0.5);
    this.audio?.playRamImpact?.(false);
    this.camDir?.addTrauma?.(0.22);

    this._emit({ type: 'loot', resource: lootRes, qty: 1 });

    if (best.hp <= 0) {
      this._tmpB.copy(best.position).sub(physics.position).normalize().multiplyScalar(28);
      this._tmpB.y += 10;
      this._defeatEnemy(best, this._tmpB);
    }

    return { hit: true, targetPos };
  }

  _defeatEnemy(enemy, launchVel = null) {
    if (!enemy || enemy.dead) return;
    enemy.dead = true;

    const idx = this.enemies.indexOf(enemy);
    if (idx !== -1) this.enemies.splice(idx, 1);

    if (this._tether && this._tether.enemy === enemy) {
      this._releaseTether(true);
    }

    if (enemy.isBoss) {
      const meta = BOSS_META[enemy.type];
      this.combatFX?.spawnShockwave?.(enemy.position, '#f5c869', 96, 1.15);
      this.combatFX?.spawnArmorShatter?.(enemy.position, 32, meta?.telegraphColor || '#ff6b4a');
      this.audio?.playRamImpact?.(true);
      this.audio?.playPredatorRoar?.(meta?.roarKind || 'reaver');
      this.camDir?.addTrauma?.(0.8);
      this._emit({ type: 'hitstop', duration: 0.14 });
      this._emit({ type: 'loot', resource: 'apexScales', qty: 3 });
      this._emit({ type: 'loot', resource: 'astralShards', qty: 1 });
      this._emit({ type: 'bossDefeated', bossType: enemy.type, name: enemy.name });
      this._bossCooldown = this.mode === 'apex' ? 45 : 90;
      this._cruiseTimer = 0;
    }

    // Brief dramatic launch/sink animation before rig disposal
    const vel = launchVel
      ? launchVel.clone()
      : new THREE.Vector3(
          (Math.random() - 0.5) * 18,
          enemy.type === ENEMY_TYPES.HARPOON_SKIFF ? 14 : -8,
          (Math.random() - 0.5) * 18
        );
    this._wrecks.push({
      rig: enemy.rig,
      position: enemy.position.clone(),
      velocity: vel,
      spin: new THREE.Vector3(
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 5,
        (Math.random() - 0.5) * 7
      ),
      timer: enemy.isBoss ? 1.05 : 0.65,
      maxTimer: enemy.isBoss ? 1.05 : 0.65,
    });
  }

  getActiveBoss() {
    const boss = this._getBossEntry();
    if (!boss) return null;

    let status = 'STALKING';
    if (boss.stunned) status = 'STUNNED';
    else if (boss.retreating) status = 'WITHDRAWING';
    else if (boss.bossPhase === 'telegraph') status = 'TELEGRAPH';
    else if (boss.bossPhase === 'lunge') status = 'LUNGING';
    else if (boss.armor <= 0) status = 'VULNERABLE';

    return {
      type: boss.type,
      name: boss.name,
      title: boss.title,
      hp: Math.max(0, Math.round(boss.hp)),
      maxHp: boss.maxHp,
      armor: boss.armor,
      maxArmor: boss.maxArmor,
      status,
      position: boss.position,
      telegraph: boss.telegraph,
      stunned: boss.stunned,
    };
  }

  getThreatPips(playerPos, maxRange = 650) {
    if (!playerPos || this.mode === 'peaceful') return [];
    const pips = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const dist = Math.hypot(
        e.position.x - playerPos.x,
        e.position.y - playerPos.y,
        e.position.z - playerPos.z
      );
      if (dist <= maxRange) {
        pips.push({
          x: e.position.x,
          z: e.position.z,
          isBoss: e.isBoss,
          dist,
        });
      }
    }
    pips.sort((a, b) => {
      if (a.isBoss !== b.isBoss) return a.isBoss ? -1 : 1;
      return a.dist - b.dist;
    });
    return pips;
  }

  _countAmbientByType(type) {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].type === type && !this.enemies[i].dead) count++;
    }
    return count;
  }

  _countAmbientTotal() {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (!this.enemies[i].isBoss && !this.enemies[i].dead) count++;
    }
    return count;
  }

  _updateSpawning(dt, physics, waveField, inSafeSanctuary) {
    const anchoredInSafe = inSafeSanctuary && physics.state === 'ANCHORED_DRIFT';
    if (anchoredInSafe) return;

    const isApex = this.mode === 'apex';

    // Track cruising time for automatic Rival Apex Boss encounter
    if (!this._getBossEntry()) {
      if (physics.state !== 'ANCHORED_DRIFT') {
        this._cruiseTimer += dt;
      }
      if (this._cruiseTimer >= this._bossCooldown) {
        this._cruiseTimer = 0;
        this.summonApexNow(physics, waveField);
      }
    }

    this._spawnTimer -= dt;
    if (this._spawnTimer > 0) return;
    this._spawnTimer = isApex ? 2.6 : 4.2;

    const maxAmbient = isApex ? 7 : 6;
    if (this._countAmbientTotal() >= maxAmbient) return;

    const alt = physics.altitude;
    const fwdX = -Math.sin(physics.yaw);
    const fwdZ = -Math.cos(physics.yaw);
    const spawnArc = (angleOffset, dist, targetY) => {
      const a = physics.yaw + angleOffset;
      const sx = physics.position.x - Math.sin(a) * dist;
      const sz = physics.position.z - Math.cos(a) * dist;
      const wh = sampleWaveHeight(waveField, sx, sz);
      return { x: sx, y: targetY(wh), z: sz };
    };

    // Sky-Raptor pack when soaring high (altitude > 24)
    if (alt > 24) {
      const want = isApex ? 3 : 2 + (Math.random() < 0.5 ? 1 : 0);
      const have = this._countAmbientByType(ENEMY_TYPES.SKY_RAPTOR);
      if (have < want && this._countAmbientTotal() < maxAmbient) {
        const toSpawn = Math.min(want - have, maxAmbient - this._countAmbientTotal());
        for (let i = 0; i < toSpawn; i++) {
          const off = (i - (toSpawn - 1) * 0.5) * 0.38 + (Math.random() - 0.5) * 0.25;
          const dist = 110 + Math.random() * 55;
          const pt = spawnArc(off, dist, (wh) =>
            THREE.MathUtils.clamp(
              physics.position.y + (Math.random() - 0.35) * 28,
              wh + 26,
              wh + 205
            )
          );
          const yaw = Math.atan2(pt.x - physics.position.x, pt.z - physics.position.z);
          this._spawnEnemy(ENEMY_TYPES.SKY_RAPTOR, this._tmpA.set(pt.x, pt.y, pt.z), yaw, waveField);
        }
        return;
      }
    }

    // Abyssal Eel pack when diving deep (altitude < -10)
    if (alt < -10) {
      const want = isApex ? 3 : 2;
      const have = this._countAmbientByType(ENEMY_TYPES.ABYSSAL_EEL);
      if (have < want && this._countAmbientTotal() < maxAmbient) {
        const toSpawn = Math.min(want - have, maxAmbient - this._countAmbientTotal());
        for (let i = 0; i < toSpawn; i++) {
          const off = (i - (toSpawn - 1) * 0.5) * 0.55 + (Math.random() - 0.5) * 0.2;
          const dist = 90 + Math.random() * 50;
          const pt = spawnArc(off, dist, (wh) =>
            THREE.MathUtils.clamp(
              physics.position.y + (Math.random() - 0.5) * 16,
              wh - 64,
              wh - 11
            )
          );
          const yaw = Math.atan2(pt.x - physics.position.x, pt.z - physics.position.z);
          this._spawnEnemy(ENEMY_TYPES.ABYSSAL_EEL, this._tmpA.set(pt.x, pt.y, pt.z), yaw, waveField);
        }
        return;
      }
    }

    // Harpoon Skiffs on sea surface outside safe sanctuaries
    if (!inSafeSanctuary && alt >= -16 && alt <= 44) {
      const want = isApex ? 2 : Math.random() < 0.55 ? 2 : 1;
      const have = this._countAmbientByType(ENEMY_TYPES.HARPOON_SKIFF);
      if (have < want && this._countAmbientTotal() < maxAmbient) {
        const off = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.6);
        const dist = 135 + Math.random() * 55;
        const pt = spawnArc(off, dist, (wh) => wh + 0.55);
        const yaw = Math.atan2(pt.x - physics.position.x, pt.z - physics.position.z);
        this._spawnEnemy(ENEMY_TYPES.HARPOON_SKIFF, this._tmpA.set(pt.x, pt.y, pt.z), yaw, waveField);
      }
    }
  }

  _updateBossAI(enemy, dt, time, physics, waveField, safeRetreat) {
    const meta = BOSS_META[enemy.type];
    const isReaver = enemy.type === ENEMY_TYPES.BONE_REAVER;
    const isApex = this.mode === 'apex';
    const px = physics.position.x;
    const py = physics.position.y;
    const pz = physics.position.z;

    this._toPlayer.set(px - enemy.position.x, py - enemy.position.y, pz - enemy.position.z);
    const dist = this._toPlayer.length();
    const hDist = Math.hypot(this._toPlayer.x, this._toPlayer.z);
    const playerWaveH = sampleWaveHeight(waveField, px, pz);
    const enemyWaveH = sampleWaveHeight(waveField, enemy.position.x, enemy.position.z);

    if (enemy.stunned) {
      enemy.stunTimer -= dt;
      enemy.telegraph = 0;
      enemy.turnRate = 0;
      enemy.speed += (4 - enemy.speed) * Math.min(1, dt * 4.5);
      if (!isReaver) {
        enemy.position.y -= dt * 3.5;
        enemy.position.y = Math.max(enemyWaveH + 14, enemy.position.y);
      } else if (enemy.position.y > enemyWaveH + meta.maxAlt) {
        enemy.position.y += (enemyWaveH - 4 - enemy.position.y) * Math.min(1, dt * 3.2);
      }
      if (enemy.stunTimer <= 0) {
        enemy.stunned = false;
        enemy.bossPhase = 'circle';
        enemy.phaseTimer = isApex ? 3.2 : 4.2;
      }
      return;
    }

    if (safeRetreat) {
      enemy.retreating = true;
      enemy.telegraph = Math.max(0, enemy.telegraph - dt * 2.5);
      enemy.bossPhase = 'circle';
      const awayX = enemy.position.x - px;
      const awayZ = enemy.position.z - pz;
      const awayLen = Math.max(0.01, Math.hypot(awayX, awayZ));
      if (dist < SANCTUARY_VEER_RADIUS + 28) {
        this._desiredDir.set(awayX / awayLen, 0, awayZ / awayLen);
        enemy.speed += (28 - enemy.speed) * Math.min(1, dt * 3.0);
      } else {
        enemy.orbitAngle += dt * 0.25 * enemy.orbitDir;
        const tx = px + Math.cos(enemy.orbitAngle) * (SANCTUARY_VEER_RADIUS + 40);
        const tz = pz + Math.sin(enemy.orbitAngle) * (SANCTUARY_VEER_RADIUS + 40);
        const ty = isReaver ? enemyWaveH - 18 : enemyWaveH + 62;
        this._desiredDir.set(tx - enemy.position.x, ty - enemy.position.y, tz - enemy.position.z).normalize();
        enemy.speed += (22 - enemy.speed) * Math.min(1, dt * 2.2);
      }
      this._steerEnemy(enemy, this._desiredDir, dt, 1.9);
      this._clampBossAltitude(enemy, enemyWaveH, meta, false, dt);
      return;
    }

    enemy.retreating = false;
    enemy.phaseTimer -= dt;

    if (enemy.bossPhase === 'circle') {
      enemy.telegraph = Math.max(0, enemy.telegraph - dt * 2.5);
      const orbitR = (meta.circleMin + meta.circleMax) * 0.5;
      enemy.orbitAngle += dt * (isReaver ? 0.34 : 0.38) * enemy.orbitDir;
      const targetX = px + Math.cos(enemy.orbitAngle) * orbitR;
      const targetZ = pz + Math.sin(enemy.orbitAngle) * orbitR;

      let targetY;
      if (isReaver) {
        // Patrol -38m..+2m, rise closer if player is on surface
        const desiredAlt =
          physics.altitude > 1.5
            ? -3.5 + Math.sin(time * 1.4 + enemy.phaseOffset) * 3.2
            : THREE.MathUtils.clamp(physics.altitude - 4 + Math.sin(time * 0.9) * 5, meta.minAlt + 3, -6);
        targetY = playerWaveH + desiredAlt;
      } else {
        const desiredAlt = THREE.MathUtils.clamp(
          Math.max(meta.minAlt + 12, physics.altitude + 24 + Math.sin(time * 0.8 + enemy.phaseOffset) * 14),
          meta.minAlt,
          meta.maxAlt
        );
        targetY = playerWaveH + desiredAlt;
      }

      this._desiredDir
        .set(targetX - enemy.position.x, targetY - enemy.position.y, targetZ - enemy.position.z);
      if (this._desiredDir.lengthSq() < 0.001) {
        this._desiredDir.set(-Math.sin(enemy.yaw), 0, -Math.cos(enemy.yaw));
      } else {
        this._desiredDir.normalize();
      }

      const chaseBoost = dist > 180 ? 16 : 0;
      const targetSpeed = (isReaver ? 26 : 32) + (isApex ? 4 : 0) + chaseBoost;
      enemy.speed += (targetSpeed - enemy.speed) * Math.min(1, dt * 2.5);
      this._steerEnemy(enemy, this._desiredDir, dt, 2.0);
      this._clampBossAltitude(enemy, enemyWaveH, meta, false, dt);

      if (enemy.phaseTimer <= 0 && hDist < 220) {
        enemy.bossPhase = 'telegraph';
        enemy.phaseTimer = BOSS_TELEGRAPH_TIME;
        enemy.telegraph = 0.02;
        this.audio?.playPredatorRoar?.(meta.roarKind);
        this.combatFX?.spawnShockwave?.(enemy.position, meta.telegraphColor, 48, 0.8);
      }
    } else if (enemy.bossPhase === 'telegraph') {
      enemy.telegraph = Math.min(1.0, 1.0 - Math.max(0, enemy.phaseTimer) / BOSS_TELEGRAPH_TIME);

      // Coil up while staring down the player
      this._desiredDir.copy(this._toPlayer);
      if (!isReaver) {
        this._desiredDir.y += 14;
      }
      if (this._desiredDir.lengthSq() < 0.001) {
        this._desiredDir.set(-Math.sin(enemy.yaw), 0, -Math.cos(enemy.yaw));
      } else {
        this._desiredDir.normalize();
      }
      enemy.speed += (9 - enemy.speed) * Math.min(1, dt * 3.8);
      this._steerEnemy(enemy, this._desiredDir, dt, 3.2);
      this._clampBossAltitude(enemy, enemyWaveH, meta, false, dt);

      if (enemy.phaseTimer <= 0) {
        enemy.bossPhase = 'lunge';
        enemy.phaseTimer = isReaver ? 1.8 : 1.9;
        enemy.telegraph = 1.0;

        // Slight lead against moving player
        this._tmpC
          .copy(physics.position)
          .addScaledVector(physics.velocity, 0.35)
          .sub(enemy.position);
        if (isReaver && physics.altitude > 2) {
          this._tmpC.y += 8; // Dramatic surface breach arc!
        }
        if (this._tmpC.lengthSq() < 1) this._tmpC.set(-Math.sin(enemy.yaw), 0, -Math.cos(enemy.yaw));
        enemy.lungeDir.copy(this._tmpC).normalize();
        enemy.speed = meta.lungeSpeed;

        if (!isReaver) {
          this.combatFX?.spawnShockwave?.(enemy.position, '#8ce8ff', 44, 0.65);
        }
      }
    } else if (enemy.bossPhase === 'lunge') {
      enemy.telegraph = Math.max(0.25, enemy.phaseTimer / 1.9);
      enemy.speed += (meta.lungeSpeed - enemy.speed) * Math.min(1, dt * 4.5);
      this._steerEnemy(enemy, enemy.lungeDir, dt, 3.8);

      const allowBreach = isReaver && physics.altitude > 1.5;
      this._clampBossAltitude(enemy, enemyWaveH, meta, allowBreach, dt);

      // End lunge once past the player or timer elapsed
      const forwardDot =
        this._toPlayer.x * enemy.lungeDir.x +
        this._toPlayer.y * enemy.lungeDir.y +
        this._toPlayer.z * enemy.lungeDir.z;
      if (enemy.phaseTimer <= 0 || (forwardDot < -55 && hDist > 55)) {
        enemy.bossPhase = 'recover';
        enemy.phaseTimer = 1.15;
        enemy.telegraph = 0;
        enemy.orbitDir = -enemy.orbitDir;
      }
    } else {
      // 'recover'
      enemy.telegraph = Math.max(0, enemy.telegraph - dt * 3.0);
      enemy.speed += ((isReaver ? 24 : 28) - enemy.speed) * Math.min(1, dt * 2.5);
      this._desiredDir.set(-Math.sin(enemy.yaw), isReaver ? -0.18 : 0.25, -Math.cos(enemy.yaw)).normalize();
      this._steerEnemy(enemy, this._desiredDir, dt, 1.5);
      this._clampBossAltitude(enemy, enemyWaveH, meta, false, dt);

      if (enemy.phaseTimer <= 0) {
        enemy.bossPhase = 'circle';
        enemy.phaseTimer = isApex ? 3.2 + Math.random() * 1.6 : 4.4 + Math.random() * 2.0;
      }
    }
  }

  _clampBossAltitude(enemy, waveH, meta, allowBreach, dt = 0.016) {
    if (enemy.type === ENEMY_TYPES.BONE_REAVER) {
      const upper = allowBreach ? waveH + 24 : waveH + meta.maxAlt;
      if (enemy.position.y < waveH + meta.minAlt) {
        enemy.position.y = waveH + meta.minAlt;
      } else if (enemy.position.y > upper) {
        if (allowBreach) {
          enemy.position.y = upper;
        } else {
          enemy.position.y += (upper - enemy.position.y) * Math.min(1, dt * 3.4);
        }
        enemy.pitch = Math.min(enemy.pitch, -0.2);
      }
    } else {
      const minY = enemy.bossPhase === 'lunge' ? waveH + 14 : waveH + meta.minAlt;
      if (enemy.position.y < minY) {
        if (enemy.bossPhase === 'lunge') {
          enemy.position.y = minY;
        } else {
          enemy.position.y += (minY - enemy.position.y) * Math.min(1, dt * 3.4);
        }
        enemy.pitch = Math.max(enemy.pitch, 0.2);
      } else if (enemy.position.y > waveH + meta.maxAlt) {
        enemy.position.y = waveH + meta.maxAlt;
        enemy.pitch = Math.min(enemy.pitch, -0.15);
      }
    }
  }

  _updateMobAI(enemy, dt, time, physics, waveField, safeRetreat, inSafeSanctuary) {
    const px = physics.position.x;
    const py = physics.position.y;
    const pz = physics.position.z;
    const dx = px - enemy.position.x;
    const dy = py - enemy.position.y;
    const dz = pz - enemy.position.z;
    const dist = Math.hypot(dx, dy, dz);
    const waveH = sampleWaveHeight(waveField, enemy.position.x, enemy.position.z);

    if (enemy.stunned) {
      enemy.stunTimer -= dt;
      enemy.speed += (3 - enemy.speed) * Math.min(1, dt * 4.5);
      enemy.searchlightAlert = 0;
      enemy.lockTimer = 0;
      if (enemy.stunTimer <= 0) enemy.stunned = false;
      if (enemy.type === ENEMY_TYPES.HARPOON_SKIFF) {
        enemy.position.y += (waveH + 0.55 - enemy.position.y) * Math.min(1, dt * 6);
      }
      return;
    }

    // Sanctuary safe haven: veer away outside 110m
    if (safeRetreat) {
      enemy.retreating = true;
      enemy.lockTimer = 0;
      enemy.searchlightAlert = Math.max(0, enemy.searchlightAlert - dt * 2.5);
      const len = Math.max(0.01, Math.hypot(dx, dz));
      if (dist < SANCTUARY_VEER_RADIUS + 20) {
        this._desiredDir.set(-dx / len, 0, -dz / len);
        enemy.speed += (24 - enemy.speed) * Math.min(1, dt * 3.0);
      } else {
        enemy.orbitAngle += dt * 0.28 * enemy.orbitDir;
        const tx = px + Math.cos(enemy.orbitAngle) * (SANCTUARY_VEER_RADIUS + 36);
        const tz = pz + Math.sin(enemy.orbitAngle) * (SANCTUARY_VEER_RADIUS + 36);
        this._desiredDir.set(tx - enemy.position.x, 0, tz - enemy.position.z).normalize();
        enemy.speed += (16 - enemy.speed) * Math.min(1, dt * 2.2);
      }
      this._steerEnemy(enemy, this._desiredDir, dt, 2.2);
      if (enemy.type === ENEMY_TYPES.HARPOON_SKIFF) {
        enemy.position.y = waveH + 0.55;
        enemy.pitch = 0;
      }
      return;
    }

    enemy.retreating = false;

    if (enemy.type === ENEMY_TYPES.HARPOON_SKIFF) {
      // Hold flank distance 42..68m on ocean surface
      const desiredDist = 56;
      const flankSign = enemy.orbitDir;
      if (dist > desiredDist + 16) {
        this._desiredDir.set(dx, 0, dz).normalize();
      } else if (dist < desiredDist - 16) {
        this._desiredDir.set(-dx, 0, -dz).normalize();
      } else {
        this._desiredDir.set(-dz * flankSign, 0, dx * flankSign).normalize();
      }
      const targetSpeed = Math.min(26, Math.max(11, physics.speed * 0.92 + (dist > 78 ? 7 : 0)));
      enemy.speed += (targetSpeed - enemy.speed) * Math.min(1, dt * 2.5);
      this._steerEnemy(enemy, this._desiredDir, dt, 1.85);
      enemy.position.y += (waveH + 0.55 - enemy.position.y) * Math.min(1, dt * 7.5);
      enemy.pitch *= 0.85;

      // Harpoon searchlight lock-on & tether latch
      const canLock = !inSafeSanctuary && dist <= HARPOON_RANGE && !(this._tether && this._tether.enemy !== enemy);
      if (this._tether && this._tether.enemy === enemy) {
        enemy.searchlightAlert = 1.0;
      } else if (canLock) {
        enemy.lockTimer = Math.min(HARPOON_LOCK_TIME, enemy.lockTimer + dt);
        enemy.searchlightAlert = Math.max(0, enemy.lockTimer / HARPOON_LOCK_TIME);
        if (enemy.lockTimer >= HARPOON_LOCK_TIME && !this._tether) {
          const turretPos = new THREE.Vector3();
          if (enemy.rig?.getMouthOrTurretWorldPos) {
            enemy.rig.getMouthOrTurretWorldPos(turretPos);
          } else {
            turretPos.copy(enemy.position);
          }
          this._tether = {
            skiffId: enemy.id,
            enemy,
            tension: 0.3,
            carveAccum: 0,
            elapsed: 0,
            turretPos,
          };
          this.audio?.playHarpoonShot?.();
          this.combatFX?.setHarpoonTether?.(true, turretPos, physics.position, 0.35);
          this._emit({
            type: 'toast',
            message: 'Harpooned! Carve hard, Breach, Dive, or Sonar [E] to snap!',
            style: 'amber',
          });
        }
      } else {
        enemy.lockTimer = Math.max(0, enemy.lockTimer - dt * 1.2);
        enemy.searchlightAlert = Math.max(0, enemy.lockTimer / HARPOON_LOCK_TIME);
      }
      return;
    }

    if (enemy.type === ENEMY_TYPES.SKY_RAPTOR) {
      const diveCycle = Math.sin(time * 0.9 + enemy.phaseOffset);
      if (enemy.attackCooldown <= 0 && dist < 110 && physics.altitude > 10 && diveCycle > 0.25) {
        if (this._raptorRoarCooldown <= 0 && dist < 72) {
          this._raptorRoarCooldown = 7.0;
          this.audio?.playPredatorRoar?.('raptor');
        }
        this._desiredDir.set(dx, dy, dz).normalize();
        enemy.speed += (38 - enemy.speed) * Math.min(1, dt * 3.0);
      } else {
        enemy.orbitAngle += dt * 0.85 * enemy.orbitDir;
        const tx = px + Math.cos(enemy.orbitAngle) * 52;
        const tz = pz + Math.sin(enemy.orbitAngle) * 52;
        const ty = Math.max(waveH + 22, py + 12 + Math.sin(time * 1.6 + enemy.phaseOffset) * 14);
        this._desiredDir.set(tx - enemy.position.x, ty - enemy.position.y, tz - enemy.position.z).normalize();
        enemy.speed += (31 - enemy.speed) * Math.min(1, dt * 2.2);
      }
      this._steerEnemy(enemy, this._desiredDir, dt, 2.8);
      if (enemy.position.y < waveH + 10) {
        enemy.position.y = waveH + 10;
      }
      return;
    }

    // ABYSSAL_EEL
    const weave = Math.sin(time * 1.8 + enemy.phaseOffset);
    if (enemy.attackCooldown <= 0 && dist < 90 && physics.altitude < -2 && weave > 0.15) {
      this._desiredDir.set(dx, dy, dz).normalize();
      enemy.speed += (30 - enemy.speed) * Math.min(1, dt * 2.8);
    } else {
      enemy.orbitAngle += dt * 0.65 * enemy.orbitDir;
      const tx = px + Math.cos(enemy.orbitAngle) * 44;
      const tz = pz + Math.sin(enemy.orbitAngle) * 44;
      const ty = THREE.MathUtils.clamp(py + weave * 8, waveH - 64, waveH - 8);
      this._desiredDir.set(tx - enemy.position.x, ty - enemy.position.y, tz - enemy.position.z).normalize();
      enemy.speed += (24 - enemy.speed) * Math.min(1, dt * 2.2);
    }
    this._steerEnemy(enemy, this._desiredDir, dt, 2.5);
    enemy.position.y = THREE.MathUtils.clamp(enemy.position.y, waveH - 68, waveH - 4.5);
  }

  _steerEnemy(enemy, desiredDir, dt, turnSpeed) {
    const targetYaw = Math.atan2(-desiredDir.x, -desiredDir.z);
    const yawDiff = wrapAngle(targetYaw - enemy.yaw);
    const maxStep = turnSpeed * dt;
    const applied = THREE.MathUtils.clamp(yawDiff, -maxStep, maxStep);
    enemy.yaw = wrapAngle(enemy.yaw + applied);
    enemy.turnRate = dt > 0.0001 ? applied / dt : 0;

    const targetPitch = Math.asin(THREE.MathUtils.clamp(desiredDir.y, -0.88, 0.88));
    enemy.pitch += (targetPitch - enemy.pitch) * Math.min(1, dt * 4.2);

    const targetRoll = THREE.MathUtils.clamp(enemy.turnRate * 0.28, -0.58, 0.58);
    enemy.roll += (targetRoll - enemy.roll) * Math.min(1, dt * 4.8);
  }

  _updateTether(dt, physics, input, safeRetreat) {
    if (!this._tether) return;
    const { enemy } = this._tether;

    if (
      !enemy ||
      enemy.dead ||
      this.enemies.indexOf(enemy) === -1 ||
      enemy.stunned ||
      safeRetreat
    ) {
      this._releaseTether(false);
      return;
    }

    // Drag player speed gently
    physics.speed = Math.max(4, physics.speed - dt * 8);
    this._tether.elapsed += dt;

    // Update turret anchor point
    if (enemy.rig?.getMouthOrTurretWorldPos) {
      enemy.rig.getMouthOrTurretWorldPos(this._tether.turretPos);
    } else {
      this._tether.turretPos.copy(enemy.position);
    }

    const tetherDist = this._tether.turretPos.distanceTo(physics.position);
    const steerMag = Math.abs((input?.leftPull || 0) - (input?.rightPull || 0));
    if (steerMag > 0.65) {
      this._tether.carveAccum += dt;
    } else {
      this._tether.carveAccum = Math.max(0, this._tether.carveAccum - dt * 0.4);
    }

    const tension = THREE.MathUtils.clamp(
      0.28 + Math.max(0, (tetherDist - 40) / 90) * 0.45 + (this._tether.carveAccum / 0.75) * 0.55,
      0.2,
      1.0
    );
    this._tether.tension = tension;
    this.combatFX?.setHarpoonTether?.(true, this._tether.turretPos, physics.position, tension);

    // Snap via hard carve, breaching, diving deep, or over-extension
    const hardCarveBreak = this._tether.carveAccum >= 0.75;
    const breachOrDiveBreak =
      physics.state === 'BREACH_LAUNCH' || physics.altitude > 14 || physics.altitude < -22;
    const distanceBreak = tetherDist > 165;

    if (hardCarveBreak || breachOrDiveBreak || distanceBreak) {
      this._releaseTether(true);
      this.combatFX?.spawnArmorShatter?.(physics.position, 10, '#f5c869');
      this._emit({ type: 'toast', message: 'Harpoon Tether Snapped!', style: 'amber' });
    }
  }

  _updateAegisAutoZap(dt, physics, upgrades, safeRetreat) {
    const aegisLv = upgrades?.aegis || 0;
    if (aegisLv <= 0 || safeRetreat) return;

    this._aegisTimer -= dt;
    if (this._aegisTimer > 0) return;

    let nearest = null;
    let nearestDist = 58;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const d = e.position.distanceTo(physics.position);
      if (d <= nearestDist) {
        nearestDist = d;
        nearest = e;
      }
    }

    if (!nearest) {
      this._aegisTimer = 0.25;
      return;
    }

    this._aegisTimer = Math.max(0.8, 3.5 - aegisLv * 0.6);
    nearest.hp -= 45;
    nearest.hitFlash = 0.85;
    this.combatFX?.spawnAegisZap?.(physics.position, nearest.position);
    this.audio?.playChime?.(880, 1);

    if (nearest.hp <= 0) {
      this._tmpB.copy(nearest.position).sub(physics.position).normalize().multiplyScalar(22);
      this._defeatEnemy(nearest, this._tmpB);
    }
  }

  _handleCollisions(physics, upgrades, buffMods, safeRetreat) {
    const hornPlate = upgrades?.hornPlate || 0;
    const aegisLv = upgrades?.aegis || 0;
    const ramMult = buffMods?.ramMult || 1.0;
    const dmgMult = buffMods?.damageMult || 1.0;
    const isRamming =
      physics.cavitationLevel > 0.22 ||
      physics.speed > 33 ||
      physics.state === 'BREACH_LAUNCH';

    const defeated = [];

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const dist = e.position.distanceTo(physics.position);

      // 1. Bow Horn Supercavitation Ram & High-Speed Slam (ZERO player damage!)
      if (isRamming && dist < e.hitRadius + 7.5 && e.ramCooldown <= 0) {
        e.ramCooldown = 0.85;
        e.attackCooldown = 1.6;
        e.hitFlash = 1.0;
        this.invulnTimer = Math.max(this.invulnTimer, 0.5);

        if (this._tether && this._tether.enemy === e) {
          this._releaseTether(true);
        }

        const impactDir = this._tmpB.copy(e.position).sub(physics.position);
        if (impactDir.lengthSq() < 0.01) {
          impactDir.set(-Math.sin(physics.yaw), 0.15, -Math.cos(physics.yaw));
        } else {
          impactDir.normalize();
        }

        this.combatFX?.spawnShockwave?.(
          e.position,
          e.stunned ? '#f5c869' : '#5ef7ea',
          e.isBoss ? 56 : 36,
          0.75
        );
        this.combatFX?.spawnArmorShatter?.(e.position, e.isBoss ? 24 : 18, '#ff6b4a');
        this.audio?.playRamImpact?.(true);
        this.camDir?.addTrauma?.(0.65);
        this._emit({ type: 'hitstop', duration: 0.11 });

        if (e.isBoss) {
          let dmg = (65 + physics.cavitationLevel * 75) * (1 + hornPlate * 0.2) * ramMult;
          if (e.stunned) dmg *= 2.0;
          e.hp -= dmg;
          if (e.armor > 0) e.armor = Math.max(0, e.armor - 1);
          e.knockbackVel.copy(impactDir).multiplyScalar(38);
          e.telegraph = 0;
          if (!e.stunned) {
            e.bossPhase = 'recover';
            e.phaseTimer = 1.25;
          }
          if (e.hp <= 0) {
            defeated.push({ enemy: e, launchVel: impactDir.clone().multiplyScalar(42) });
          }
        } else {
          const launchVel = impactDir.clone().multiplyScalar(54);
          launchVel.y += 18;
          defeated.push({ enemy: e, launchVel });
        }
        continue;
      }

      // 2. Non-ramming collision damages player (with Zero-Permadeath Biolume Shield!)
      if (
        !safeRetreat &&
        !isRamming &&
        !e.stunned &&
        e.ramCooldown <= 0 &&
        e.attackCooldown <= 0 &&
        this.invulnTimer <= 0 &&
        dist < e.hitRadius + 6.0
      ) {
        const baseDmg = e.isBoss ? 16 : 7;
        const armorScale = Math.max(0.45, 1 - aegisLv * 0.15);
        const dmg = Math.max(1, Math.round(baseDmg * armorScale * dmgMult));

        if (physics.vitality - dmg <= 15 && this.aegisEmergencyCooldown <= 0) {
          physics.vitality = 28;
          this.aegisEmergencyCooldown = 28;
          this.invulnTimer = 3.5;
          this._releaseTether(true);

          for (let j = 0; j < this.enemies.length; j++) {
            const other = this.enemies[j];
            if (!other.dead && other.position.distanceTo(physics.position) < 120) {
              other.stunned = true;
              other.stunTimer = Math.max(other.stunTimer, 4.0);
              other.telegraph = 0;
              other.lockTimer = 0;
              if (other.isBoss) other.bossPhase = 'stunned';
            }
          }

          this.combatFX?.spawnShockwave?.(physics.position, '#5ef7ea', 78, 0.95);
          this.camDir?.addTrauma?.(0.5);
          this._emit({ type: 'shield' });
          this._emit({
            type: 'toast',
            message: 'Biolume Aegis pulsed · Dive or Anchor to recover!',
            style: 'amber',
          });
        } else {
          physics.vitality = Math.max(10, physics.vitality - dmg);
          this.invulnTimer = 1.25;
          e.attackCooldown = 1.8;
          this.camDir?.addTrauma?.(e.isBoss ? 0.45 : 0.24);
          this._emit({ type: 'damage', amount: dmg });
        }
      }
    }

    for (const item of defeated) {
      this._defeatEnemy(item.enemy, item.launchVel);
    }
  }

  _updateWrecks(dt) {
    for (let i = this._wrecks.length - 1; i >= 0; i--) {
      const w = this._wrecks[i];
      w.timer -= dt;
      w.velocity.y -= 18 * dt;
      w.position.addScaledVector(w.velocity, dt);
      if (w.rig?.root) {
        w.rig.root.position.copy(w.position);
        w.rig.root.rotation.x += w.spin.x * dt;
        w.rig.root.rotation.y += w.spin.y * dt;
        w.rig.root.rotation.z += w.spin.z * dt;
        const s = Math.max(0.05, w.timer / w.maxTimer);
        w.rig.root.scale.setScalar(s);
      }
      if (w.timer <= 0) {
        this._disposeEnemyRig(w);
        this._wrecks.splice(i, 1);
      }
    }
  }

  update(
    dt,
    time,
    physics,
    input,
    waveField,
    weatherState,
    upgrades = {},
    buffMods = {},
    inSafeSanctuary = false
  ) {
    this._upgrades = upgrades || {};

    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.aegisEmergencyCooldown = Math.max(0, this.aegisEmergencyCooldown - dt);
    this._raptorRoarCooldown = Math.max(0, this._raptorRoarCooldown - dt);
    this._armorDeflectToastCooldown = Math.max(0, this._armorDeflectToastCooldown - dt);

    if (this.mode === 'peaceful') {
      if (this.enemies.length > 0 || this._wrecks.length > 0 || this._tether) {
        this._clearAllHostiles();
      }
      return;
    }

    if (!physics) return;

    const safeRetreat = inSafeSanctuary && physics.state === 'ANCHORED_DRIFT';
    if (safeRetreat && this._tether) {
      this._releaseTether(false);
    }

    this._updateSpawning(dt, physics, waveField, inSafeSanctuary);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead) {
        this.enemies.splice(i, 1);
        continue;
      }

      e.age += dt;
      e.hitFlash = Math.max(0, e.hitFlash - dt * 3.8);
      e.ramCooldown = Math.max(0, e.ramCooldown - dt);
      e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      if (e.isBoss) {
        this._updateBossAI(e, dt, time, physics, waveField, safeRetreat);
      } else {
        this._updateMobAI(e, dt, time, physics, waveField, safeRetreat, inSafeSanctuary);
      }

      // Integrate velocity + knockback
      const cosP = Math.cos(e.pitch);
      e.velocity.set(-Math.sin(e.yaw) * cosP * e.speed, Math.sin(e.pitch) * e.speed, -Math.cos(e.yaw) * cosP * e.speed);
      e.position.addScaledVector(e.velocity, dt);
      if (e.knockbackVel.lengthSq() > 0.05) {
        e.position.addScaledVector(e.knockbackVel, dt);
        e.knockbackVel.multiplyScalar(Math.max(0, 1 - dt * 4.5));
      }

      // Keep surface skiffs snapped near wave height after integration
      if (e.type === ENEMY_TYPES.HARPOON_SKIFF) {
        const wh = sampleWaveHeight(waveField, e.position.x, e.position.z);
        e.position.y = wh + 0.55;
      }

      // Sync rig transform and shader visuals
      if (e.rig?.root) {
        e.rig.root.position.copy(e.position);
        e.rig.root.rotation.set(e.pitch, e.yaw, e.roll);
      }
      e.rig?.updateVisuals?.(dt, time, {
        speed: e.speed,
        turnRate: e.turnRate,
        telegraph: e.telegraph,
        stunned: e.stunned,
        hitFlash: e.hitFlash,
        armorRatio: e.maxArmor > 0 ? e.armor / e.maxArmor : 1,
        searchlightAlert: e.searchlightAlert,
        sunDir: weatherState?.sunDir,
      });

      const dist = e.position.distanceTo(physics.position);
      if (dist <= e.sightRange) {
        this._tryUnlockCodex(e);
      }

      // Despawn far-away ambient mobs so realm encounters stay lively
      if (!e.isBoss && dist > 460 && (!this._tether || this._tether.enemy !== e)) {
        this._disposeEnemyRig(e);
        this.enemies.splice(i, 1);
      }
    }

    this._updateTether(dt, physics, input, safeRetreat);
    this._updateAegisAutoZap(dt, physics, this._upgrades, safeRetreat);
    this._handleCollisions(physics, this._upgrades, buffMods, safeRetreat);
    this._updateWrecks(dt);
  }

  shiftOrigin(dx, dz) {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      e.position.x -= dx;
      e.position.z -= dz;
      if (e.rig?.root) {
        e.rig.root.position.x -= dx;
        e.rig.root.position.z -= dz;
      }
    }
    for (let i = 0; i < this._wrecks.length; i++) {
      const w = this._wrecks[i];
      w.position.x -= dx;
      w.position.z -= dz;
      if (w.rig?.root) {
        w.rig.root.position.x -= dx;
        w.rig.root.position.z -= dz;
      }
    }
    if (this._tether?.turretPos) {
      this._tether.turretPos.x -= dx;
      this._tether.turretPos.z -= dz;
    }
  }
}
