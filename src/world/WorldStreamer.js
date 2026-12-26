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
  apexScales: { id: 'apexScales', name: 'Apex Scales', color: '#ff6e59', short: 'Scales', desc: 'Armored plates shattered off rival leviathans' },
  astralShards: { id: 'astralShards', name: 'Astral Shards', color: '#f0c869', short: 'Astral', desc: 'Runic crystal shards from ancient sunken waygates' },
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

/**
 * Shared seamless world-space height function for the undulating abyssal seafloor
 * (-58m .. -68m) so adjacent streamed sectors stitch continuously.
 */
function sampleAbyssHeight(wx, wz) {
  const n1 = Math.sin(wx * 0.0095) * Math.cos(wz * 0.0085);
  const n2 = Math.sin(wx * 0.022 + wz * 0.017) * 0.45;
  const n3 = Math.cos(wx * 0.041 - wz * 0.036) * 0.22;
  const ridge = Math.abs(n1 * 0.65 + n2 * 0.35);
  // Subtle hero canyon corridor straight ahead along x=0, z=-140..-420
  const canyonX = Math.exp(-Math.pow(wx / 72, 2));
  const canyonZ = Math.max(0, Math.min(1, (-wz - 110) / 140)) * Math.max(0, Math.min(1, (480 + wz) / 140));
  const trenchDip = canyonX * canyonZ * 4.2;
  const h = -63.0 + (ridge - 0.35) * 8.2 + n3 * 3.0 - trenchDip;
  return Math.max(-68.0, Math.min(-58.0, h));
}

function createAbyssalSeafloorGeo(size, segs, worldOriginX, worldOriginZ) {
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const lz = pos.getZ(i);
    pos.setY(i, sampleAbyssHeight(worldOriginX + lx, worldOriginZ + lz));
  }
  geo.computeVertexNormals();
  return geo;
}

function mergeSimpleGeos(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      positions[(vOff + i) * 3] = p.getX(i);
      positions[(vOff + i) * 3 + 1] = p.getY(i);
      positions[(vOff + i) * 3 + 2] = p.getZ(i);
      if (n) {
        normals[(vOff + i) * 3] = n.getX(i);
        normals[(vOff + i) * 3 + 1] = n.getY(i);
        normals[(vOff + i) * 3 + 2] = n.getZ(i);
      } else {
        normals[(vOff + i) * 3 + 1] = 1;
      }
      if (u) {
        uvs[(vOff + i) * 2] = u.getX(i);
        uvs[(vOff + i) * 2 + 1] = u.getY(i);
      }
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) indices[iOff + i] = g.index.getX(i) + vOff;
      iOff += g.index.count;
    } else {
      for (let i = 0; i < p.count; i++) indices[iOff + i] = vOff + i;
      iOff += p.count;
    }
    vOff += p.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

/**
 * Generates a paired swaying Ghost-Kelp stalk (height ~35m) with curved ribbon
 * fronds and a matching lantern-pod geometry sharing the EXACT local coords so
 * both InstancedMeshes stay locked under vertex-shader current sway!
 */
function createGhostKelpGeos() {
  const height = 35.0;
  const pts = [];
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    pts.push(new THREE.Vector3(Math.sin(t * 3.1) * 1.6, t * height, Math.cos(t * 2.4) * 1.1));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const stalkParts = [];
  const mainStem = new THREE.TubeGeometry(curve, 14, 0.36, 5, false);
  // Taper stem gently from thick root to sleek swaying tip
  const sp = mainStem.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const y = sp.getY(i);
    const t = Math.max(0, Math.min(1, y / height));
    const c = curve.getPointAt(t);
    const scale = 1.35 - t * 0.85;
    sp.setXYZ(i, c.x + (sp.getX(i) - c.x) * scale, y, c.z + (sp.getZ(i) - c.z) * scale);
  }
  mainStem.computeVertexNormals();
  stalkParts.push(mainStem);

  const podParts = [];
  const frondTs = [0.22, 0.38, 0.54, 0.69, 0.84, 0.96];
  for (let k = 0; k < frondTs.length; k++) {
    const t = frondTs[k];
    const p = curve.getPointAt(t);
    const ang = k * 2.25;
    // Translucent swaying side frond blade
    if (k < 5) {
      const frond = new THREE.ConeGeometry(1.15 - t * 0.35, 5.2, 4);
      frond.scale(0.32, 1.0, 1.0);
      frond.rotateZ(Math.PI * 0.36);
      frond.rotateY(ang);
      frond.translate(p.x + Math.cos(ang) * 1.25, p.y + 0.6, p.z + Math.sin(ang) * 1.25);
      stalkParts.push(frond);
    }
    // Glowing amber-cyan lantern pod nestled at frond axil
    const pod = new THREE.OctahedronGeometry(0.68 + (k === 5 ? 0.35 : 0), 0);
    pod.scale(0.95, 1.28, 0.95);
    pod.translate(
      p.x + Math.cos(ang + 0.4) * 0.85,
      p.y + (k === 5 ? 0.6 : -0.15),
      p.z + Math.sin(ang + 0.4) * 0.85
    );
    podParts.push(pod);
  }

  return {
    stalkGeo: mergeSimpleGeos(stalkParts),
    podGeo: mergeSimpleGeos(podParts),
  };
}

