import * as THREE from 'three';

const SECTOR_SIZE = 640;

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashSector(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) ^ 0x5bd1e995;
  h = (h ^ (h >> 13)) * 1274126177;
  return Math.abs(h ^ (h >> 16)) + 1;
}

export const RESOURCE_META = {
  lumenPearls: { id: 'lumenPearls', name: 'Lumen Pearls', color: '#69f6e8', short: 'Pearls', desc: 'Radiant reef pearls for bond & glow' },
  abyssalKelp: { id: 'abyssalKelp', name: 'Abyssal Kelp', color: '#53d18d', short: 'Kelp', desc: 'Nutrient fronds from deep trenches' },
  stormAmber: { id: 'stormAmber', name: 'Storm Amber', color: '#f5b65b', short: 'Amber', desc: 'Charged crystal for Maker Hooks' },
  skySalt: { id: 'skySalt', name: 'Sky-Salt', color: '#d8f1f8', short: 'Salt', desc: 'Pure crystal mist from sea arches' },
  coralNectar: { id: 'coralNectar', name: 'Coral Nectar', color: '#ef8e7d', short: 'Nectar', desc: 'Warm nectar for galley feasts' },
  aetherSpores: { id: 'aetherSpores', name: 'Aether Spores', color: '#a8f8d2', short: 'Spores', desc: 'Light-gold spores from floating isles' },
};

const RESOURCE_KEYS = Object.keys(RESOURCE_META);

/**
 * Generates sculpted organic rock geometry using multi-octave ridged noise
 * for sea stacks ('spire'), Pandora Hallelujah floating islands ('floatingIsle'),
 * and weathered titan rib-arches ('arch').
 */
