import * as THREE from 'three';

const _UP = new THREE.Vector3(0, 1, 0);
const _DIR = new THREE.Vector3();
const _MID = new THREE.Vector3();
const _PERP_A = new THREE.Vector3();
const _PERP_B = new THREE.Vector3();
const _TMP_COLOR = new THREE.Color();
const _COLOR_AMBER = new THREE.Color('#ffaa44');
const _COLOR_CRIMSON = new THREE.Color('#ff2d20');

const SHOCKWAVE_POOL_SIZE = 8;
const SHARD_POOL_SIZE = 64;
const ZAP_POOL_SIZE = 4;
const ZAP_SEGMENTS = 10;
const ZAP_VERTS = ZAP_SEGMENTS + 1;
const ZAP_DURATION = 0.28;

/**
 * Pooled combat & world-interaction visual effects:
 * - Expanding additive shockwave rings (ram impacts, sonic parries, boss arrivals)
 * - Tumbling 3D jagged chitin/metal armor shatter shards
 * - Glowing taut 3D harpoon tether beam with warning color pulse
 * - Jagged 10-segment golden-cyan Aegis Spire lightning arcs
 */
export class CombatFX {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'PelagiaCombatFX';
    this.scene.add(this.group);
    this._lastTime = 0;

    this._buildShockwavePool();
    this._buildShardPool();
    this._buildHarpoonTether();
    this._buildZapPool();
  }

  _buildShockwavePool() {
    this.shockwaveGeo = new THREE.RingGeometry(0.82, 1.0, 64);
    this.shockwaveGeo.rotateX(-Math.PI / 2);
    this.shockwaves = [];
    this.shockwaveCursor = 0;

    const shockwaveVert = /* glsl */ `
      varying vec2 vLocalXZ;
      void main() {
        vLocalXZ = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    const shockwaveFrag = /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vLocalXZ;
      void main() {
        float r = length(vLocalXZ);
        float t = clamp((r - 0.82) / 0.18, 0.0, 1.0);
        float trail = smoothstep(0.0, 0.72, t) * 0.22;
        float rim = pow(max(t, 0.0001), 4.5) * smoothstep(1.0, 0.9, t);
        float outerFade = smoothstep(1.0, 0.96, t);
        float alpha = (trail + rim * 0.88) * outerFade * uOpacity;
        vec3 col = mix(uColor, vec3(1.0, 0.98, 0.94), rim * 0.42);
        gl_FragColor = vec4(col, alpha);
      }
    `;

    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color('#5ef7ea') },
          uOpacity: { value: 0.0 },
        },
        vertexShader: shockwaveVert,
        fragmentShader: shockwaveFrag,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.shockwaveGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 12;
      this.group.add(mesh);

      this.shockwaves.push({
        mesh,
        mat,
        active: false,
        elapsed: 0,
        duration: 0.75,
        maxRadius: 48,
      });
    }
  }

  _buildShardPool() {
    this.shardGeo = new THREE.OctahedronGeometry(1.0, 0);
    this.shards = [];
    this.shardCursor = 0;

    for (let i = 0; i < SHARD_POOL_SIZE; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: '#ff6b4a',
        emissive: '#ff6b4a',
        emissiveIntensity: 0.65,
        roughness: 0.35,
        metalness: 0.6,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.shardGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);

      this.shards.push({
        mesh,
        mat,
        active: false,
        elapsed: 0,
        life: 1.0,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        baseScale: new THREE.Vector3(1, 0.35, 1.3),
      });
    }
  }

  _buildHarpoonTether() {
    this.tetherActive = false;
    this.tetherTension = 0;
    this.tetherFrom = new THREE.Vector3();
    this.tetherTo = new THREE.Vector3();

    this.tetherCoreGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 8, 1, true);
    this.tetherCoreMat = new THREE.MeshBasicMaterial({
      color: '#ffaa44',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.tetherCore = new THREE.Mesh(this.tetherCoreGeo, this.tetherCoreMat);
    this.tetherCore.visible = false;
    this.tetherCore.frustumCulled = false;
    this.tetherCore.renderOrder = 10;
    this.group.add(this.tetherCore);

    this.tetherGlowGeo = new THREE.CylinderGeometry(0.46, 0.46, 1, 8, 1, true);
    this.tetherGlowMat = new THREE.MeshBasicMaterial({
      color: '#ff6e2a',
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.tetherGlow = new THREE.Mesh(this.tetherGlowGeo, this.tetherGlowMat);
    this.tetherGlow.visible = false;
    this.tetherGlow.frustumCulled = false;
    this.tetherGlow.renderOrder = 9;
    this.group.add(this.tetherGlow);
  }

  _buildZapPool() {
    this.zaps = [];
    this.zapCursor = 0;

    for (let i = 0; i < ZAP_POOL_SIZE; i++) {
      const goldPositions = new Float32Array(ZAP_VERTS * 3);
      const goldGeo = new THREE.BufferGeometry();
      goldGeo.setAttribute('position', new THREE.BufferAttribute(goldPositions, 3));
      const goldMat = new THREE.LineBasicMaterial({
        color: '#f5d06e',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const goldLine = new THREE.Line(goldGeo, goldMat);
      goldLine.visible = false;
      goldLine.frustumCulled = false;
      goldLine.renderOrder = 14;
      this.group.add(goldLine);

      const cyanPositions = new Float32Array(ZAP_VERTS * 3);
      const cyanGeo = new THREE.BufferGeometry();
      cyanGeo.setAttribute('position', new THREE.BufferAttribute(cyanPositions, 3));
      const cyanMat = new THREE.LineBasicMaterial({
        color: '#5ef7ea',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const cyanLine = new THREE.Line(cyanGeo, cyanMat);
      cyanLine.visible = false;
      cyanLine.frustumCulled = false;
      cyanLine.renderOrder = 13;
      this.group.add(cyanLine);

      this.zaps.push({
        goldLine,
        goldGeo,
        goldMat,
        cyanLine,
        cyanGeo,
        cyanMat,
        active: false,
        elapsed: 0,
        duration: ZAP_DURATION,
      });
    }
  }

  spawnShockwave(pos, colorHex = '#5ef7ea', maxRadius = 48, duration = 0.75) {
    if (!pos) return;
    let slot = null;
    for (let i = 0; i < this.shockwaves.length; i++) {
      if (!this.shockwaves[i].active) {
        slot = this.shockwaves[i];
        break;
      }
    }
    if (!slot) {
      slot = this.shockwaves[this.shockwaveCursor % this.shockwaves.length];
      this.shockwaveCursor++;
    }

    slot.active = true;
    slot.elapsed = 0;
    slot.duration = Math.max(0.12, duration);
    slot.maxRadius = Math.max(2, maxRadius);
    slot.mat.uniforms.uColor.value.set(colorHex);
    slot.mat.uniforms.uOpacity.value = 0.58;
    slot.mesh.position.set(pos.x, pos.y, pos.z);
    slot.mesh.scale.set(1.5, 1.0, 1.5);
    slot.mesh.visible = true;
  }

  spawnArmorShatter(pos, count = 18, colorHex = '#ff6b4a') {
    if (!pos) return;
    const spawnCount = Math.max(1, Math.min(SHARD_POOL_SIZE, Math.round(count)));

    for (let i = 0; i < spawnCount; i++) {
      let slot = null;
      for (let j = 0; j < this.shards.length; j++) {
        const idx = (this.shardCursor + j) % this.shards.length;
        if (!this.shards[idx].active) {
          slot = this.shards[idx];
          this.shardCursor = (idx + 1) % this.shards.length;
          break;
        }
      }
      if (!slot) {
        slot = this.shards[this.shardCursor % this.shards.length];
        this.shardCursor = (this.shardCursor + 1) % this.shards.length;
      }

      slot.active = true;
      slot.elapsed = 0;
      slot.life = 0.85 + Math.random() * 0.7;

      const theta = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.15) * Math.PI * 0.75;
      const spd = 14 + Math.random() * 28;
      slot.vel.set(
        Math.cos(theta) * Math.cos(elev) * spd,
        Math.sin(elev) * spd + 6 + Math.random() * 10,
        Math.sin(theta) * Math.cos(elev) * spd
      );
      slot.spin.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      slot.baseScale.set(
        0.55 + Math.random() * 0.9,
        0.16 + Math.random() * 0.24,
        0.85 + Math.random() * 1.15
      );

      slot.mat.color.set(colorHex);
      slot.mat.emissive.set(colorHex);
      slot.mat.emissiveIntensity = 0.6 + Math.random() * 0.55;
      slot.mat.opacity = 0.98;

      slot.mesh.position.set(
        pos.x + (Math.random() - 0.5) * 3.5,
        pos.y + (Math.random() - 0.5) * 2.5,
        pos.z + (Math.random() - 0.5) * 3.5
      );
      slot.mesh.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2
      );
      slot.mesh.scale.copy(slot.baseScale);
      slot.mesh.visible = true;
    }
  }

  setHarpoonTether(active, fromWorldPos = null, toWorldPos = null, tension = 0) {
    if (!active || !fromWorldPos || !toWorldPos) {
      this.tetherActive = false;
      this.tetherTension = 0;
      this.tetherCore.visible = false;
      this.tetherGlow.visible = false;
      return;
    }

    this.tetherActive = true;
    this.tetherTension = Math.max(0, Math.min(1, Number(tension) || 0));
    this.tetherFrom.set(fromWorldPos.x, fromWorldPos.y, fromWorldPos.z);
    this.tetherTo.set(toWorldPos.x, toWorldPos.y, toWorldPos.z);
    this._syncTetherTransform(this._lastTime);
  }

  _syncTetherTransform(time) {
    _DIR.subVectors(this.tetherTo, this.tetherFrom);
    const len = _DIR.length();
    if (len < 0.01) {
      this.tetherCore.visible = false;
      this.tetherGlow.visible = false;
      return;
    }

    _MID.addVectors(this.tetherFrom, this.tetherTo).multiplyScalar(0.5);
    _DIR.multiplyScalar(1 / len);

    this.tetherCore.visible = true;
    this.tetherGlow.visible = true;

    this.tetherCore.position.copy(_MID);
    this.tetherGlow.position.copy(_MID);
    this.tetherCore.quaternion.setFromUnitVectors(_UP, _DIR);
    this.tetherGlow.quaternion.copy(this.tetherCore.quaternion);

    const pulseRate = 5.5 + this.tetherTension * 16.0;
    const pulse = 0.5 + 0.5 * Math.sin(time * pulseRate);
    const warnMix = Math.min(1, Math.max(0, this.tetherTension * 0.85 + pulse * (0.2 + this.tetherTension * 0.45)));

    _TMP_COLOR.copy(_COLOR_AMBER).lerp(_COLOR_CRIMSON, warnMix);
    this.tetherCoreMat.color.copy(_TMP_COLOR);
    this.tetherGlowMat.color.copy(_TMP_COLOR);

    const thickness = 0.85 + (1 - this.tetherTension * 0.25) * 0.25 + pulse * 0.22;
    this.tetherCore.scale.set(thickness, len, thickness);
    this.tetherGlow.scale.set(thickness * (1.1 + this.tetherTension * 0.55), len, thickness * (1.1 + this.tetherTension * 0.55));

    this.tetherCoreMat.opacity = 0.78 + pulse * 0.2;
    this.tetherGlowMat.opacity = 0.24 + this.tetherTension * 0.26 + pulse * 0.14;
  }

  spawnAegisZap(fromWorldPos, toWorldPos) {
    if (!fromWorldPos || !toWorldPos) return;
    let slot = null;
    for (let i = 0; i < this.zaps.length; i++) {
      if (!this.zaps[i].active) {
        slot = this.zaps[i];
        break;
      }
    }
    if (!slot) {
      slot = this.zaps[this.zapCursor % this.zaps.length];
      this.zapCursor++;
    }

    _DIR.set(
      toWorldPos.x - fromWorldPos.x,
      toWorldPos.y - fromWorldPos.y,
      toWorldPos.z - fromWorldPos.z
    );
    const dist = Math.max(0.01, _DIR.length());
    _DIR.multiplyScalar(1 / dist);

    // Build orthonormal perpendicular basis for jagged arc displacement
    if (Math.abs(_DIR.y) < 0.92) {
      _PERP_A.crossVectors(_DIR, _UP).normalize();
    } else {
      _PERP_A.set(1, 0, 0).cross(_DIR).normalize();
    }
    _PERP_B.crossVectors(_DIR, _PERP_A).normalize();

    const jitterAmp = Math.min(4.8, Math.max(0.8, dist * 0.08));
    const goldArr = slot.goldGeo.attributes.position.array;
    const cyanArr = slot.cyanGeo.attributes.position.array;

    for (let i = 0; i < ZAP_VERTS; i++) {
      const f = i / ZAP_SEGMENTS;
      const bx = fromWorldPos.x + (toWorldPos.x - fromWorldPos.x) * f;
      const by = fromWorldPos.y + (toWorldPos.y - fromWorldPos.y) * f;
      const bz = fromWorldPos.z + (toWorldPos.z - fromWorldPos.z) * f;

      const env = Math.sin(f * Math.PI);
      const ja = (Math.random() - 0.5) * 2 * jitterAmp * env;
      const jb = (Math.random() - 0.5) * 2 * jitterAmp * env;
      const ca = (Math.random() - 0.5) * 2 * jitterAmp * 1.25 * env;
      const cb = (Math.random() - 0.5) * 2 * jitterAmp * 1.25 * env;

      goldArr[i * 3] = bx + _PERP_A.x * ja + _PERP_B.x * jb;
      goldArr[i * 3 + 1] = by + _PERP_A.y * ja + _PERP_B.y * jb;
      goldArr[i * 3 + 2] = bz + _PERP_A.z * ja + _PERP_B.z * jb;

      cyanArr[i * 3] = bx + _PERP_A.x * ca + _PERP_B.x * cb;
      cyanArr[i * 3 + 1] = by + _PERP_A.y * ca + _PERP_B.y * cb;
      cyanArr[i * 3 + 2] = bz + _PERP_A.z * ca + _PERP_B.z * cb;
    }

    slot.goldGeo.attributes.position.needsUpdate = true;
    slot.cyanGeo.attributes.position.needsUpdate = true;
    slot.goldMat.opacity = 1.0;
    slot.cyanMat.opacity = 0.85;
    slot.goldLine.visible = true;
    slot.cyanLine.visible = true;
    slot.active = true;
    slot.elapsed = 0;
    slot.duration = ZAP_DURATION;
  }

  update(dt, time = 0) {
    const step = Math.min(Math.max(dt || 0, 0), 0.1);
    this._lastTime = time;

    // Expanding shockwaves
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.elapsed += step;
      const p = sw.elapsed / sw.duration;
      if (p >= 1.0) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const ease = 1.0 - Math.pow(1.0 - p, 2.2);
      const radius = 1.5 + (sw.maxRadius - 1.5) * ease;
      sw.mesh.scale.set(radius, 1.0, radius);
      sw.mat.uniforms.uOpacity.value = Math.max(0, (1.0 - p) * (1.0 - p * 0.35) * 0.58);
    }

    // Tumbling 3D armor shatter shards
    const drag = Math.exp(-step * 0.65);
    for (let i = 0; i < this.shards.length; i++) {
      const sh = this.shards[i];
      if (!sh.active) continue;
      sh.elapsed += step;
      const p = sh.elapsed / sh.life;
      if (p >= 1.0) {
        sh.active = false;
        sh.mesh.visible = false;
        continue;
      }
      sh.vel.y -= 26.0 * step;
      sh.vel.multiplyScalar(drag);
      sh.mesh.position.addScaledVector(sh.vel, step);
      sh.mesh.rotation.x += sh.spin.x * step;
      sh.mesh.rotation.y += sh.spin.y * step;
      sh.mesh.rotation.z += sh.spin.z * step;

      const fade = p < 0.6 ? 1.0 : 1.0 - (p - 0.6) / 0.4;
      sh.mat.opacity = Math.max(0, fade);
      sh.mat.emissiveIntensity = 0.25 + fade * 0.85;
      const shrink = 0.45 + fade * 0.55;
      sh.mesh.scale.set(
        sh.baseScale.x * shrink,
        sh.baseScale.y * shrink,
        sh.baseScale.z * shrink
      );
    }

    // Glowing taut harpoon tether warning pulse
    if (this.tetherActive) {
      this._syncTetherTransform(time);
    }

    // Jagged Aegis lightning arcs (0.28s fade)
    for (let i = 0; i < this.zaps.length; i++) {
      const z = this.zaps[i];
      if (!z.active) continue;
      z.elapsed += step;
      const p = z.elapsed / z.duration;
      if (p >= 1.0) {
        z.active = false;
        z.goldLine.visible = false;
        z.cyanLine.visible = false;
        continue;
      }
      const flicker = 0.72 + 0.28 * Math.sin(time * 95 + i * 2.1);
      const fade = Math.max(0, (1.0 - p) * flicker);
      z.goldMat.opacity = fade;
      z.cyanMat.opacity = fade * 0.85;
    }
  }

  shiftOrigin(dx, dz) {
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.mesh.position.x -= dx;
      sw.mesh.position.z -= dz;
    }

    for (let i = 0; i < this.shards.length; i++) {
      const sh = this.shards[i];
      if (!sh.active) continue;
      sh.mesh.position.x -= dx;
      sh.mesh.position.z -= dz;
    }

    if (this.tetherActive) {
      this.tetherFrom.x -= dx;
      this.tetherFrom.z -= dz;
      this.tetherTo.x -= dx;
      this.tetherTo.z -= dz;
      this.tetherCore.position.x -= dx;
      this.tetherCore.position.z -= dz;
      this.tetherGlow.position.x -= dx;
      this.tetherGlow.position.z -= dz;
    }

    for (let i = 0; i < this.zaps.length; i++) {
      const z = this.zaps[i];
      if (!z.active) continue;
      const goldArr = z.goldGeo.attributes.position.array;
      const cyanArr = z.cyanGeo.attributes.position.array;
      for (let v = 0; v < ZAP_VERTS; v++) {
        goldArr[v * 3] -= dx;
        goldArr[v * 3 + 2] -= dz;
        cyanArr[v * 3] -= dx;
        cyanArr[v * 3 + 2] -= dz;
      }
      z.goldGeo.attributes.position.needsUpdate = true;
      z.cyanGeo.attributes.position.needsUpdate = true;
    }
  }
}