/**
 * Generates sculpted colossal glowing Mushroom-Coral Tree stem and wide saucer cap.
 */
function createMushroomCoralGeos() {
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.9, 6.0, -0.4),
    new THREE.Vector3(-0.6, 13.5, 0.7),
    new THREE.Vector3(0, 20.5, 0),
  ]);
  const stemGeo = new THREE.TubeGeometry(stemCurve, 12, 1.45, 7, false);
  const stPos = stemGeo.attributes.position;
  for (let i = 0; i < stPos.count; i++) {
    const y = Math.max(0, stPos.getY(i));
    const t = Math.min(1, y / 20.5);
    const c = stemCurve.getPointAt(t);
    const flare = 1.65 - Math.sin(t * Math.PI * 0.75) * 0.82 + Math.pow(t, 3.0) * 0.85;
    stPos.setXYZ(i, c.x + (stPos.getX(i) - c.x) * flare, y, c.z + (stPos.getZ(i) - c.z) * flare);
  }
  stemGeo.computeVertexNormals();

  // Wide organic saucer dome with fluted turquoise/coral-gold gill underside
  const capGeo = new THREE.SphereGeometry(10.5, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.68);
  const cp = capGeo.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    let x = cp.getX(i);
    let y = cp.getY(i);
    let z = cp.getZ(i);
    const ang = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    const scallop = 1.0 + Math.sin(ang * 7.0) * 0.08 + Math.cos(ang * 3.0) * 0.05;
    x *= scallop;
    z *= scallop;
    // Flatten into dramatic saucer shelf with slightly cupped rim
    const rimLift = Math.pow(Math.min(1, r / 10.5), 2.4) * 1.1;
    y = y * 0.30 + rimLift;
    cp.setXYZ(i, x, y, z);
  }
  capGeo.translate(0, 19.6, 0);
  capGeo.computeVertexNormals();
  return { stemGeo, capGeo };
}

function createVentChimneyGeo(seed = 1) {
  const geo = new THREE.CylinderGeometry(1.75, 5.4, 14.0, 9, 6, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = Math.sin(x * 0.8 + seed) * Math.cos(z * 0.9 - seed) * Math.sin(y * 0.55 + seed * 1.3);
    const t = (y + 7.0) / 14.0;
    const ridge = 1.0 + n * 0.28 + Math.sin(t * 14.0 + seed) * 0.08;
    // Indent chimney mouth slightly downward
    if (y > 6.5 && Math.hypot(x, z) < 1.2) y -= 1.8;
    pos.setXYZ(i, x * ridge, y + 5.0, z * ridge);
  }
  geo.computeVertexNormals();
  return geo;
}

function createWaygateOuterRingGeo(radius = 26, tube = 2.65, seed = 2.1) {
  const geo = new THREE.TorusGeometry(radius, tube, 10, 48);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ang = Math.atan2(y, x);
    const chisel = 0.9 + 0.14 * Math.sin(ang * 16.0 + seed) + 0.08 * Math.cos(z * 1.3 - seed);
    pos.setXYZ(i, x * (0.98 + 0.03 * Math.cos(ang * 8.0)), y * (0.98 + 0.03 * Math.cos(ang * 8.0)), z * chisel * 1.15);
  }
  geo.computeVertexNormals();
  return geo;
}

function createAbyssalFloorMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      uniform float uTime;
      void main() {
        vec3 N = normalize(vNormal);
        vec3 p = vWorldPos;
        float mound = smoothstep(-64.5, -59.0, p.y);
        float veins = smoothstep(0.84, 0.98, sin(p.x * 0.11 + sin(p.z * 0.07) * 2.2) * cos(p.z * 0.12 - p.x * 0.04));
        float caust = pow(max(sin(p.x * 0.18 + uTime * 0.7) * cos(p.z * 0.17 - uTime * 0.55), 0.0001), 3.0);

        vec3 basalt = vec3(0.035, 0.085, 0.13);
        vec3 reefCol = vec3(0.06, 0.24, 0.26);
        vec3 col = mix(basalt, reefCol, mound * 0.85);
        col *= (0.72 + 0.42 * max(N.y, 0.0));
        col += vec3(0.14, 0.86, 0.76) * veins * (0.28 + mound * 0.45);
        col += vec3(0.16, 0.72, 0.78) * caust * 0.22;

        float dist = length(cameraPosition - p);
        float fog = clamp(max(1.0 - exp(-dist * 0.0052), smoothstep(420.0, 760.0, dist)), 0.0, 1.0);
        col = mix(col, vec3(0.0015, 0.018, 0.036), fog);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    uniforms: {
      uTime: { value: 0 },
    },
  });
}