function createSculptedRockGeo(radius, height, detail, seed, mode = 'spire') {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const nx = x / radius;
    const ny = y / radius;
    const nz = z / radius;

    const n1 = Math.sin(nx * 3.1 + seed) * Math.cos(nz * 2.8 - seed * 0.7) * Math.sin(ny * 2.4 + 1.1);
    const n2 = Math.sin(nx * 6.4 - nz * 5.2 + seed * 1.9) * Math.cos(ny * 5.8 + seed);
    const ridge = 1.0 - Math.abs(n1 * 0.68 + n2 * 0.32);

    if (mode === 'spire') {
      const t = (ny + 1) * 0.5; // 0 bottom .. 1 top
      const taper = 1.38 - Math.pow(t, 0.85) * 0.92;
      const shelf = 1.0 + Math.sin(t * 14.0 + seed) * 0.14;
      const disp = 0.78 + ridge * 0.36;
      x *= taper * shelf * disp;
      z *= taper * shelf * disp;
      y = (t - 0.32) * height + n2 * 1.6;
    } else if (mode === 'floatingIsle') {
      // Wide craggy flat-topped canopy island tapering jaggedly downward!
      const t = (ny + 1) * 0.5;
      if (ny > 0.25) {
        const crownFlat = 1.0 - (ny - 0.25) * 0.72;
        x *= (1.35 + ridge * 0.28);
        z *= (1.35 + ridge * 0.28);
        y = radius * 0.25 + (ny - 0.25) * radius * 0.26 * crownFlat + n2 * 1.5;
      } else {
        const coneT = Math.max(0.08, t * 1.32);
        const crag = 0.68 + ridge * 0.56;
        x *= coneT * 1.28 * crag;
        z *= coneT * 1.28 * crag;
        y = (ny - 0.25) * height * 0.88 - (1.0 - coneT) * 14.0 + n1 * 4.5;
      }
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSculptedArchGeo(radius, tube, seed) {
  const geo = new THREE.TorusGeometry(radius, tube, 14, 42, Math.PI);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = Math.sin(x * 0.11 + seed) * Math.cos(y * 0.13 - seed) * Math.sin(z * 0.22);
    const t = Math.max(0, y / radius);
    const swell = 1.0 + n * 0.28 + (1.0 - t) * 0.22;
    pos.setXYZ(i, x + n * 1.6, y + n * 1.4, z * swell);
  }
  geo.computeVertexNormals();
  return geo;
}

function createOrganicMantaGeo() {
  const segX = 14;
  const segZ = 6;
  const positions = [];
  const indices = [];
  for (let ix = 0; ix <= segX; ix++) {
    const s = (ix / segX) * 2 - 1;
    const absS = Math.abs(s);
    const x = s * 3.8;
    const sweep = Math.pow(absS, 1.3) * 1.9;
    const chord = (1.0 - absS * 0.72) * 2.2 + 0.35;
    for (let iz = 0; iz <= segZ; iz++) {
      const v = iz / segZ;
      const arch = Math.sin(absS * Math.PI) * 0.32 + Math.sin(v * Math.PI) * 0.18 * (1.0 - absS * 0.7);
      positions.push(x, arch, sweep + v * chord - 1.1);
    }
  }
  for (let ix = 0; ix < segX; ix++) {
    for (let iz = 0; iz < segZ; iz++) {
      const a = ix * (segZ + 1) + iz;
      const b = a + segZ + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const rockVert = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const rockFrag = /* glsl */ `
  precision highp float;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vLocalPos;
  uniform vec3 uBaseColor;
  uniform vec3 uMossColor;
  uniform vec3 uGlowColor;
  uniform float uMossBias;
  void main() {
    vec3 N = normalize(vNormal);
    vec3 L = normalize(vec3(0.35, 0.72, -0.52));
    // Stratified cliff striations
    float strata = 0.72 + 0.28 * sin(vLocalPos.y * 0.85 + sin(vLocalPos.x * 0.25) * 2.2);
    float upMask = smoothstep(0.32 - uMossBias, 0.74 - uMossBias * 0.5, N.y);
    vec3 col = mix(uBaseColor * strata, uMossColor, upMask);

    // Wet coastal sheen near ocean surface
    float wet = 1.0 - smoothstep(0.5, 9.0, vWorldPos.y);
    col *= mix(1.0, 0.58, wet);

    float ndl = max(dot(N, L), 0.0);
    float wrap = max((dot(N, L) + 0.55) / 1.55, 0.0);
    vec3 amb = mix(vec3(0.18, 0.34, 0.42), vec3(0.62, 0.84, 0.88), N.y * 0.5 + 0.5);
    col = col * (amb * 0.88 + vec3(1.0, 0.96, 0.88) * wrap * 1.05);

    // Subtle bioluminescent mineral fissures
    float fissure = smoothstep(0.92, 0.99, sin(vLocalPos.x * 0.45 + vLocalPos.y * 0.35) * cos(vLocalPos.z * 0.45));
    col += uGlowColor * fissure * (0.32 + wet * 0.42);

    // Wet highlight near sea spray line + soft distance aerial perspective
    vec3 V = normalize(cameraPosition - vWorldPos);
    float spec = pow(max(dot(N, normalize(V + L)), 0.0), 38.0) * wet * 0.42;
    float camDist = length(cameraPosition - vWorldPos);
    float mist = 1.0 - exp(-camDist * 0.0014);
    col += vec3(0.9, 0.98, 1.0) * spec + vec3(0.05, 0.1, 0.12) * ndl * 0.08;
    col = mix(col, vec3(0.46, 0.72, 0.76), clamp(mist, 0.0, 0.52));

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createRockMaterial(baseHex, mossHex, glowHex, mossBias = 0.0) {
  return new THREE.ShaderMaterial({
    vertexShader: rockVert,
    fragmentShader: rockFrag,
    uniforms: {
      uBaseColor: { value: new THREE.Color(baseHex) },
      uMossColor: { value: new THREE.Color(mossHex) },
      uGlowColor: { value: new THREE.Color(glowHex) },
      uMossBias: { value: mossBias },
    },
  });
}

function createWaterfallMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      void main() {
        float sideFade = smoothstep(0.0, 0.32, vUv.x) * smoothstep(1.0, 0.68, vUv.x);
        float vertFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
        float streak = 0.55 + 0.45 * sin(vUv.x * 28.0);
        gl_FragColor = vec4(0.76, 0.96, 0.98, sideFade * vertFade * streak * 0.34);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export class WorldStreamer {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'PelagiaWorldStreamer';
    this.scene.add(this.group);

    this.sectors = new Map();
    this.originSectorX = 0;
    this.originSectorZ = 0;

    this.sanctuaries = [];
    this.updrafts = [];
    this.windRings = [];
    this.resourceNodes = [];
    this.mantaFlocks = [];
    this.jellyfish = [];
    this.distantWhales = [];

    // Sculpted procedural rock & coastal moss materials
    this.rockMat = createRockMaterial('#526872', '#42826c', '#2ce8d8', 0.08);
    this.boneMat = createRockMaterial('#b8c4be', '#4f8876', '#52e8d4', -0.05);
    this.coralRockMat = createRockMaterial('#3d707a', '#489c8e', '#42f6e2', 0.16);
    this.stormRockMat = createRockMaterial('#414d57', '#4e636a', '#f5ae4a', -0.08);
    this.mossMat = createRockMaterial('#3d7360', '#5ba67f', '#8cf6cc', 0.25);
    this.waterfallMat = createWaterfallMaterial();

    this.amberMat = new THREE.MeshStandardMaterial({
      color: '#f5b858',
      emissive: '#e57e22',
      emissiveIntensity: 1.5,
      roughness: 0.25,
    });
    this.ringMat = new THREE.MeshBasicMaterial({
      color: '#6ff6e6',
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.updraftRibbonMat = new THREE.MeshBasicMaterial({
      color: '#9ef9f2',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.resMats = {};
    for (const key of RESOURCE_KEYS) {
      this.resMats[key] = new THREE.MeshStandardMaterial({
        color: RESOURCE_META[key].color,
        emissive: RESOURCE_META[key].color,
        emissiveIntensity: 1.45,
        roughness: 0.2,
      });
    }

    this.mantaGeo = createOrganicMantaGeo();

    // Companion manta pod following our leviathan (grows with Bond level!)
    this.companionGroup = new THREE.Group();
    this.companions = [];
    const mantaMat = new THREE.MeshStandardMaterial({
      color: '#34899c',
      emissive: '#2cf2e2',
      emissiveIntensity: 0.48,
      roughness: 0.34,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(this.mantaGeo, mantaMat);
      m.visible = false;
      this.companionGroup.add(m);
      this.companions.push({ mesh: m, angle: (i / 6) * Math.PI * 2, radius: 28 + i * 5, yOff: 4 + (i % 3) * 4 });
    }
    this.scene.add(this.companionGroup);

    this._buildWelcomeLandmarks();
  }

  _buildWelcomeLandmarks() {
    const heroGroup = new THREE.Group();
    heroGroup.position.set(0, 0, -210);
    this._spawnTitanArch(heroGroup, 0, 0, 0.15, 92, 1.3);
    this.group.add(heroGroup);

    const s1 = this._createSanctuary(160, -320, 'coral', 'Azure Reef Sanctuary', 'welcome_reef');
    this.group.add(s1.group);
    this.sanctuaries.push(s1);

    const s2 = this._createFloatingIsle(-180, 118, -420, 'Aether Canopy Isle', 'welcome_sky');
    this.group.add(s2.group);
    this.sanctuaries.push(s2);

    this._spawnWindRing(this.group, 0, 52, -320, 0);
    this._spawnUpdraft(this.group, -155, -360, 180);

    for (let i = 0; i < 5; i++) {
      this._spawnResourceNode(this.group, Math.sin(i * 0.9) * 26, 2.5, -75 - i * 38, i % 2 === 0 ? 'lumenPearls' : 'skySalt', 'welcome');
    }
    for (let i = 0; i < 4; i++) {
      this._spawnResourceNode(this.group, -18 + i * 12, -16 - (i % 2) * 8, -140 - i * 32, 'abyssalKelp', 'welcome_deep');
    }

    this._spawnDistantWhale(420, 18, -560);
  }

  _spawnTitanArch(parent, x, z, rotY, radius = 85, seed = 1) {
    const arch = new THREE.Mesh(createSculptedArchGeo(radius, 5.6, seed), this.boneMat);
    arch.position.set(x, -8, z);
    arch.rotation.y = rotY;
    parent.add(arch);

    const rib = new THREE.Mesh(createSculptedArchGeo(radius * 0.72, 3.8, seed + 2.4), this.rockMat);
    rib.position.set(x + 22, -10, z + 30);
    rib.rotation.y = rotY + 0.25;
    parent.add(rib);

    for (let i = -2; i <= 2; i++) {
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.6, 0), this.amberMat);
      const a = Math.PI * 0.5 + i * 0.26;
      crystal.position.set(x + Math.cos(a) * (radius - 7), Math.sin(a) * (radius - 7) - 8, z);
      parent.add(crystal);
    }
  }

  _createSanctuary(wx, wz, kind, label, key) {
    const g = new THREE.Group();
    g.position.set(wx, 0, wz);

    // Sculpted eroded basalt / coral sea-stacks (no flat prisms!)
    const spireCount = kind === 'storm' ? 4 : 3;
    const mat = kind === 'storm' ? this.stormRockMat : this.coralRockMat;
    for (let i = 0; i < spireCount; i++) {
      const ang = (i / spireCount) * Math.PI * 2 + 0.4;
      const dist = 32 + (i % 2) * 18;
      const h = 68 + (i % 3) * 28;
      const spire = new THREE.Mesh(createSculptedRockGeo(12 + (i % 2) * 3.5, h + 38, 2, wx * 0.05 + i * 3.1, 'spire'), mat);
      spire.position.set(Math.cos(ang) * dist, -12, Math.sin(ang) * dist);
      spire.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.14;
      g.add(spire);

      const cap = new THREE.Mesh(
        new THREE.OctahedronGeometry(2.6, 0),
        kind === 'storm' ? this.amberMat : this.resMats.lumenPearls
      );
      cap.position.set(Math.cos(ang) * dist, h * 0.62 - 6, Math.sin(ang) * dist);
      g.add(cap);
    }

    // Soft sanctuary water ring
    const buoyRing = new THREE.Mesh(new THREE.TorusGeometry(62, 0.28, 6, 48), this.ringMat);
    buoyRing.rotation.x = Math.PI / 2;
    buoyRing.position.y = 1.6;
    g.add(buoyRing);

    const reefArch = new THREE.Mesh(createSculptedArchGeo(26, 3.8, wz * 0.04), this.coralRockMat);
    reefArch.position.set(0, -42, 0);
    g.add(reefArch);

    for (let j = 0; j < 4; j++) {
      const bell = new THREE.Mesh(
        new THREE.SphereGeometry(2.1, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65),
        this.resMats.lumenPearls
      );
      const ja = (j / 4) * Math.PI * 2;
      bell.position.set(Math.cos(ja) * 24, -18 - j * 5, Math.sin(ja) * 24);
      g.add(bell);
      this.jellyfish.push({ mesh: bell, baseY: bell.position.y, phase: j * 1.6 });
    }

    for (let m = 0; m < 4; m++) {
      const manta = new THREE.Mesh(this.mantaGeo, this.coralRockMat);
      manta.position.set(0, 42 + m * 6, 0);
      g.add(manta);
      this.mantaFlocks.push({
        mesh: manta,
        angle: (m / 4) * Math.PI * 2,
        radius: 46 + (m % 2) * 14,
        height: 44 + m * 6,
      });
    }

    const pool = kind === 'storm'
      ? ['stormAmber', 'skySalt', 'lumenPearls', 'stormAmber', 'abyssalKelp', 'coralNectar']
      : ['lumenPearls', 'coralNectar', 'abyssalKelp', 'skySalt', 'lumenPearls', 'coralNectar'];
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const dist = 28 + (i % 2) * 18;
      const ny = i % 3 === 2 ? -18 - i * 2 : 3.2;
      this._spawnResourceNode(g, Math.cos(ang) * dist, ny, Math.sin(ang) * dist, pool[i], key);
    }

    return { group: g, kind, label, radius: 98, isSky: false, worldPos: new THREE.Vector3(wx, 0, wz), sectorKey: key };
  }

  _createFloatingIsle(wx, wy, wz, label, key) {
    const g = new THREE.Group();
    g.position.set(wx, wy, wz);

    // Sculpted Pandora Hallelujah floating rock with craggy underside!
    const rock = new THREE.Mesh(createSculptedRockGeo(36, 78, 2, wx * 0.03 + wz * 0.02, 'floatingIsle'), this.mossMat);
    rock.position.y = -4;
    g.add(rock);

    // Hanging root / vine tendrils beneath floating island
    for (let v = 0; v < 5; v++) {
      const va = (v / 5) * Math.PI * 2;
      const vineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(va) * 18, -14, Math.sin(va) * 18),
        new THREE.Vector3(Math.cos(va) * 14, -44, Math.sin(va) * 14),
        new THREE.Vector3(Math.cos(va) * 11, -76, Math.sin(va) * 11),
      ]);
      const vine = new THREE.Mesh(new THREE.TubeGeometry(vineCurve, 10, 0.55, 5, false), this.rockMat);
      g.add(vine);
    }

    // Softly fading misty waterfall ribbon
    const fallGeo = new THREE.PlaneGeometry(11, wy + 12);
    const fall = new THREE.Mesh(fallGeo, this.waterfallMat);
    fall.position.set(22, -wy * 0.5, 18);
    g.add(fall);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const sp = new THREE.Mesh(new THREE.OctahedronGeometry(3.0, 0), this.resMats.aetherSpores);
      sp.position.set(Math.cos(a) * 18, 22, Math.sin(a) * 18);
      g.add(sp);
    }

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      this._spawnResourceNode(g, Math.cos(a) * 46, 16, Math.sin(a) * 46, i % 2 === 0 ? 'aetherSpores' : 'skySalt', key);
    }

    this._spawnUpdraft(this.group, wx + 25, wz + 55, wy + 60);

    return { group: g, kind: 'sky', label, radius: 112, isSky: true, worldPos: new THREE.Vector3(wx, wy, wz), sectorKey: key };
  }

  _spawnUpdraft(parent, x, z, height = 175) {
    // 3 intertwined translucent spiraling wind-ribbon helices (no clunky solid cylinder!)
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    for (let k = 0; k < 3; k++) {
      const pts = [];
      const phase = (k / 3) * Math.PI * 2;
      for (let i = 0; i <= 18; i++) {
        const t = i / 18;
        const r = 16 + Math.sin(t * Math.PI) * 8;
        const a = phase + t * Math.PI * 4.2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, t * height, Math.sin(a) * r));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const ribbon = new THREE.Mesh(new THREE.TubeGeometry(curve, 36, 0.72, 5, false), this.updraftRibbonMat);
      g.add(ribbon);
    }
    parent.add(g);
    this.updrafts.push({ mesh: g, radius: 34, height });
  }

  _spawnWindRing(parent, x, y, z, rotY) {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(18, 0.75, 8, 36), this.ringMat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    parent.add(mesh);
    this.windRings.push({ mesh, radius: 22, cooldown: 0 });
  }

  _spawnResourceNode(parent, x, y, z, type, sectorKey) {
    const geo = type === 'abyssalKelp'
      ? new THREE.ConeGeometry(1.4, 3.8, 6)
      : type === 'stormAmber'
      ? new THREE.OctahedronGeometry(1.9, 0)
      : new THREE.SphereGeometry(1.45, 12, 10);
    const mesh = new THREE.Mesh(geo, this.resMats[type]);
    mesh.position.set(x, y, z);

    const halo = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.12, 6, 18), this.ringMat);
    halo.rotation.x = Math.PI / 2;
    mesh.add(halo);

    parent.add(mesh);
    this.resourceNodes.push({
      mesh,
      type,
      collected: false,
      sectorKey,
      phase: Math.random() * Math.PI * 2,
      baseY: y,
    });
  }

  _spawnDistantWhale(x, y, z) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#143140', roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(14, 14, 10), mat);
    body.scale.set(0.9, 0.55, 3.2);
    g.add(body);
    const tail = new THREE.Mesh(this.mantaGeo, mat);
    tail.scale.set(3.2, 2.2, 3.0);
    tail.position.set(0, 0, 42);
    g.add(tail);
    g.position.set(x, y, z);
    this.group.add(g);
    this.distantWhales.push({ mesh: g, angle: Math.random() * Math.PI * 2, radius: 520, baseY: y });
  }

  _generateSector(ix, iz) {
    const key = `${ix},${iz}`;
    if (this.sectors.has(key)) return;
    if (ix === 0 && iz === 0) {
      this.sectors.set(key, { group: new THREE.Group(), empty: true });
      return;
    }

    const rng = seededRand(hashSector(ix, iz));
    const g = new THREE.Group();
    const localCenterX = (ix - this.originSectorX) * SECTOR_SIZE;
    const localCenterZ = (iz - this.originSectorZ) * SECTOR_SIZE;
    g.position.set(localCenterX, 0, localCenterZ);

    const roll = rng();
    if (roll < 0.36) {
      const s = this._createSanctuary(
        (rng() - 0.5) * 260,
        (rng() - 0.5) * 260,
        rng() < 0.5 ? 'coral' : 'storm',
        rng() < 0.5 ? 'Biolume Kelp Sanctuary' : 'Storm-Crystal Atoll',
        key
      );
      g.add(s.group);
      this.sanctuaries.push(s);
    } else if (roll < 0.62) {
      const s = this._createFloatingIsle(
        (rng() - 0.5) * 240,
        112 + rng() * 56,
        (rng() - 0.5) * 240,
        'Aether Sky-Isle',
        key
      );
      g.add(s.group);
      this.sanctuaries.push(s);
    } else {
      this._spawnTitanArch(g, (rng() - 0.5) * 200, (rng() - 0.5) * 200, rng() * Math.PI, 72 + rng() * 44, rng() * 10);
      this._spawnUpdraft(g, (rng() - 0.5) * 280, (rng() - 0.5) * 280, 190);
      this._spawnWindRing(g, (rng() - 0.5) * 180, 48 + rng() * 55, (rng() - 0.5) * 180, rng() * Math.PI);
    }

    const count = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i++) {
      const type = RESOURCE_KEYS[Math.floor(rng() * RESOURCE_KEYS.length)];
      const ny = type === 'abyssalKelp' ? -12 - rng() * 32 : type === 'aetherSpores' ? 58 + rng() * 75 : 3.2;
      this._spawnResourceNode(g, (rng() - 0.5) * 480, ny, (rng() - 0.5) * 480, type, key);
    }

    this.group.add(g);
    this.sectors.set(key, { group: g, ix, iz });
  }

  _disposeSector(key) {
    const entry = this.sectors.get(key);
    if (!entry) return;
    this.group.remove(entry.group);
    this.sectors.delete(key);
    this.sanctuaries = this.sanctuaries.filter((s) => s.sectorKey !== key);
    this.resourceNodes = this.resourceNodes.filter((n) => n.sectorKey !== key);
  }

  update(dt, time, playerPos, bondLevel = 1) {
    const curIx = this.originSectorX + Math.round(playerPos.x / SECTOR_SIZE);
    const curIz = this.originSectorZ + Math.round(playerPos.z / SECTOR_SIZE);

    const needed = new Set();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const ix = curIx + dx;
        const iz = curIz + dz;
        const key = `${ix},${iz}`;
        needed.add(key);
        if (!this.sectors.has(key)) {
          this._generateSector(ix, iz);
        }
      }
    }

    for (const key of Array.from(this.sectors.keys())) {
      if (!needed.has(key)) this._disposeSector(key);
    }

    for (const u of this.updrafts) {
      u.mesh.rotation.y += dt * 0.55;
    }

    for (const m of this.mantaFlocks) {
      m.angle += dt * 0.42;
      m.mesh.position.set(
        Math.cos(m.angle) * m.radius,
        m.height + Math.sin(time * 1.4 + m.angle) * 3.5,
        Math.sin(m.angle) * m.radius
      );
      m.mesh.rotation.y = -m.angle;
    }

    for (const j of this.jellyfish) {
      j.mesh.position.y = j.baseY + Math.sin(time * 0.9 + j.phase) * 3.2;
      const pulse = 1.0 + Math.sin(time * 2.1 + j.phase) * 0.14;
      j.mesh.scale.set(pulse, 1 / pulse, pulse);
    }

    for (const w of this.distantWhales) {
      w.angle += dt * 0.03;
      w.mesh.position.y = w.baseY + Math.sin(time * 0.35 + w.angle) * 6.5;
    }

    for (const n of this.resourceNodes) {
      if (n.collected) continue;
      n.mesh.rotation.y += dt * 1.1;
      n.mesh.position.y = n.baseY + Math.sin(time * 2.0 + n.phase) * 0.85;
    }

    for (const r of this.windRings) {
      if (r.cooldown > 0) r.cooldown -= dt;
      r.mesh.rotation.z += dt * 0.45;
    }

    const visibleCompanions = Math.min(this.companions.length, Math.max(1, Math.floor(bondLevel * 0.75)));
    this.companionGroup.position.copy(playerPos);
    for (let i = 0; i < this.companions.length; i++) {
      const c = this.companions[i];
      c.mesh.visible = i < visibleCompanions;
      if (c.mesh.visible) {
        c.angle += dt * 0.65;
        c.mesh.position.set(
          Math.cos(c.angle) * c.radius,
          c.yOff + Math.sin(time * 2.2 + i) * 2.4,
          Math.sin(c.angle) * c.radius
        );
        c.mesh.rotation.y = -c.angle;
      }
    }
  }

  checkWorldInteractions(physics, tmpVec) {
    for (const u of this.updrafts) {
      u.mesh.getWorldPosition(tmpVec);
      const hd = Math.hypot(physics.position.x - tmpVec.x, physics.position.z - tmpVec.z);
      if (hd < u.radius && physics.position.y > -2 && physics.position.y < u.height) {
        physics.applyUpdraft(1.2);
      }
    }

    for (const r of this.windRings) {
      if (r.cooldown > 0) continue;
      r.mesh.getWorldPosition(tmpVec);
      if (physics.position.distanceTo(tmpVec) < r.radius) {
        r.cooldown = 6.0;
        physics.boostSpeed(22, 32);
        return 'windring';
      }
    }
    return null;
  }

  findNearestSanctuary(playerPos, tmpVec) {
    let best = null;
    let bestDist = Infinity;
    for (const s of this.sanctuaries) {
      s.group.getWorldPosition(tmpVec);
      const d = Math.hypot(playerPos.x - tmpVec.x, playerPos.z - tmpVec.z);
      if (d < bestDist) {
        bestDist = d;
        best = { sanctuary: s, dist: d, x: tmpVec.x, y: tmpVec.y, z: tmpVec.z };
      }
    }
    return best;
  }

  harvestNodesInRange(playerPos, range, preferredSide, yaw, tmpVec) {
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const harvested = [];

    for (const n of this.resourceNodes) {
      if (n.collected || !n.mesh.parent) continue;
      n.mesh.getWorldPosition(tmpVec);
      const dx = tmpVec.x - playerPos.x;
      const dy = tmpVec.y - playerPos.y;
      const dz = tmpVec.z - playerPos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= range) {
        const sideDot = dx * rightX + dz * rightZ;
        if (preferredSide === 'left' && sideDot > 8) continue;
        if (preferredSide === 'right' && sideDot < -8) continue;
        n.collected = true;
        n.mesh.visible = false;
        harvested.push({ type: n.type, pos: tmpVec.clone(), side: sideDot >= 0 ? 'right' : 'left' });
        if (preferredSide !== 'all') break;
      }
    }
    return harvested;
  }

  countNearbyNodes(playerPos, range, tmpVec) {
    let count = 0;
    for (const n of this.resourceNodes) {
      if (n.collected || !n.mesh.parent) continue;
      n.mesh.getWorldPosition(tmpVec);
      if (playerPos.distanceTo(tmpVec) <= range) count++;
    }
    return count;
  }

  shiftOrigin(dx, dz) {
    const sectorShiftX = Math.round(dx / SECTOR_SIZE);
    const sectorShiftZ = Math.round(dz / SECTOR_SIZE);
    this.originSectorX += sectorShiftX;
    this.originSectorZ += sectorShiftZ;
    for (const child of this.group.children) {
      child.position.x -= dx;
      child.position.z -= dz;
    }
  }
}
