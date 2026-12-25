import * as THREE from 'three';

function createSoftDropletTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.32, 'rgba(235, 250, 255, 0.72)');
  grad.addColorStop(0.68, 'rgba(180, 238, 246, 0.22)');
  grad.addColorStop(1.0, 'rgba(160, 225, 240, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * GPU-friendly particle & atmospheric effect systems:
 * slanted monsoon rain, jagged 3D lightning bolts, soft misty breach/splash droplets,
 * supercavitation bubble streams, underwater marine snow & sun shafts,
 * subtle wingtip vapor ribbons, and expanding whale-song sonar ring.
 */
export class WeatherFX {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'PelagiaWeatherFX';
    this.scene.add(this.group);

    this.softTex = createSoftDropletTexture();

    this._buildRain();
    this._buildLightning();
    this._buildSprayPool();
    this._buildUnderwaterSnowAndShafts();
    this._buildWingtipRibbons();
    this._buildSonarSphere();
  }

  _buildRain() {
    this.rainCount = 650;
    const pos = new Float32Array(this.rainCount * 6);
    this.rainOffsets = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainOffsets[i * 3] = (Math.random() - 0.5) * 160;
      this.rainOffsets[i * 3 + 1] = Math.random() * 90;
      this.rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 160;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#c8e4ea',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.rainMesh = new THREE.LineSegments(geo, this.rainMat);
    this.rainMesh.frustumCulled = false;
    this.group.add(this.rainMesh);
  }

  _buildLightning() {
    this.boltMat = new THREE.LineBasicMaterial({
      color: '#d8f4ff',
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
    });
    this.boltGeo = new THREE.BufferGeometry();
    this.boltVerts = new Float32Array(22 * 3);
    this.boltGeo.setAttribute('position', new THREE.BufferAttribute(this.boltVerts, 3));
    this.boltMesh = new THREE.Line(this.boltGeo, this.boltMat);
    this.boltMesh.frustumCulled = false;
    this.group.add(this.boltMesh);
    this.boltLife = 0;
  }

  _buildSprayPool() {
    this.sprayCount = 420;
    this.sprayPos = new Float32Array(this.sprayCount * 3);
    this.sprayVel = new Float32Array(this.sprayCount * 3);
    this.sprayLife = new Float32Array(this.sprayCount);
    this.sprayCursor = 0;
    for (let i = 0; i < this.sprayCount; i++) {
      this.sprayPos[i * 3 + 1] = -9999;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.sprayPos, 3));
    this.sprayMat = new THREE.PointsMaterial({
      color: '#e8f7fa',
      map: this.softTex,
      size: 2.35,
      alphaTest: 0.01,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.sprayMesh = new THREE.Points(geo, this.sprayMat);
    this.sprayMesh.frustumCulled = false;
    this.group.add(this.sprayMesh);
  }

  _buildUnderwaterSnowAndShafts() {
    this.snowCount = 260;
    const pos = new Float32Array(this.snowCount * 3);
    for (let i = 0; i < this.snowCount; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 110;
      pos[i * 3 + 1] = -Math.random() * 68;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 110;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.snowMat = new THREE.PointsMaterial({
      color: '#8af7ee',
      map: this.softTex,
      size: 0.95,
      alphaTest: 0.01,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.snowMesh = new THREE.Points(geo, this.snowMat);
    this.snowMesh.frustumCulled = false;
    this.group.add(this.snowMesh);

    // Subtle volumetric sun-shaft cones visible underwater
    this.shaftGroup = new THREE.Group();
    const shaftMat = new THREE.MeshBasicMaterial({
      color: '#5aeae2',
      transparent: true,
      opacity: 0.045,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 6; i++) {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(4, 15, 78, 12, 1, true), shaftMat);
      cone.position.set((Math.random() - 0.5) * 70, -35, (Math.random() - 0.5) * 70);
      cone.rotation.z = 0.25;
      cone.rotation.x = 0.14;
      this.shaftGroup.add(cone);
    }
    this.shaftGroup.visible = false;
    this.group.add(this.shaftGroup);
  }

  _buildWingtipRibbons() {
    this.ribbonLen = 28;
    const buildTrail = () => {
      const arr = new Float32Array(this.ribbonLen * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const mat = new THREE.LineBasicMaterial({
        color: '#d8f4f8',
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.group.add(line);
      return { arr, geo, mat, pts: Array.from({ length: this.ribbonLen }, () => new THREE.Vector3()) };
    };
    this.leftRibbon = buildTrail();
    this.rightRibbon = buildTrail();
    this.ribbonInit = false;
  }

  _buildSonarSphere() {
    this.sonarMat = new THREE.MeshBasicMaterial({
      color: '#5ef7ea',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sonarMesh = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.0, 64), this.sonarMat);
    this.sonarMesh.rotation.x = -Math.PI / 2;
    this.sonarMesh.visible = false;
    this.group.add(this.sonarMesh);
    this.sonarActive = false;
    this.sonarRadius = 0;
    this.sonarMaxRadius = 500;
    this.sonarOrigin = new THREE.Vector3();
  }

  spawnLightning(strikePos) {
    let curX = strikePos.x;
    let curY = 360;
    let curZ = strikePos.z;
    for (let i = 0; i < 22; i++) {
      this.boltVerts[i * 3] = curX;
      this.boltVerts[i * 3 + 1] = curY;
      this.boltVerts[i * 3 + 2] = curZ;
      curY -= 360 / 21;
      curX += (Math.random() - 0.5) * 34;
      curZ += (Math.random() - 0.5) * 34;
    }
    this.boltGeo.attributes.position.needsUpdate = true;
    this.boltLife = 0.28;
    this.boltMat.opacity = 1.0;
  }

  spawnSprayBurst(origin, count = 48, spread = 14, upVel = 22) {
    for (let i = 0; i < count; i++) {
      const idx = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayCount;
      this.sprayPos[idx * 3] = origin.x + (Math.random() - 0.5) * 6;
      this.sprayPos[idx * 3 + 1] = origin.y + Math.random() * 2;
      this.sprayPos[idx * 3 + 2] = origin.z + (Math.random() - 0.5) * 6;
      const a = Math.random() * Math.PI * 2;
      const spd = Math.random() * spread;
      this.sprayVel[idx * 3] = Math.cos(a) * spd;
      this.sprayVel[idx * 3 + 1] = upVel * (0.45 + Math.random() * 0.85);
      this.sprayVel[idx * 3 + 2] = Math.sin(a) * spd;
      this.sprayLife[idx] = 0.85 + Math.random() * 0.85;
    }
  }

  spawnBubbleStream(origin, velDir, count = 6) {
    for (let i = 0; i < count; i++) {
      const idx = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayCount;
      this.sprayPos[idx * 3] = origin.x + (Math.random() - 0.5) * 3.5;
      this.sprayPos[idx * 3 + 1] = origin.y + (Math.random() - 0.5) * 2.5;
      this.sprayPos[idx * 3 + 2] = origin.z + (Math.random() - 0.5) * 3.5;
      this.sprayVel[idx * 3] = -velDir.x * 0.25 + (Math.random() - 0.5) * 4;
      this.sprayVel[idx * 3 + 1] = 2.0 + Math.random() * 4;
      this.sprayVel[idx * 3 + 2] = -velDir.z * 0.25 + (Math.random() - 0.5) * 4;
      this.sprayLife[idx] = 0.5 + Math.random() * 0.45;
    }
  }

  triggerSonar(origin, maxRange) {
    this.sonarActive = true;
    this.sonarRadius = 6;
    this.sonarMaxRadius = maxRange;
    this.sonarOrigin.copy(origin);
    this.sonarMesh.position.set(origin.x, Math.max(origin.y, 1.5), origin.z);
    this.sonarMesh.visible = true;
  }

  update(dt, time, cameraPos, physics, weatherState, leftTip, rightTip) {
    const underwater = cameraPos.y < physics.lastWaveHeight - 0.5;

    const rainAmt = underwater ? 0 : weatherState.rainIntensity;
    this.rainMat.opacity = rainAmt * 0.44;
    if (rainAmt > 0.02) {
      const arr = this.rainMesh.geometry.attributes.position.array;
      const wx = weatherState.windDir.x * weatherState.windSpeed * 0.25;
      const wz = weatherState.windDir.y * weatherState.windSpeed * 0.25;
      for (let i = 0; i < this.rainCount; i++) {
        this.rainOffsets[i * 3 + 1] -= dt * 78;
        this.rainOffsets[i * 3] += wx * dt;
        this.rainOffsets[i * 3 + 2] += wz * dt;
        if (this.rainOffsets[i * 3 + 1] < -20) {
          this.rainOffsets[i * 3 + 1] = 70;
          this.rainOffsets[i * 3] = (Math.random() - 0.5) * 160;
          this.rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 160;
        }
        const x = cameraPos.x + this.rainOffsets[i * 3];
        const y = cameraPos.y + this.rainOffsets[i * 3 + 1];
        const z = cameraPos.z + this.rainOffsets[i * 3 + 2];
        arr[i * 6] = x;
        arr[i * 6 + 1] = y;
        arr[i * 6 + 2] = z;
        arr[i * 6 + 3] = x - wx * 0.09;
        arr[i * 6 + 4] = y + 4.2;
        arr[i * 6 + 5] = z - wz * 0.09;
      }
      this.rainMesh.geometry.attributes.position.needsUpdate = true;
    }

    if (this.boltLife > 0) {
      this.boltLife -= dt;
      this.boltMat.opacity = Math.max(0, this.boltLife / 0.28);
    }

    const arrP = this.sprayMesh.geometry.attributes.position.array;
    for (let i = 0; i < this.sprayCount; i++) {
      if (this.sprayLife[i] > 0) {
        this.sprayLife[i] -= dt;
        this.sprayVel[i * 3 + 1] -= (underwater ? -3.0 : 28.0) * dt;
        arrP[i * 3] += this.sprayVel[i * 3] * dt;
        arrP[i * 3 + 1] += this.sprayVel[i * 3 + 1] * dt;
        arrP[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
        if (this.sprayLife[i] <= 0) {
          arrP[i * 3 + 1] = -9999;
        }
      }
    }
    this.sprayMesh.geometry.attributes.position.needsUpdate = true;
    this.sprayMat.color.set(underwater || weatherState.biolumeIntensity > 0.55 ? '#9bf9f2' : '#eef8fb');

    if (physics.cavitationLevel > 0.15) {
      this.spawnBubbleStream(physics.position, physics.velocity, 8);
    } else if (physics.state === 'SURFACE_SKIM' && physics.speed > 12 && Math.random() < 0.5) {
      this.spawnSprayBurst(physics.position, 2, 7, 5 + physics.speed * 0.12);
    }

    this.snowMat.opacity = underwater ? 0.55 : 0.0;
    this.shaftGroup.visible = underwater;
    if (underwater) {
      this.snowMesh.position.set(cameraPos.x, 0, cameraPos.z);
      this.shaftGroup.position.set(cameraPos.x, 0, cameraPos.z);
      this.shaftGroup.rotation.y = Math.sin(time * 0.08) * 0.1;
    }

    // Subtle soft wingtip mist ribbons
    const showRibbon = physics.state === 'SKY_SOAR' || physics.state === 'BREACH_LAUNCH' || physics.cavitationLevel > 0.35;
    const targetOp = showRibbon ? Math.min(0.32, 0.14 + physics.speed * 0.004) : 0.0;
    this.leftRibbon.mat.opacity += (targetOp - this.leftRibbon.mat.opacity) * Math.min(1, dt * 4);
    this.rightRibbon.mat.opacity = this.leftRibbon.mat.opacity;

    if (!this.ribbonInit) {
      for (let i = 0; i < this.ribbonLen; i++) {
        this.leftRibbon.pts[i].copy(leftTip);
        this.rightRibbon.pts[i].copy(rightTip);
      }
      this.ribbonInit = true;
    }
    for (const [rib, tip] of [
      [this.leftRibbon, leftTip],
      [this.rightRibbon, rightTip],
    ]) {
      for (let i = this.ribbonLen - 1; i > 0; i--) {
        rib.pts[i].copy(rib.pts[i - 1]);
      }
      rib.pts[0].copy(tip);
      for (let i = 0; i < this.ribbonLen; i++) {
        rib.arr[i * 3] = rib.pts[i].x;
        rib.arr[i * 3 + 1] = rib.pts[i].y;
        rib.arr[i * 3 + 2] = rib.pts[i].z;
      }
      rib.geo.attributes.position.needsUpdate = true;
    }

    if (this.sonarActive) {
      this.sonarRadius += dt * 320;
      const t = this.sonarRadius / this.sonarMaxRadius;
      this.sonarMesh.scale.setScalar(this.sonarRadius);
      this.sonarMat.opacity = Math.max(0, (1.0 - t) * 0.65);
      if (t >= 1.0) {
        this.sonarActive = false;
        this.sonarMesh.visible = false;
      }
    }
  }

  getSonarUniforms() {
    return {
      origin: this.sonarOrigin,
      radius: this.sonarRadius,
      alpha: this.sonarActive ? Math.max(0, 1 - this.sonarRadius / this.sonarMaxRadius) : 0,
    };
  }

  shiftOrigin(dx, dz) {
    const arrP = this.sprayMesh.geometry.attributes.position.array;
    for (let i = 0; i < this.sprayCount; i++) {
      if (this.sprayLife[i] > 0) {
        arrP[i * 3] -= dx;
        arrP[i * 3 + 2] -= dz;
      }
    }
    this.sprayMesh.geometry.attributes.position.needsUpdate = true;

    for (const rib of [this.leftRibbon, this.rightRibbon]) {
      for (let i = 0; i < this.ribbonLen; i++) {
        rib.pts[i].x -= dx;
        rib.pts[i].z -= dz;
      }
    }

    this.sonarOrigin.x -= dx;
    this.sonarOrigin.z -= dz;
    this.sonarMesh.position.x -= dx;
    this.sonarMesh.position.z -= dz;
  }
}