function createGhostKelpMaterial(isPod = false) {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying float vH;
      varying float vSeed;
      varying vec3 vWorldPos;
      uniform float uTime;
      void main() {
        vec4 basePos = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          vec4 worldOrigin = modelMatrix * instanceMatrix * basePos;
          float phase = worldOrigin.x * 0.07 + worldOrigin.z * 0.09;
        #else
          vec4 worldOrigin = modelMatrix * basePos;
          float phase = worldOrigin.x * 0.07 + worldOrigin.z * 0.09;
        #endif
        float h = clamp(position.y / 35.0, 0.0, 1.0);
        vec3 p = position;
        float sway = h * h;
        p.x += sin(uTime * 0.95 + phase + h * 3.1) * 2.4 * sway;
        p.z += cos(uTime * 0.78 + phase * 1.3 + h * 2.5) * 1.8 * sway;

        vec4 localP = vec4(p, 1.0);
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * localP;
          vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        #else
          vec4 wp = modelMatrix * localP;
          vNormal = normalize(mat3(modelMatrix) * normal);
        #endif
        vH = h;
        vSeed = fract(sin(phase * 12.9898) * 43758.5453);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: isPod
      ? /* glsl */ `
        precision highp float;
        varying float vH;
        varying float vSeed;
        varying vec3 vWorldPos;
        uniform float uTime;
        void main() {
          float pulse = 0.78 + 0.22 * sin(uTime * 2.3 + vSeed * 6.28 + vH * 5.0);
          vec3 col = mix(vec3(0.22, 0.95, 0.86), vec3(1.0, 0.76, 0.30), smoothstep(0.25, 0.88, vSeed + vH * 0.2));
          float dist = length(cameraPosition - vWorldPos);
          float fog = clamp(1.0 - exp(-dist * 0.0042), 0.0, 0.88);
          col = mix(col * (1.35 * pulse), vec3(0.0015, 0.018, 0.036), fog * 0.85);
          gl_FragColor = vec4(col, 1.0);
        }
      `
      : /* glsl */ `
        precision highp float;
        varying vec3 vNormal;
        varying float vH;
        varying vec3 vWorldPos;
        uniform float uTime;
        void main() {
          vec3 N = normalize(vNormal);
          if (!gl_FrontFacing) N = -N;
          vec3 V = normalize(cameraPosition - vWorldPos);
          float rim = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.1);
          vec3 base = mix(vec3(0.025, 0.16, 0.18), vec3(0.10, 0.56, 0.50), vH);
          vec3 col = base * (0.65 + 0.35 * N.y) + vec3(0.22, 0.88, 0.78) * rim * (0.55 + vH * 0.65);
          float dist = length(cameraPosition - vWorldPos);
          float fog = clamp(1.0 - exp(-dist * 0.0048), 0.0, 0.96);
          col = mix(col, vec3(0.0015, 0.018, 0.036), fog);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    uniforms: {
      uTime: { value: 0 },
    },
    side: THREE.DoubleSide,
  });
}

function createMushroomCapMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 lp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * lp;
          vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        #else
          vec4 wp = modelMatrix * lp;
          vNormal = normalize(mat3(modelMatrix) * normal);
        #endif
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      uniform float uTime;
      void main() {
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        float ang = atan(vLocalPos.z, vLocalPos.x);
        float r = clamp(length(vLocalPos.xz) / 10.5, 0.0, 1.0);
        float gill = 0.5 + 0.5 * sin(ang * 26.0);
        float pulse = 0.84 + 0.16 * sin(uTime * 1.5 - r * 4.5);

        vec3 topCol = mix(vec3(0.04, 0.14, 0.22), vec3(0.11, 0.48, 0.46), r * r);
        vec3 rimGlow = mix(vec3(0.20, 0.88, 0.82), vec3(0.96, 0.58, 0.36), smoothstep(0.3, 0.95, r));
        vec3 underGlow = mix(vec3(0.18, 0.90, 0.78), vec3(1.0, 0.68, 0.36), 0.38 + 0.42 * gill) * (0.75 + 0.65 * r);

        float isUnder = 1.0 - smoothstep(-0.25, 0.28, N.y);
        vec3 col = mix(topCol + rimGlow * smoothstep(0.76, 1.0, r) * 0.72, underGlow * pulse * 1.12, isUnder);

        float dist = length(cameraPosition - vWorldPos);
        float fog = clamp(1.0 - exp(-dist * 0.0048), 0.0, 0.96);
        col = mix(col, vec3(0.0015, 0.018, 0.036), fog);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    uniforms: {
      uTime: { value: 0 },
    },
    side: THREE.DoubleSide,
  });
}

function createWaygatePortalMaterial() {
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
      uniform float uTime;
      void main() {
        vec2 c = vUv * 2.0 - 1.0;
        float r = length(c);
        float ang = atan(c.y, c.x);
        float swirl = 0.5 + 0.5 * sin(r * 18.0 - uTime * 3.2 + ang * 3.0);
        float rim = smoothstep(0.42, 0.98, r) * (1.0 - smoothstep(0.95, 1.02, r));
        float glyph = smoothstep(0.78, 0.96, sin(ang * 12.0 + uTime * 0.6) * cos(r * 22.0));
        vec3 col = mix(vec3(0.18, 0.88, 0.94), vec3(0.98, 0.80, 0.38), swirl * 0.65 + glyph * 0.35);
        float alpha = (rim * 0.36 + (1.0 - r) * swirl * 0.10 + glyph * 0.14) * smoothstep(1.02, 0.88, r);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.48));
      }
    `,
    uniforms: {
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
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
    this.vents = [];
    this.waygates = [];
    this.ghostRays = [];
    this.dartShoals = [];
    this._tmpBiomeVec = new THREE.Vector3();
    this._tmpMatrix = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpPos = new THREE.Vector3();
    this._tmpScale = new THREE.Vector3();
    this._tmpEuler = new THREE.Euler();

    // Sculpted procedural rock & coastal moss materials
    this.rockMat = createRockMaterial('#526872', '#42826c', '#2ce8d8', 0.08);
    this.boneMat = createRockMaterial('#b8c4be', '#4f8876', '#52e8d4', -0.05);
    this.coralRockMat = createRockMaterial('#3d707a', '#489c8e', '#42f6e2', 0.16);
    this.stormRockMat = createRockMaterial('#414d57', '#4e636a', '#f5ae4a', -0.08);
    this.mossMat = createRockMaterial('#3d7360', '#5ba67f', '#8cf6cc', 0.25);
    this.waterfallMat = createWaterfallMaterial();

    // Shared deep-abyss & Astral Waygate materials & low-poly sculpted geometries
    this.abyssFloorMat = createAbyssalFloorMaterial();
    this.kelpStalkMat = createGhostKelpMaterial(false);
    this.kelpPodMat = createGhostKelpMaterial(true);
    this.mushroomStemMat = new THREE.MeshStandardMaterial({
      color: '#1b3e4c',
      emissive: '#0c3b42',
      emissiveIntensity: 0.45,
      roughness: 0.68,
    });
    this.mushroomCapMat = createMushroomCapMaterial();
    this.ventRockMat = createRockMaterial('#212a34', '#2e3e44', '#ff7b36', -0.14);
    this.ventMagmaMat = new THREE.MeshBasicMaterial({
      color: '#ff9642',
    });
    this.ventBubbleMat = new THREE.MeshBasicMaterial({
      color: '#ffc670',
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.waygateStoneMat = createRockMaterial('#2d3e48', '#3e6260', '#f0c869', 0.04);
    this.waygateGoldMat = new THREE.MeshStandardMaterial({
      color: '#ecc268',
      emissive: '#d89b32',
      emissiveIntensity: 0.95,
      roughness: 0.24,
      metalness: 0.85,
    });
    this.waygateCyanMat = new THREE.MeshStandardMaterial({
      color: '#6df8ec',
      emissive: '#2cf2e2',
      emissiveIntensity: 1.45,
      roughness: 0.2,
      metalness: 0.4,
    });
    this.waygatePortalMat = createWaygatePortalMaterial();
    this.ghostRayMat = new THREE.MeshBasicMaterial({
      color: '#6cfcf0',
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dartFishMat = new THREE.MeshBasicMaterial({
      color: '#88fff2',
      transparent: true,
      opacity: 0.88,
    });

    const kelpGeos = createGhostKelpGeos();
    this.kelpStalkGeo = kelpGeos.stalkGeo;
    this.kelpPodGeo = kelpGeos.podGeo;
    const mushGeos = createMushroomCoralGeos();
    this.mushroomStemGeo = mushGeos.stemGeo;
    this.mushroomCapGeo = mushGeos.capGeo;
    this.ventGeo = createVentChimneyGeo(1.7);
    this.ventBubbleGeo = new THREE.SphereGeometry(0.85, 8, 6);
    this.waygateOuterGeo = createWaygateOuterRingGeo(26, 2.65, 2.1);
    this.dartFishGeo = new THREE.ConeGeometry(0.28, 1.35, 5);
    this.dartFishGeo.rotateX(-Math.PI / 2);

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

    // Subnautica Deep-Abyss Ecosystem right ahead at z = -150..-380
    this._spawnAbyssalFloor(this.group, 0, 0, 'welcome_abyss');
    const welcomeRng = seededRand(1337);
    const kelpSpots = [];
    for (let i = 0; i < 28; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (28 + welcomeRng() * 96);
      const z = -150 - welcomeRng() * 230;
      const s = 0.88 + welcomeRng() * 0.28; // ~30-40m tall!
      kelpSpots.push({ x, y: sampleAbyssHeight(x, z) - 1.2, z, rotY: welcomeRng() * Math.PI * 2, scale: s });
    }
    this._spawnGhostKelpForest(this.group, kelpSpots, 'welcome_abyss');

    const mushSpots = [];
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (38 + welcomeRng() * 68);
      const z = -165 - i * 21;
      const s = 0.85 + welcomeRng() * 0.52;
      mushSpots.push({ x, y: sampleAbyssHeight(x, z) - 0.8, z, rotY: welcomeRng() * Math.PI * 2, scale: s });
    }
    this._spawnMushroomGrove(this.group, mushSpots, 'welcome_abyss');

    // Hydrothermal Vent Chimneys in the glowing trench
    this._spawnVentChimney(this.group, -28, -56, -185, 1.1, 'welcome_abyss');
    this._spawnVentChimney(this.group, 32, -56, -285, 2.4, 'welcome_abyss');
    this._spawnVentChimney(this.group, -18, -56, -355, 3.8, 'welcome_abyss');

    // Ancient Astral Waygates: one underwater in the trench, one soaring in the sky
    this._spawnWaygate(this.group, 0, -30, -240, 0.0, 'welcome_abyss');
    this._spawnWaygate(this.group, -90, 74, -360, 0.42, 'welcome_abyss');

    // Deep-sea discovery resources along the trench & waygates
    this._spawnResourceNode(this.group, -26, -38, -238, 'astralShards', 'welcome_deep');
    this._spawnResourceNode(this.group, 26, -24, -246, 'astralShards', 'welcome_deep');
    this._spawnResourceNode(this.group, -112, 72, -354, 'astralShards', 'welcome_sky');
    this._spawnResourceNode(this.group, 14, -44, -198, 'apexScales', 'welcome_deep');
    this._spawnResourceNode(this.group, -16, -46, -310, 'apexScales', 'welcome_deep');

    // Bioluminescent deep-sea fauna: Ghost-Rays & schooling Dart-Fish shoals
    this._spawnGhostRayPod(this.group, 0, -38, -210, 42, 4, 'welcome_abyss', welcomeRng);
    this._spawnGhostRayPod(this.group, 24, -42, -320, 48, 3, 'welcome_abyss', welcomeRng);
    this._spawnDartShoal(this.group, -16, -36, -195, 38, 'welcome_abyss', welcomeRng);
    this._spawnDartShoal(this.group, 18, -42, -295, 36, 'welcome_abyss', welcomeRng);

    this._spawnDistantWhale(420, 18, -560);
  }

  _spawnAbyssalFloor(parent, worldOriginX, worldOriginZ, sectorKey) {
    const geo = createAbyssalSeafloorGeo(SECTOR_SIZE, 20, worldOriginX, worldOriginZ);
    const mesh = new THREE.Mesh(geo, this.abyssFloorMat);
    parent.add(mesh);
    return geo;
  }

  _spawnGhostKelpForest(parent, spots, sectorKey) {
    if (!spots.length) return;
    const stalkMesh = new THREE.InstancedMesh(this.kelpStalkGeo, this.kelpStalkMat, spots.length);
    const podMesh = new THREE.InstancedMesh(this.kelpPodGeo, this.kelpPodMat, spots.length);
    stalkMesh.frustumCulled = false;
    podMesh.frustumCulled = false;
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      this._tmpPos.set(sp.x, sp.y, sp.z);
      this._tmpEuler.set(0, sp.rotY, 0);
      this._tmpQuat.setFromEuler(this._tmpEuler);
      this._tmpScale.set(0.95 + (sp.scale - 0.9) * 0.4, sp.scale, 0.95 + (sp.scale - 0.9) * 0.4);
      this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
      stalkMesh.setMatrixAt(i, this._tmpMatrix);
      podMesh.setMatrixAt(i, this._tmpMatrix);
    }
    stalkMesh.instanceMatrix.needsUpdate = true;
    podMesh.instanceMatrix.needsUpdate = true;
    stalkMesh.userData.sectorKey = sectorKey;
    podMesh.userData.sectorKey = sectorKey;
    parent.add(stalkMesh, podMesh);
  }

  _spawnMushroomGrove(parent, spots, sectorKey) {
    if (!spots.length) return;
    const stems = new THREE.InstancedMesh(this.mushroomStemGeo, this.mushroomStemMat, spots.length);
    const caps = new THREE.InstancedMesh(this.mushroomCapGeo, this.mushroomCapMat, spots.length);
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      this._tmpPos.set(sp.x, sp.y, sp.z);
      this._tmpEuler.set(0, sp.rotY, 0);
      this._tmpQuat.setFromEuler(this._tmpEuler);
      this._tmpScale.setScalar(sp.scale);
      this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
      stems.setMatrixAt(i, this._tmpMatrix);
      caps.setMatrixAt(i, this._tmpMatrix);
    }
    stems.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    stems.userData.sectorKey = sectorKey;
    caps.userData.sectorKey = sectorKey;
    parent.add(stems, caps);
  }

  _spawnVentChimney(parent, x, y, z, seed, sectorKey) {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const chimney = new THREE.Mesh(this.ventGeo, this.ventRockMat);
    chimney.rotation.y = seed;
    chimney.scale.set(0.92 + (seed % 0.35), 0.9 + (seed % 0.28), 0.92 + ((seed * 1.7) % 0.35));
    g.add(chimney);

    const magmaRing = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.38, 6, 14), this.ventMagmaMat);
    magmaRing.rotation.x = Math.PI / 2;
    magmaRing.position.y = 11.4;
    g.add(magmaRing);

    const bubbles = [];
    for (let i = 0; i < 8; i++) {
      const b = new THREE.Mesh(this.ventBubbleGeo, this.ventBubbleMat);
      const t = i / 8;
      b.position.set((Math.sin(i * 2.1 + seed) * 1.2), 11.8 + t * 24.0, (Math.cos(i * 1.7 + seed) * 1.2));
      g.add(b);
      bubbles.push({ mesh: b, phase: t, driftAngle: i * 1.9 + seed });
    }

    parent.add(g);
    this.vents.push({ mesh: g, radius: 26, cooldown: 0, bubbles, sectorKey });
  }

  _spawnWaygate(parent, x, y, z, rotY, sectorKey) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;

    const stoneRing = new THREE.Mesh(this.waygateOuterGeo, this.waygateStoneMat);
    g.add(stoneRing);

    // 8 carved runic stone monolith spikes flanking the outer ring
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.OctahedronGeometry(2.6, 0), this.waygateStoneMat);
      fin.scale.set(0.65, 2.35, 0.85);
      fin.position.set(Math.cos(a) * 29.2, Math.sin(a) * 29.2, 0);
      fin.rotation.z = a - Math.PI / 2;
      g.add(fin);
    }

    // Counter-rotating golden-cyan runic astrolabe rings
    const outerAstrolabe = new THREE.Group();
    outerAstrolabe.add(new THREE.Mesh(new THREE.TorusGeometry(22.2, 0.56, 8, 48), this.waygateGoldMat));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const glyph = new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), this.waygateCyanMat);
      glyph.position.set(Math.cos(a) * 22.2, Math.sin(a) * 22.2, 0);
      outerAstrolabe.add(glyph);
    }
    g.add(outerAstrolabe);

    const innerAstrolabe = new THREE.Group();
    innerAstrolabe.add(new THREE.Mesh(new THREE.TorusGeometry(18.5, 0.44, 8, 42), this.waygateCyanMat));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const node = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), this.waygateGoldMat);
      node.position.set(Math.cos(a) * 18.5, Math.sin(a) * 18.5, 0);
      innerAstrolabe.add(node);
    }
    g.add(innerAstrolabe);

    // Subtle translucent astral portal veil inside the arch
    const veil = new THREE.Mesh(new THREE.CircleGeometry(17.8, 32), this.waygatePortalMat);
    g.add(veil);

    parent.add(g);
    this.waygates.push({
      group: g,
      outerAstrolabe,
      innerAstrolabe,
      radius: 26,
      cooldown: 0,
      phase: x * 0.03 + z * 0.02,
      sectorKey,
    });
  }

  _spawnGhostRayPod(parent, cx, cy, cz, orbitRadius, count, sectorKey, rng) {
    for (let i = 0; i < count; i++) {
      const ray = new THREE.Mesh(this.mantaGeo, this.ghostRayMat);
      const s = 0.72 + rng() * 0.55;
      ray.scale.set(s, s, s * 1.15);
      parent.add(ray);
      this.ghostRays.push({
        mesh: ray,
        cx,
        cy: cy + (rng() - 0.5) * 6.0,
        cz,
        radiusX: orbitRadius * (0.75 + rng() * 0.45),
        radiusZ: orbitRadius * (0.65 + rng() * 0.55),
        angle: (i / count) * Math.PI * 2 + rng() * 0.6,
        speed: 0.22 + rng() * 0.14,
        phase: rng() * Math.PI * 2,
        sectorKey,
      });
    }
  }

  _spawnDartShoal(parent, cx, cy, cz, count, sectorKey, rng) {
    const mesh = new THREE.InstancedMesh(this.dartFishGeo, this.dartFishMat, count);
    mesh.frustumCulled = false;
    const fish = [];
    for (let i = 0; i < count; i++) {
      fish.push({
        radius: 5.5 + rng() * 14.0,
        yOff: (rng() - 0.5) * 8.5,
        angle: rng() * Math.PI * 2,
        speed: 0.9 + rng() * 0.55,
        phase: rng() * Math.PI * 2,
        scale: 0.75 + rng() * 0.65,
      });
    }
    parent.add(mesh);
    this.dartShoals.push({ mesh, cx, cy, cz, fish, sectorKey });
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
    let geo;
    if (type === 'abyssalKelp') {
      geo = new THREE.ConeGeometry(1.4, 3.8, 6);
    } else if (type === 'stormAmber') {
      geo = new THREE.OctahedronGeometry(1.9, 0);
    } else if (type === 'apexScales') {
      geo = new THREE.IcosahedronGeometry(1.6, 0);
      geo.scale(1.25, 0.4, 1.45);
    } else if (type === 'astralShards') {
      geo = new THREE.OctahedronGeometry(1.35, 0);
      geo.scale(0.75, 1.85, 0.75);
    } else {
      geo = new THREE.SphereGeometry(1.45, 12, 10);
    }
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

    // Subnautica Deep-Abyss Ecosystem per procedural sector (low draw calls via InstancedMesh!)
    const worldOriginX = ix * SECTOR_SIZE;
    const worldOriginZ = iz * SECTOR_SIZE;
    const floorGeo = this._spawnAbyssalFloor(g, worldOriginX, worldOriginZ, key);

    const kelpCount = 14 + Math.floor(rng() * 5);
    const kelpSpots = [];
    for (let i = 0; i < kelpCount; i++) {
      const lx = (rng() - 0.5) * 520;
      const lz = (rng() - 0.5) * 520;
      const y = sampleAbyssHeight(worldOriginX + lx, worldOriginZ + lz) - 1.2;
      kelpSpots.push({ x: lx, y, z: lz, rotY: rng() * Math.PI * 2, scale: 0.86 + rng() * 0.3 });
    }
    this._spawnGhostKelpForest(g, kelpSpots, key);

    const mushCount = 5 + Math.floor(rng() * 3);
    const mushSpots = [];
    for (let i = 0; i < mushCount; i++) {
      const lx = (rng() - 0.5) * 460;
      const lz = (rng() - 0.5) * 460;
      const y = sampleAbyssHeight(worldOriginX + lx, worldOriginZ + lz) - 0.8;
      mushSpots.push({ x: lx, y, z: lz, rotY: rng() * Math.PI * 2, scale: 0.82 + rng() * 0.55 });
    }
    this._spawnMushroomGrove(g, mushSpots, key);

    const ventCount = 1 + (rng() < 0.55 ? 1 : 0);
    for (let i = 0; i < ventCount; i++) {
      this._spawnVentChimney(g, (rng() - 0.5) * 380, -56, (rng() - 0.5) * 380, rng() * 6.0, key);
    }

    // Procedural Ancient Astral Waygate (~45% of sectors)
    if (rng() < 0.45) {
      const underwater = rng() < 0.6;
      const wx = (rng() - 0.5) * 300;
      const wy = underwater ? -30 - rng() * 8 : 68 + rng() * 38;
      const wz = (rng() - 0.5) * 300;
      this._spawnWaygate(g, wx, wy, wz, rng() * Math.PI, key);
      this._spawnResourceNode(g, wx + 22, wy - 4, wz + 10, 'astralShards', key);
      this._spawnResourceNode(g, wx - 22, wy + 4, wz - 10, 'astralShards', key);
    }

    this._spawnGhostRayPod(g, (rng() - 0.5) * 260, -38 - rng() * 8, (rng() - 0.5) * 260, 40, 2 + Math.floor(rng() * 2), key, rng);
    this._spawnDartShoal(g, (rng() - 0.5) * 320, -35 - rng() * 12, (rng() - 0.5) * 320, 32, key, rng);

    const count = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i++) {
      const type = RESOURCE_KEYS[Math.floor(rng() * RESOURCE_KEYS.length)];
      let ny = 3.2;
      if (type === 'abyssalKelp') ny = -14 - rng() * 32;
      else if (type === 'aetherSpores') ny = 58 + rng() * 75;
      else if (type === 'apexScales') ny = -24 - rng() * 26;
      else if (type === 'astralShards') ny = rng() < 0.5 ? -28 - rng() * 16 : 62 + rng() * 35;
      this._spawnResourceNode(g, (rng() - 0.5) * 480, ny, (rng() - 0.5) * 480, type, key);
    }

    this.group.add(g);
    this.sectors.set(key, { group: g, ix, iz, floorGeo });
  }

  _disposeSector(key) {
    const entry = this.sectors.get(key);
    if (!entry) return;
    entry.group.traverse((child) => {
      if (child.isInstancedMesh && typeof child.dispose === 'function') {
        child.dispose();
      }
    });
    this.group.remove(entry.group);
    if (entry.floorGeo) entry.floorGeo.dispose();
    this.sectors.delete(key);
    this.sanctuaries = this.sanctuaries.filter((s) => s.sectorKey !== key);
    this.resourceNodes = this.resourceNodes.filter((n) => n.sectorKey !== key);
    this.vents = this.vents.filter((v) => v.sectorKey !== key);
    this.waygates = this.waygates.filter((w) => w.sectorKey !== key);
    this.ghostRays = this.ghostRays.filter((r) => r.sectorKey !== key);
    this.dartShoals = this.dartShoals.filter((s) => s.sectorKey !== key);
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

    // Update animated abyssal & astral shaders
    this.abyssFloorMat.uniforms.uTime.value = time;
    this.kelpStalkMat.uniforms.uTime.value = time;
    this.kelpPodMat.uniforms.uTime.value = time;
    this.mushroomCapMat.uniforms.uTime.value = time;
    this.waygatePortalMat.uniforms.uTime.value = time;

    for (const u of this.updrafts) {
      u.mesh.rotation.y += dt * 0.55;
    }

    for (const v of this.vents) {
      if (v.cooldown > 0) v.cooldown -= dt;
      for (const b of v.bubbles) {
        b.phase = (b.phase + dt * 0.34) % 1.0;
        const h = b.phase * 26.0;
        const sway = b.phase * 2.2;
        b.mesh.position.set(
          Math.cos(b.driftAngle + time * 1.4) * sway * 0.55,
          11.6 + h,
          Math.sin(b.driftAngle + time * 1.2) * sway * 0.55
        );
        const s = 0.55 + Math.sin(b.phase * Math.PI) * 1.15;
        b.mesh.scale.setScalar(s);
      }
    }

    for (const w of this.waygates) {
      if (w.cooldown > 0) w.cooldown -= dt;
      w.outerAstrolabe.rotation.z = time * 0.32 + w.phase;
      w.outerAstrolabe.rotation.x = Math.sin(time * 0.45 + w.phase) * 0.22;
      w.innerAstrolabe.rotation.z = -time * 0.54 - w.phase;
      w.innerAstrolabe.rotation.y = Math.cos(time * 0.38 + w.phase) * 0.34;
    }

    for (const r of this.ghostRays) {
      r.angle += dt * r.speed;
      const nx = r.cx + Math.cos(r.angle) * r.radiusX;
      const nz = r.cz + Math.sin(r.angle * 2.0) * r.radiusZ * 0.55;
      const ny = r.cy + Math.sin(time * 1.1 + r.phase) * 3.8;
      const dx = -Math.sin(r.angle) * r.radiusX * r.speed;
      const dz = Math.cos(r.angle * 2.0) * r.radiusZ * 1.1 * r.speed;
      r.mesh.position.set(nx, ny, nz);
      r.mesh.rotation.y = Math.atan2(-dx, -dz);
      r.mesh.rotation.z = Math.sin(time * 1.8 + r.phase) * 0.16;
    }

    for (const sh of this.dartShoals) {
      const len = sh.fish.length;
      for (let i = 0; i < len; i++) {
        const f = sh.fish[i];
        f.angle += dt * f.speed;
        const fx = sh.cx + Math.cos(f.angle) * f.radius;
        const fz = sh.cz + Math.sin(f.angle) * f.radius;
        const fy = sh.cy + f.yOff + Math.sin(time * 2.3 + f.phase) * 1.8;
        this._tmpPos.set(fx, fy, fz);
        this._tmpEuler.set(0, Math.PI - f.angle, 0);
        this._tmpQuat.setFromEuler(this._tmpEuler);
        this._tmpScale.setScalar(f.scale);
        this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
        sh.mesh.setMatrixAt(i, this._tmpMatrix);
      }
      sh.mesh.instanceMatrix.needsUpdate = true;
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

  getCurrentBiomeInfo(physics) {
    const alt = physics.altitude;
    if (alt < -26) {
      return { id: 'ghost_kelp', name: 'Abyssal Ghost-Kelp Trench', subtitle: 'Sub-Pelagic Bioluminescent Zone', codexId: 'biome_abyss' };
    }
    if (alt < -6) {
      return { id: 'twilight_reef', name: 'Twilight Coral Shallows', subtitle: 'Sunlit Reef Canopy', codexId: 'biome_reef' };
    }
    if (alt > 85) {
      return { id: 'aether_stratos', name: 'Stratospheric Cloud Deck', subtitle: 'Upper Ringed-World Thermals', codexId: 'biome_stratos' };
    }
    for (const w of this.waygates) {
      w.group.getWorldPosition(this._tmpBiomeVec);
      if (physics.position.distanceTo(this._tmpBiomeVec) < 95) {
        return { id: 'astral_ruins', name: 'Ancient Astral Waygate', subtitle: 'Relic of the First Tide-Singers', codexId: 'astral_waygate' };
      }
    }
    return { id: 'pelagic_sea', name: 'Pelagic Sunlit Swells', subtitle: 'Endless Open Ocean', codexId: 'tulkun_leviathan' };
  }

  checkWorldInteractions(physics, tmpVec) {
    for (const u of this.updrafts) {
      u.mesh.getWorldPosition(tmpVec);
      const hd = Math.hypot(physics.position.x - tmpVec.x, physics.position.z - tmpVec.z);
      if (hd < u.radius && physics.position.y > -2 && physics.position.y < u.height) {
        physics.applyUpdraft(1.2);
      }
    }

    for (const w of this.waygates) {
      if (w.cooldown > 0) continue;
      w.group.getWorldPosition(tmpVec);
      if (physics.position.distanceTo(tmpVec) < w.radius) {
        w.cooldown = 12.0;
        physics.boostSpeed(28, 40);
        return 'waygate';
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

    let triggeredVent = false;
    for (const v of this.vents) {
      v.mesh.getWorldPosition(tmpVec);
      const dx = physics.position.x - tmpVec.x;
      const dy = physics.position.y - (tmpVec.y + 8.0);
      const dz = physics.position.z - tmpVec.z;
      if (Math.hypot(dx, dy, dz) < v.radius) {
        physics.stamina = Math.min(physics.maxStamina, physics.stamina + 0.9);
        if (physics.altitude < -2.0) {
          physics.position.y = Math.min(-1.5, physics.position.y + 0.16);
          if (physics.velocity) physics.velocity.y = Math.max(physics.velocity.y, 7.5);
        }
        if (v.cooldown <= 0) {
          v.cooldown = 4.0;
          triggeredVent = true;
        }
      }
    }
    if (triggeredVent) return 'vent';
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
    this.companionGroup.position.x -= dx;
    this.companionGroup.position.z -= dz;
  }
}
