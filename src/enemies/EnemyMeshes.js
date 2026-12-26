import * as THREE from 'three';

export const ENEMY_TYPES = {
  BONE_REAVER: 'boneReaver',
  SKY_WYRM: 'skyWyrm',
  HARPOON_SKIFF: 'harpoonSkiff',
  SKY_RAPTOR: 'skyRaptor',
  ABYSSAL_EEL: 'abyssalEel',
};

const DEFAULT_SUN_DIR = new THREE.Vector3(0.32, 0.56, -0.76).normalize();

// ---------------------------------------------------------------------------
// Shared math & spline lofting helpers
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Smooth cubic Hermite interpolation over sorted control points [[u, val], ...].
 */
function sampleProfile(pts, u) {
  if (u <= pts[0][0]) return pts[0][1];
  const last = pts.length - 1;
  if (u >= pts[last][0]) return pts[last][1];
  for (let i = 0; i < last; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (u >= a[0] && u <= b[0]) {
      const span = Math.max(1e-6, b[0] - a[0]);
      const t = (u - a[0]) / span;
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(last, i + 2)];
      const m0 = ((b[1] - prev[1]) / Math.max(1e-6, b[0] - prev[0])) * span;
      const m1 = ((next[1] - a[1]) / Math.max(1e-6, next[0] - a[0])) * span;
      const t2 = t * t;
      const t3 = t2 * t;
      return (
        (2 * t3 - 3 * t2 + 1) * a[1] +
        (t3 - 2 * t2 + t) * m0 +
        (-2 * t3 + 3 * t2) * b[1] +
        (t3 - t2) * m1
      );
    }
  }
  return pts[last][1];
}

function readSunDir(target, sunDir) {
  if (sunDir && typeof sunDir.x === 'number' && typeof sunDir.y === 'number' && typeof sunDir.z === 'number') {
    const len = Math.hypot(sunDir.x, sunDir.y, sunDir.z);
    if (len > 1e-4) {
      target.set(sunDir.x / len, sunDir.y / len, sunDir.z / len);
      return;
    }
  }
  target.copy(DEFAULT_SUN_DIR);
}

/**
 * Tracks geometries & materials owned by a single rig instance so dispose()
 * cleanly releases GPU memory without disturbing any other rig.
 */
function createResourceTracker() {
  const geometries = new Set();
  const materials = new Set();
  return {
    geo(g) {
      if (g) geometries.add(g);
      return g;
    },
    mat(m) {
      if (m) materials.add(m);
      return m;
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      geometries.clear();
      materials.clear();
    },
  };
}

/**
 * Builds a seamless closed organic hull oriented along -Z (nose at zMin, u=0)
 * to +Z (tail at zMax, u=1) with strictly outward CCW winding (a, b, d, b, c, d).
 */
function buildLoftedHull({
  zMin,
  zMax,
  rings,
  segs,
  halfWProfile,
  topHProfile,
  botDProfile,
  centerYProfile,
  sculptFn,
  maskFn,
}) {
  const zLen = zMax - zMin;
  const positions = [];
  const uvs = [];
  const spineT = [];
  const masks = [];
  const indices = [];

  for (let ir = 0; ir <= rings; ir++) {
    const u = ir / rings;
    const z = zMin + u * zLen;
    const halfW = Math.max(0.025, sampleProfile(halfWProfile, u));
    const topH = Math.max(0.025, sampleProfile(topHProfile, u));
    const botD = Math.max(0.025, sampleProfile(botDProfile, u));
    const centerY = centerYProfile ? sampleProfile(centerYProfile, u) : 0;

    for (let is = 0; is <= segs; is++) {
      const v = is / segs;
      // theta = 0 top (+Y), PI/2 right (+X), PI belly (-Y), 3PI/2 left (-X)
      const theta = v * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      let rx = halfW * sinT;
      let ry = (cosT >= 0 ? topH : botD) * cosT;
      let rz = z;

      if (sculptFn) {
        const s = sculptFn(u, theta, sinT, cosT, rx, ry, rz, halfW, topH, botD);
        rx = s[0];
        ry = s[1];
        rz = s[2];
      }

      positions.push(rx, centerY + ry, rz);
      uvs.push(u, v);
      spineT.push(u);

      if (maskFn) {
        const m = maskFn(u, theta, sinT, cosT, rx, ry);
        masks.push(m[0], m[1], m[2], m[3]);
      } else {
        masks.push(0, 0, smoothstep(0.08, -0.55, cosT), 1 - Math.abs(cosT));
      }
    }
  }

  for (let ir = 0; ir < rings; ir++) {
    for (let is = 0; is < segs; is++) {
      const a = ir * (segs + 1) + is;
      const b = a + segs + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spineT, 1));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(masks, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Parallel-transport lofted tube/blade along a 3D Catmull-Rom curve.
 * Prevents twist artifacts on swept mandibles, lightning horns, spines, and stingers.
 */
function buildCurvedTubeLoft({
  points,
  segU = 20,
  segV = 12,
  radiusXFn,
  radiusYFn,
  profileModFn,
  zMin = -20,
  zLen = 46,
  maskFn,
  upHint = new THREE.Vector3(0, 1, 0),
}) {
  const curve = new THREE.CatmullRomCurve3(points);
  const tangents = [];
  const normals = [];
  const binormals = [];

  for (let i = 0; i <= segU; i++) {
    tangents.push(curve.getTangent(i / segU).normalize());
  }

  const initN = new THREE.Vector3().copy(upHint);
  if (Math.abs(initN.dot(tangents[0])) > 0.92) initN.set(1, 0, 0);
  initN.crossVectors(tangents[0], initN).normalize();
  normals.push(initN);
  binormals.push(new THREE.Vector3().crossVectors(tangents[0], initN).normalize());

  const qRot = new THREE.Quaternion();
  for (let i = 1; i <= segU; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    const n = normals[i - 1].clone();
    qRot.setFromUnitVectors(prevT, currT);
    n.applyQuaternion(qRot).normalize();
    normals.push(n);
    binormals.push(new THREE.Vector3().crossVectors(currT, n).normalize());
  }

  const positions = [];
  const uvs = [];
  const spineT = [];
  const masks = [];
  const indices = [];

  const pt = new THREE.Vector3();
  for (let iu = 0; iu <= segU; iu++) {
    const u = iu / segU;
    curve.getPoint(u, pt);
    const rx = Math.max(0.015, radiusXFn(u));
    const ry = Math.max(0.015, radiusYFn ? radiusYFn(u) : rx);
    const N = normals[iu];
    const B = binormals[iu];

    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      const ang = v * Math.PI * 2;
      let cx = Math.cos(ang) * rx;
      let cy = Math.sin(ang) * ry;
      if (profileModFn) {
        const mod = profileModFn(u, ang, cx, cy);
        cx = mod[0];
        cy = mod[1];
      }
      const px = pt.x + N.x * cx + B.x * cy;
      const py = pt.y + N.y * cx + B.y * cy;
      const pz = pt.z + N.z * cx + B.z * cy;
      positions.push(px, py, pz);
      uvs.push(u, v);
      spineT.push(clamp((pz - zMin) / Math.max(1e-4, zLen), 0, 1));
      if (maskFn) {
        const m = maskFn(u, ang, px, py, pz);
        masks.push(m[0], m[1], m[2], m[3]);
      } else {
        masks.push(0.85, u, 0.0, u);
      }
    }
  }

  for (let iu = 0; iu < segU; iu++) {
    for (let iv = 0; iv < segV; iv++) {
      const a = iu * (segV + 1) + iv;
      const b = a + segV + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spineT, 1));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(masks, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a cambered swept membrane airfoil surface extending along +X,
 * suitable for DoubleSide translucent storm/raptor wings.
 */
function buildSweptMembraneWing({
  spanStart = -0.8,
  spanEnd = 22.0,
  segSpan = 28,
  segChord = 14,
  sweepFn,
  chordFn,
  archFn,
  camberFn,
  scallopFn,
  zOffset = 0,
}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iu = 0; iu <= segSpan; iu++) {
    const u = iu / segSpan;
    const x = spanStart + (spanEnd - spanStart) * u;
    const sweepZ = sweepFn(u) + zOffset;
    const chord = Math.max(0.15, chordFn(u));
    const archY = archFn(u);
    const scall = scallopFn ? scallopFn(u) : 0;

    for (let iv = 0; iv <= segChord; iv++) {
      const v = iv / segChord;
      const localChord = chord + scall * smoothstep(0.35, 1.0, v);
      const z = sweepZ + v * localChord;
      const camber = camberFn ? camberFn(u, v) : Math.sin(v * Math.PI) * 0.45 * (1 - u * 0.65);
      // Slight sculpted wing-finger rib undulation right in geometry
      const ribWave = Math.sin(u * Math.PI * 10.0) * 0.08 * smoothstep(0.15, 0.95, v) * smoothstep(0.05, 0.4, u);
      const y = archY + camber + ribWave;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let iu = 0; iu < segSpan; iu++) {
    for (let iv = 0; iv < segChord; iv++) {
      const a = iu * (segChord + 1) + iv;
      const b = a + segChord + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a vertical crescent predator tail fluke attached along the tail peduncle.
 */
function buildVerticalFluke({
  zRoot = 22.8,
  heightSpan = 8.4,
  upperRatio = 1.0,
  lowerRatio = 0.78,
  sweepBack = 5.4,
  baseChord = 4.2,
  maxThick = 0.56,
  zMin = -20.0,
  zLen = 46.0,
  segSpan = 28,
  segLoop = 14,
  tiltX = 0,
}) {
  const positions = [];
  const uvs = [];
  const spineT = [];
  const masks = [];
  const indices = [];

  for (let iy = 0; iy <= segSpan; iy++) {
    const s = (iy / segSpan) * 2 - 1; // -1 bottom tip .. +1 top tip
    const absS = Math.abs(s);
    const scaleSide = s >= 0 ? upperRatio : lowerRatio;
    const y = s * heightSpan * scaleSide;
    const notch = Math.exp(-Math.pow(absS / 0.16, 2)) * 1.15;
    const zLead = zRoot + Math.pow(absS, 1.32) * sweepBack * scaleSide + notch * 0.35;
    const chord = Math.max(0.28, (1 - Math.pow(absS, 1.38) * 0.76) * baseChord - notch * 0.65);
    const thick = (1 - Math.pow(absS, 0.8) * 0.86) * maxThick + 0.05;

    for (let ip = 0; ip <= segLoop; ip++) {
      const v = ip / segLoop;
      const ang = v * Math.PI * 2;
      const cPos = 0.5 - 0.5 * Math.cos(ang);
      const xProf = Math.sin(ang) * Math.sin(cPos * Math.PI) * thick;
      const px = xProf + y * tiltX;
      const pz = zLead + cPos * chord;
      positions.push(px, y, pz);
      uvs.push(absS, v);
      spineT.push(clamp((pz - zMin) / zLen, 0, 1));
      masks.push((1 - smoothstep(0.08, 0.38, cPos)) * 0.65, 0.0, 0.0, smoothstep(0.25, 0.92, absS));
    }
  }

  for (let iy = 0; iy < segSpan; iy++) {
    for (let ip = 0; ip < segLoop; ip++) {
      const a = iy * (segLoop + 1) + ip;
      const b = a + segLoop + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spineT, 1));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(masks, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an angular faceted stealth hull/pontoon for the Ironclad Harpoon Dredger.
 * Cross-sections are explicitly defined polygons [(x, y), ...] at each z station.
 */
function buildFacetedHull(stations) {
  const segCount = stations[0].pts.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const u = i / Math.max(1, stations.length - 1);
    for (let j = 0; j < segCount; j++) {
      const [px, py] = st.pts[j];
      positions.push(px, py, st.z);
      uvs.push(u, j / Math.max(1, segCount - 1));
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < segCount; j++) {
      const jNext = (j + 1) % segCount;
      const a = i * segCount + j;
      const b = (i + 1) * segCount + j;
      const c = (i + 1) * segCount + jNext;
      const d = i * segCount + jNext;
      indices.push(a, b, d, b, c, d);
    }
  }

  // Cap front & back using center centroid
  const capEnd = (stationIdx, reverse) => {
    const st = stations[stationIdx];
    let cx = 0;
    let cy = 0;
    for (let j = 0; j < segCount; j++) {
      cx += st.pts[j][0];
      cy += st.pts[j][1];
    }
    cx /= segCount;
    cy /= segCount;
    const cIdx = positions.length / 3;
    positions.push(cx, cy, st.z);
    uvs.push(stationIdx === 0 ? 0 : 1, 0.5);
    const base = stationIdx * segCount;
    for (let j = 0; j < segCount; j++) {
      const jNext = (j + 1) % segCount;
      if (reverse) indices.push(cIdx, base + j, base + jNext);
      else indices.push(cIdx, base + jNext, base + j);
    }
  };
  capEnd(0, true);
  capEnd(stations.length - 1, false);

  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  raw.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  raw.setIndex(indices);
  // Convert to non-indexed so every armor facet renders razor-sharp!
  const flat = raw.toNonIndexed();
  raw.dispose();
  flat.computeVertexNormals();
  return flat;
}

/**
 * Helper to register standard-material meshes whose emissive tint responds to
 * hitFlash / stunned status transitions.
 */
function trackStandardEmissive(list, mesh, baseColorHex, baseIntensity) {
  list.push({
    mat: mesh.material,
    baseColor: new THREE.Color(baseColorHex),
    baseIntensity,
  });
  return mesh;
}

const _flashCol = new THREE.Color('#ffcf7a');
const _stunCol = new THREE.Color('#3deeff');
const _stunGold = new THREE.Color('#ffd35e');
const _tmpMixCol = new THREE.Color();

function updateTrackedEmissives(list, time, hitFlash, stunAmount) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 12.0);
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    _tmpMixCol.copy(e.baseColor);
    let intensity = e.baseIntensity;
    if (stunAmount > 0.01) {
      const sCol = _stunCol.clone().lerp(_stunGold, pulse * 0.45);
      _tmpMixCol.lerp(sCol, stunAmount * 0.8);
      intensity = Math.max(intensity * (1 - stunAmount * 0.35), stunAmount * (1.2 + pulse * 0.9));
    }
    if (hitFlash > 0.01) {
      _tmpMixCol.lerp(_flashCol, clamp(hitFlash * 0.9, 0, 1));
      intensity += hitFlash * 2.8;
    }
    e.mat.emissive.copy(_tmpMixCol);
    e.mat.emissiveIntensity = intensity;
  }
}

// ---------------------------------------------------------------------------
// Shared GLSL noise & status utilities (WebGL1 compatible, NO #version 300 es)
// ---------------------------------------------------------------------------

const GLSL_NOISE_3D = /* glsl */ `
  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i);
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(5.3, 9.1, 3.7);
      a *= 0.48;
    }
    return v;
  }
`;

const GLSL_NOISE_2D = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.06 + vec2(3.7, 7.1);
      a *= 0.48;
    }
    return v;
  }
`;

const GLSL_STATUS_FX = /* glsl */ `
  vec3 applyCombatStatus(vec3 col, vec3 N, vec3 V, vec3 localPos, float time, float hitFlash, float stun) {
    float fres = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.35);
    if (stun > 0.001) {
      float arc1 = sin(localPos.z * 1.9 + time * 17.0 + sin(localPos.x * 2.9 - time * 10.5) * 2.1);
      float arc2 = cos(localPos.y * 2.4 - time * 21.0 + sin(localPos.z * 1.6 + time * 12.2) * 2.3);
      float bolt = pow(max(arc1 * arc2 * 0.5 + 0.5, 0.0001), 5.5);
      vec3 stunCol = mix(vec3(0.16, 0.94, 1.0), vec3(1.0, 0.84, 0.30), 0.35 + 0.35 * sin(time * 13.5 + localPos.z * 0.35));
      float pulse = 0.58 + 0.42 * sin(time * 11.0);
      col = mix(col, col * 0.72 + stunCol * (0.26 + bolt * 1.2 + fres * 0.9) * pulse, clamp(stun, 0.0, 1.0));
    }
    if (hitFlash > 0.001) {
      vec3 flashCol = mix(vec3(1.0, 0.68, 0.24), vec3(1.0, 0.96, 0.86), clamp(hitFlash * 1.15, 0.0, 1.0));
      col = mix(col, flashCol * 1.55, clamp(hitFlash * 0.82, 0.0, 0.92));
      col += flashCol * fres * hitFlash * 0.65;
    }
    return col;
  }
`;

// ---------------------------------------------------------------------------
// 1. ABYSSAL BONE-REAVER (Boss Sea/Deep Predator, 46m)
// ---------------------------------------------------------------------------

const REAVER_Z_MIN = -20.0;
const REAVER_Z_MAX = 26.0;
const REAVER_LEN = REAVER_Z_MAX - REAVER_Z_MIN;

const REAVER_SPINE_GLSL = /* glsl */ `
  uniform float uSwimPhase;
  uniform float uSwimAmp;
  uniform float uBendYaw;
  uniform float uStun;

  vec3 deformReaver(vec3 p, float t) {
    float swayT = max(0.0, t - 0.14);
    float swayMask = pow(max(swayT, 0.0001), 1.32);
    float slither = sin(uSwimPhase - t * 6.8) * uSwimAmp * swayMask * 3.45;
    float turnCurve = uBendYaw * swayT * swayT * 10.5;
    float droopY = -uStun * pow(max(swayT, 0.0001), 1.25) * 2.15;
    float vertWave = cos(uSwimPhase * 0.5 - t * 4.0) * uSwimAmp * swayMask * 0.48;
    float yawAng = uBendYaw * swayT * 0.72;
    float rx = p.x * cos(yawAng);
    return vec3(rx + slither + turnCurve, p.y + vertWave + droopY, p.z);
  }
`;

const reaverSkinVert = /* glsl */ `
  attribute float aSpineT;
  attribute vec4 aMask;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  ${REAVER_SPINE_GLSL}

  void main() {
    vMask = aMask;
    vSpineT = aSpineT;
    vec3 p = deformReaver(position, aSpineT);

    vec3 pFwd = deformReaver(position + vec3(0.0, 0.0, 0.36), clamp(aSpineT + 0.0078, 0.0, 1.0));
    float dx = (pFwd.x - p.x) / 0.36;
    float dy = (pFwd.y - p.y) / 0.36;
    vec3 n = normal;
    n.z -= n.x * dx * 0.85 + n.y * dy * 0.85;
    n = normalize(n);

    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const reaverSkinFrag = /* glsl */ `
  precision highp float;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;
  uniform vec3 uSunDir;

  ${GLSL_NOISE_3D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 baseN = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);

    // Chitin plate bump & longitudinal predation scars
    vec3 pTex = vLocalPos * vec3(0.45, 0.62, 0.36);
    float n0 = fbm3(pTex * 1.5);
    float nx = fbm3(pTex * 1.5 + vec3(0.14, 0.0, 0.0));
    float ny = fbm3(pTex * 1.5 + vec3(0.0, 0.14, 0.0));
    float nz = fbm3(pTex * 1.5 + vec3(0.0, 0.0, 0.14));
    vec3 bump = vec3(n0 - nx, n0 - ny, n0 - nz) * mix(1.8, 3.0, vMask.x);
    vec3 N = normalize(baseN + bump * 0.32);

    // Dark obsidian-crimson chitin countershading + bone-ash scarred belly
    vec3 obsidian = vec3(0.055, 0.062, 0.088);
    vec3 crimsonArmor = vec3(0.36, 0.055, 0.072);
    vec3 boneBelly = vec3(0.44, 0.36, 0.34);
    vec3 ribHighlight = vec3(0.62, 0.50, 0.44);

    float mottle = smoothstep(0.28, 0.72, fbm3(pTex * 0.9 + vec3(1.7, 0.0, 3.4)));
    vec3 dorsalCol = mix(obsidian, crimsonArmor, mottle * (0.55 + vMask.x * 0.45));
    vec3 albedo = mix(dorsalCol, boneBelly, clamp(vMask.z * 0.9, 0.0, 1.0));
    // Armored brow/spine ridges show weathered bone-obsidian sheen
    vec3 plateEdge = mix(vec3(0.16, 0.09, 0.11), ribHighlight * 0.65, smoothstep(0.55, 0.85, n0));
    albedo = mix(albedo, plateEdge, clamp(vMask.x * 0.62 + vMask.y * 0.85, 0.0, 0.92));

    // Ventral gill/throat pleats AO
    float pleatAO = 0.72 + 0.28 * cos(vLocalPos.x * 7.6);
    albedo *= mix(1.0, pleatAO, smoothstep(0.35, 0.85, vMask.z) * (1.0 - smoothstep(0.42, 0.6, vSpineT)));

    // Wet abyssal lighting with bounce fill so dark obsidian never turns pure black
    float ndl = max(dot(N, L), 0.0);
    float wrap = max((dot(N, L) + 0.42) / 1.42, 0.0);
    float hemi = N.y * 0.5 + 0.5;
    vec3 ambient = mix(vec3(0.06, 0.12, 0.18), vec3(0.32, 0.42, 0.48), hemi);
    vec3 diffuse = albedo * (ambient + vec3(1.0, 0.92, 0.82) * wrap * 0.95);

    vec3 H = normalize(V + L);
    float specTight = pow(max(dot(N, H), 0.0001), 76.0) * 0.78;
    float specBroad = pow(max(dot(N, H), 0.0001), 18.0) * 0.25;
    float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.1);
    vec3 rimCol = mix(vec3(0.28, 0.54, 0.66), vec3(1.0, 0.28, 0.16), 0.3 + uTelegraph * 0.65);
    vec3 col = diffuse + vec3(1.0, 0.92, 0.84) * (specTight + specBroad) + rimCol * fres * (0.45 + ndl * 0.22);

    // Molten magma-ember veins between chitin plates
    float veinRaw = abs(fbm3(vLocalPos * vec3(0.38, 0.65, 0.32) + vec3(2.4, 0.0, 1.1)) - 0.5);
    float vein = smoothstep(0.042, 0.005, veinRaw) * smoothstep(0.15, 0.72, vMask.w + vMask.x * 0.5);
    float gillGlow = smoothstep(0.2, 0.32, vSpineT) * (1.0 - smoothstep(0.42, 0.52, vSpineT))
      * smoothstep(0.75, 0.98, sin(vLocalPos.z * 3.1)) * smoothstep(0.1, 0.5, 1.0 - abs(vLocalPos.y) * 0.25);
    float emberPulse = 0.65 + 0.35 * sin(uTime * (2.6 + uTelegraph * 9.0) - vSpineT * 9.5);
    vec3 emberCol = mix(vec3(0.95, 0.18, 0.08), vec3(1.0, 0.68, 0.22), 0.35 + uTelegraph * 0.55);
    col += emberCol * (vein * 1.15 + gillGlow * 0.9) * emberPulse * (0.48 + uTelegraph * 1.85);

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const magmaCoreFrag = /* glsl */ `
  precision highp float;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;

  ${GLSL_NOISE_3D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
    float lava = fbm3(vLocalPos * 1.45 + vec3(0.0, uTime * 0.9, -uTime * 1.6));
    float flare = 0.8 + uTelegraph * 1.85 + 0.25 * sin(uTime * (5.0 + uTelegraph * 14.0));
    vec3 cDark = vec3(0.78, 0.10, 0.04);
    vec3 cHot = vec3(1.0, 0.62, 0.14);
    vec3 cWhite = vec3(1.0, 0.94, 0.72);
    vec3 col = mix(cDark, cHot, smoothstep(0.28, 0.68, lava));
    col = mix(col, cWhite, smoothstep(0.68, 0.9, lava) * (0.45 + uTelegraph * 0.55));
    col *= flare;
    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const simpleLocalVert = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

function createBoneReaverRig() {
  const tracker = createResourceTracker();
  const root = new THREE.Group();
  root.name = 'AbyssalBoneReaver';
  const emissiveList = [];

  const uniforms = {
    uTime: { value: 0 },
    uSwimPhase: { value: 0 },
    uSwimAmp: { value: 0.65 },
    uBendYaw: { value: 0 },
    uTelegraph: { value: 0 },
    uHitFlash: { value: 0 },
    uStun: { value: 0 },
    uSunDir: { value: DEFAULT_SUN_DIR.clone() },
  };

  const skinMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: reaverSkinVert,
      fragmentShader: reaverSkinFrag,
      uniforms,
      side: THREE.FrontSide,
    })
  );

  const mawMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: simpleLocalVert,
      fragmentShader: magmaCoreFrag,
      uniforms,
      side: THREE.DoubleSide,
    })
  );

  const plateMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: reaverSkinVert,
      fragmentShader: reaverSkinFrag,
      uniforms,
      side: THREE.DoubleSide,
    })
  );

  const boneFangMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#c9b7a2',
      emissive: '#3a0c08',
      emissiveIntensity: 0.25,
      roughness: 0.42,
      metalness: 0.14,
    })
  );
  trackStandardEmissive(emissiveList, { material: boneFangMat }, '#3a0c08', 0.25);

  const eyeMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ff2b1c',
      emissive: '#ff1e12',
      emissiveIntensity: 2.6,
      roughness: 0.15,
    })
  );
  trackStandardEmissive(emissiveList, { material: eyeMat }, '#ff1e12', 2.6);

  const socketMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#110f14',
      roughness: 0.58,
      metalness: 0.22,
    })
  );

  // 1. Continuous lofted 46m serpentine armored predator hull (56x32 rings/segs)
  const hullGeo = tracker.geo(
    buildLoftedHull({
      zMin: REAVER_Z_MIN,
      zMax: REAVER_Z_MAX,
      rings: 56,
      segs: 32,
      halfWProfile: [
        [0.0, 0.85],
        [0.04, 2.55],
        [0.10, 4.15],
        [0.18, 4.55],
        [0.28, 3.85],
        [0.42, 3.05],
        [0.58, 2.25],
        [0.74, 1.48],
        [0.88, 0.88],
        [1.0, 0.36],
      ],
      topHProfile: [
        [0.0, 0.65],
        [0.05, 2.35],
        [0.12, 3.65],
        [0.20, 3.95],
        [0.32, 3.35],
        [0.46, 2.55],
        [0.62, 1.92],
        [0.78, 1.38],
        [0.92, 0.96],
        [1.0, 0.55],
      ],
      botDProfile: [
        [0.0, 0.55],
        [0.05, 1.95],
        [0.12, 2.95],
        [0.22, 3.15],
        [0.34, 2.62],
        [0.48, 1.98],
        [0.64, 1.42],
        [0.80, 0.98],
        [0.94, 0.66],
        [1.0, 0.38],
      ],
      centerYProfile: [
        [0.0, -0.35],
        [0.09, 0.12],
        [0.22, 0.36],
        [0.42, 0.18],
        [0.68, 0.02],
        [1.0, 0.0],
      ],
      sculptFn: (u, _theta, sinT, cosT, rx, ry, rz) => {
        const headZone = 1.0 - smoothstep(0.18, 0.32, u);
        if (headZone > 0.01) {
          // Flat armored reaper skull brow & flared predatory cheekbones
          if (cosT > 0.25) ry -= Math.pow(cosT, 2) * 0.42 * headZone;
          const cheek = Math.exp(-Math.pow((cosT - 0.1) / 0.32, 2));
          rx *= 1.0 + cheek * 0.18 * headZone;
          const brow = Math.exp(-Math.pow((cosT - 0.58) / 0.2, 2));
          ry += brow * 0.48 * headZone;
        }
        // Recess mouth cavity directly into nose tip
        if (u < 0.05) {
          const cav = (1.0 - u / 0.05) * (1.0 - smoothstep(0.45, 0.95, Math.abs(sinT)));
          rz += cav * 1.45;
        }
        // Crisp muscular dorsal ridge keel
        if (cosT > 0.55 && u > 0.14) {
          const ridge = Math.pow((cosT - 0.55) / 0.45, 1.9);
          ry += ridge * 0.52 * (1.0 - u * 0.35);
        }
        // Subtle lateral armored gill ribs
        if (u > 0.18 && u < 0.48 && Math.abs(sinT) > 0.6) {
          rx += Math.sign(sinT) * Math.sin(u * Math.PI * 16.0) * 0.18 * smoothstep(0.6, 0.9, Math.abs(sinT));
        }
        return [rx, ry, rz];
      },
      maskFn: (u, _theta, sinT, cosT) => {
        const headArmor = (1.0 - smoothstep(0.18, 0.34, u)) * smoothstep(0.05, 0.6, cosT);
        const dorsalKeel = smoothstep(0.18, 0.3, u) * smoothstep(0.65, 0.95, cosT);
        const belly = smoothstep(0.05, -0.5, cosT) * smoothstep(0.04, 0.12, u);
        const flankEmber = Math.exp(-Math.pow((cosT - 0.08) / 0.48, 2)) * (1.0 - smoothstep(0.85, 1.0, u));
        return [clamp(headArmor + dorsalKeel * 0.55, 0, 1), 0.0, belly, flankEmber];
      },
    })
  );
  const hullMesh = new THREE.Mesh(hullGeo, skinMat);
  hullMesh.name = 'ReaverHull';
  root.add(hullMesh);

  // 2. Glowing magma-ember maw cavity + curved inner fang ring
  const mawGroup = new THREE.Group();
  mawGroup.position.set(0, -0.35, -18.5);
  const mawCore = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(2.15, 20, 16)), mawMat);
  mawCore.scale.set(0.95, 0.82, 1.35);
  mawGroup.add(mawCore);

  const fangGeo = tracker.geo(
    buildCurvedTubeLoft({
      points: [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0.48, -0.22),
        new THREE.Vector3(0, 0.95, -0.02),
      ],
      segU: 8,
      segV: 6,
      radiusXFn: (u) => 0.2 * (1 - u * 0.88),
      radiusYFn: (u) => 0.14 * (1 - u * 0.88),
    })
  );
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const f = new THREE.Mesh(fangGeo, boneFangMat);
    f.position.set(Math.cos(ang) * 1.55, Math.sin(ang) * 1.25, -1.25);
    f.rotation.z = ang + Math.PI / 2;
    f.rotation.x = 0.35;
    mawGroup.add(f);
  }
  root.add(mawGroup);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.35, -21.2);
  root.add(mouthAnchor);

  // 3. 4 sweeping articulated curved Reaper mandible-horns around the maw
  const mandibles = [];
  const mandibleDefs = [
    // Upper left & right giant scythe mandibles
    { side: -1, row: 'upper', pivot: [-2.45, 0.72, -16.8], baseRot: [0.16, 0.12, 0.28], len: 10.6, flareYaw: -0.78, flarePitch: 0.42 },
    { side: 1, row: 'upper', pivot: [2.45, 0.72, -16.8], baseRot: [0.16, -0.12, -0.28], len: 10.6, flareYaw: 0.78, flarePitch: 0.42 },
    // Lower left & right grasping curved pincers
    { side: -1, row: 'lower', pivot: [-2.05, -1.45, -16.9], baseRot: [-0.22, 0.14, 0.18], len: 8.4, flareYaw: -0.62, flarePitch: -0.5 },
    { side: 1, row: 'lower', pivot: [2.05, -1.45, -16.9], baseRot: [-0.22, -0.14, -0.18], len: 8.4, flareYaw: 0.62, flarePitch: -0.5 },
  ];

  for (const def of mandibleDefs) {
    const pivot = new THREE.Group();
    pivot.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
    pivot.rotation.set(def.baseRot[0], def.baseRot[1], def.baseRot[2]);

    const s = def.side;
    const isUp = def.row === 'upper';
    const curvePts = [
      new THREE.Vector3(0, 0, 1.4),
      new THREE.Vector3(s * 2.25, isUp ? 1.35 : -1.05, -def.len * 0.26),
      new THREE.Vector3(s * 3.15, isUp ? 1.6 : -1.45, -def.len * 0.64),
      new THREE.Vector3(s * 0.85, isUp ? 0.45 : -0.55, -def.len),
    ];
    const mGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: curvePts,
        segU: 20,
        segV: 10,
        radiusXFn: (u) => (isUp ? 0.86 : 0.66) * (1.0 - Math.pow(u, 0.85) * 0.86),
        radiusYFn: (u) => (isUp ? 0.56 : 0.44) * (1.0 - Math.pow(u, 0.9) * 0.86),
        zMin: REAVER_Z_MIN,
        zLen: REAVER_LEN,
        maskFn: (u) => [0.9, 0.72 * (1 - u * 0.3), 0.0, smoothstep(0.15, 0.95, u)],
      })
    );
    const mesh = new THREE.Mesh(mGeo, skinMat);
    pivot.add(mesh);

    // Subtle bone-ember tip hook claw ridge
    const clawGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(s * 2.65, isUp ? 1.35 : -1.25, -def.len * 0.55),
          new THREE.Vector3(s * 1.45, isUp ? 0.72 : -0.78, -def.len * 0.86),
          new THREE.Vector3(s * 0.7, isUp ? 0.38 : -0.45, -def.len * 1.02),
        ],
        segU: 10,
        segV: 6,
        radiusXFn: (u) => 0.24 * (1 - u * 0.84),
        radiusYFn: (u) => 0.16 * (1 - u * 0.84),
      })
    );
    pivot.add(new THREE.Mesh(clawGeo, boneFangMat));

    root.add(pivot);
    mandibles.push({ pivot, def });
  }

  // 4. 6 recessed glowing crimson eyes (3 pairs along armored brow)
  const eyePairs = [
    { pos: [3.2, 1.55, -14.8], r: 0.44 },
    { pos: [3.85, 0.92, -13.1], r: 0.32 },
    { pos: [4.18, 0.38, -11.5], r: 0.24 },
  ];
  const socketBaseGeo = tracker.geo(new THREE.TorusGeometry(1.16, 0.34, 8, 16));
  const irisBaseGeo = tracker.geo(new THREE.SphereGeometry(1.0, 12, 10));
  const pupilMat = tracker.mat(new THREE.MeshBasicMaterial({ color: '#0b0305' }));
  for (const side of [-1, 1]) {
    for (const e of eyePairs) {
      const g = new THREE.Group();
      g.position.set(side * e.pos[0], e.pos[1], e.pos[2]);
      g.lookAt(side * 12, e.pos[1] - 0.1, e.pos[2] - 7.5);
      const sock = new THREE.Mesh(socketBaseGeo, socketMat);
      sock.scale.setScalar(e.r);
      g.add(sock);
      const iris = new THREE.Mesh(irisBaseGeo, eyeMat);
      iris.scale.set(e.r * 1.02, e.r * 0.72, e.r * 0.52);
      g.add(iris);
      const slit = new THREE.Mesh(irisBaseGeo, pupilMat);
      slit.scale.set(e.r * 0.22, e.r * 0.65, e.r * 0.26);
      slit.position.z = e.r * 0.36;
      g.add(slit);
      root.add(g);
    }
  }

  // 5. Jagged dorsal spine blades (11 GPU-skinned blades locked to spine wave)
  for (let i = 0; i < 11; i++) {
    const f = i / 10;
    const z = -12.0 + f * 33.5;
    const u = (z - REAVER_Z_MIN) / REAVER_LEN;
    const h = (3.4 - f * 1.65) * (0.78 + Math.sin(f * Math.PI) * 0.42);
    const yBase = sampleProfile(
      [
        [0.0, 0.5],
        [0.2, 3.65],
        [0.5, 2.3],
        [0.8, 1.2],
        [1.0, 0.5],
      ],
      u
    );
    const sGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(0, yBase - 0.7, z - 0.5),
          new THREE.Vector3(0, yBase + h * 0.55, z + 0.85),
          new THREE.Vector3(0, yBase + h, z + 2.45),
        ],
        segU: 10,
        segV: 8,
        radiusXFn: (t) => 0.16 * (1 - t * 0.82),
        radiusYFn: (t) => (1.05 - f * 0.35) * (1 - t * 0.82),
        zMin: REAVER_Z_MIN,
        zLen: REAVER_LEN,
        maskFn: (t) => [0.95, 0.6 * t, 0.0, t],
      })
    );
    root.add(new THREE.Mesh(sGeo, skinMat));
  }

  // 6. Crescent predator tail flukes + armored pectoral fins
  const vFluke = new THREE.Mesh(
    tracker.geo(
      buildVerticalFluke({
        zRoot: 22.8,
        heightSpan: 8.6,
        upperRatio: 1.12,
        lowerRatio: 0.78,
        sweepBack: 5.8,
        baseChord: 4.1,
        maxThick: 0.52,
        zMin: REAVER_Z_MIN,
        zLen: REAVER_LEN,
      })
    ),
    skinMat
  );
  root.add(vFluke);

  for (const side of [-1, 1]) {
    const hFluke = new THREE.Mesh(
      tracker.geo(
        buildCurvedTubeLoft({
          points: [
            new THREE.Vector3(side * 0.4, -0.1, 22.8),
            new THREE.Vector3(side * 2.8, -0.45, 24.4),
            new THREE.Vector3(side * 5.2, -0.8, 26.8),
          ],
          segU: 12,
          segV: 8,
          radiusXFn: (t) => 0.28 * (1 - t * 0.82),
          radiusYFn: (t) => 1.5 * (1 - t * 0.78),
          zMin: REAVER_Z_MIN,
          zLen: REAVER_LEN,
        })
      ),
      skinMat
    );
    root.add(hFluke);

    // Swept armored pectoral scythe fins
    const pecGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(side * 3.0, -0.8, -8.5),
          new THREE.Vector3(side * 7.8, -1.9, -4.2),
          new THREE.Vector3(side * 12.2, -2.8, 1.5),
        ],
        segU: 16,
        segV: 10,
        radiusXFn: (t) => 0.34 * (1 - t * 0.84),
        radiusYFn: (t) => 2.55 * (1 - t * 0.74),
        zMin: REAVER_Z_MIN,
        zLen: REAVER_LEN,
        maskFn: (t) => [0.75 * (1 - t * 0.4), 0.15, 0.2 * (1 - t), t],
      })
    );
    root.add(new THREE.Mesh(pecGeo, skinMat));
  }

  // 7. 4 visible dorsal/flank Armor Plate meshes (hide progressively as armorRatio drops 1 -> 0)
  const armorPlates = [];
  const plateConfigs = [
    { x: 0, y: 2.35, z: -10.0, sx: 4.55, sy: 2.45, sz: 6.2, side: 0 }, // 0: forward dorsal crown shield
    { x: -3.2, y: 0.75, z: -3.6, sx: 2.5, sy: 2.6, sz: 6.6, side: -1 }, // 1: port flank shoulder carapace
    { x: 3.2, y: 0.75, z: -3.6, sx: 2.5, sy: 2.6, sz: 6.6, side: 1 }, // 2: starboard flank shoulder carapace
    { x: 0, y: 2.05, z: 3.2, sx: 3.55, sy: 1.95, sz: 7.4, side: 0 }, // 3: mid-dorsal saddle carapace
  ];

  for (const pc of plateConfigs) {
    const segU = 10;
    const segV = 10;
    const pos = [];
    const uv = [];
    const spT = [];
    const msk = [];
    const idx = [];
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const lz = (u - 0.5) * pc.sz;
      const z = pc.z + lz;
      const taperZ = 1.0 - Math.pow((u - 0.5) * 2.0, 4.0) * 0.35;
      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV;
        let x, y;
        if (pc.side === 0) {
          const ang = (v - 0.5) * Math.PI * 0.78;
          x = Math.sin(ang) * pc.sx * taperZ;
          y = pc.y + Math.cos(ang) * pc.sy * 0.76 - 0.25 + (1.0 - Math.abs(v - 0.5) * 2.0) * 0.35;
        } else {
          const ang = (v - 0.5) * Math.PI * 0.72;
          x = pc.x + pc.side * Math.cos(ang) * pc.sx * 0.65 * taperZ;
          y = pc.y + Math.sin(ang) * pc.sy * 0.92;
        }
        // Subtle bevel flare at armor edges
        const edgeRim = smoothstep(0.32, 0.5, Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)));
        pos.push(x + pc.side * edgeRim * 0.14, y + (pc.side === 0 ? edgeRim * 0.16 : 0), z);
        uv.push(u, v);
        spT.push(clamp((z - REAVER_Z_MIN) / REAVER_LEN, 0, 1));
        msk.push(1.0, 0.92, 0.0, 0.5 + edgeRim * 0.5);
      }
    }
    for (let iu = 0; iu < segU; iu++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = iu * (segV + 1) + iv;
        const b = a + segV + 1;
        const c = b + 1;
        const d = a + 1;
        idx.push(a, b, d, b, c, d);
      }
    }
    const pGeo = tracker.geo(new THREE.BufferGeometry());
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    pGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    pGeo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spT, 1));
    pGeo.setAttribute('aMask', new THREE.Float32BufferAttribute(msk, 4));
    pGeo.setIndex(idx);
    pGeo.computeVertexNormals();
    const plate = new THREE.Mesh(pGeo, plateMat);
    root.add(plate);
    armorPlates.push(plate);
  }

  let swimPhase = Math.random() * Math.PI * 2;
  let smoothBend = 0;
  let smoothFlare = 0;
  let smoothStun = 0;

  return {
    root,
    type: ENEMY_TYPES.BONE_REAVER,
    isBoss: true,
    hitRadius: 15,
    updateVisuals(dt, time, state = {}) {
      const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
      const speed = state.speed ?? 20;
      const turnRate = state.turnRate ?? 0;
      const telegraph = clamp(state.telegraph ?? 0, 0, 1);
      const stunned = !!state.stunned;
      const hitFlash = clamp(state.hitFlash ?? 0, 0, 1);
      const armorRatio = clamp(state.armorRatio ?? 1, 0, 1);

      smoothStun += ((stunned ? 1 : 0) - smoothStun) * (1 - Math.exp(-safeDt * 7.5));
      smoothFlare += (telegraph - smoothFlare) * (1 - Math.exp(-safeDt * 9.0));
      smoothBend += (clamp(turnRate * 0.55, -1, 1) - smoothBend) * (1 - Math.exp(-safeDt * 5.0));

      const freq = stunned ? 1.15 : 2.1 + speed * 0.048 + telegraph * 1.4;
      swimPhase += safeDt * freq;

      uniforms.uTime.value = time;
      uniforms.uSwimPhase.value = swimPhase;
      uniforms.uSwimAmp.value = stunned ? 0.22 : clamp(0.42 + speed * 0.012 + telegraph * 0.28, 0.35, 1.05);
      uniforms.uBendYaw.value = smoothBend;
      uniforms.uTelegraph.value = telegraph;
      uniforms.uHitFlash.value = hitFlash;
      uniforms.uStun.value = smoothStun;
      readSunDir(uniforms.uSunDir.value, state.sunDir);

      // Articulated mandibles flare wide open during telegraph, droop weakly when stunned
      const idleTwitch = Math.sin(time * 2.8) * 0.05;
      const tremor = telegraph > 0.1 ? Math.sin(time * 38.0) * 0.055 * telegraph : 0;
      for (const { pivot, def } of mandibles) {
        const s = def.side;
        const flare = smoothFlare;
        pivot.rotation.y = def.baseRot[1] + def.flareYaw * flare + tremor * s;
        pivot.rotation.x = def.baseRot[0] + def.flarePitch * flare - smoothStun * 0.32 + idleTwitch;
        pivot.rotation.z = def.baseRot[2] + (s * -0.18 * smoothStun);
      }

      mawGroup.scale.set(
        0.95 + smoothFlare * 0.42,
        0.82 + smoothFlare * 0.58,
        1.0 + smoothFlare * 0.28
      );

      // Eye intensity flares white-crimson during telegraph
      updateTrackedEmissives(emissiveList, time, hitFlash, smoothStun);
      eyeMat.emissiveIntensity += telegraph * 3.8 * (1.0 - smoothStun * 0.7);

      // Progressively hide 4 armor plates as armorRatio drops 1.0 -> 0.0
      const visiblePlates = Math.ceil(armorRatio * armorPlates.length);
      for (let i = 0; i < armorPlates.length; i++) {
        armorPlates[i].visible = i < visiblePlates;
      }
    },
    getMouthOrTurretWorldPos(outVec = new THREE.Vector3()) {
      mouthAnchor.updateWorldMatrix(true, false);
      return mouthAnchor.getWorldPosition(outVec);
    },
    dispose() {
      tracker.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 2. TEMPEST SKY-WYRM (Boss Winged Storm-Dragon Leviathan, 48m)
// ---------------------------------------------------------------------------

const WYRM_Z_MIN = -20.0;
const WYRM_Z_MAX = 28.0;
const WYRM_LEN = WYRM_Z_MAX - WYRM_Z_MIN;

const WYRM_SPINE_GLSL = /* glsl */ `
  uniform float uSwimPhase;
  uniform float uSwimAmp;
  uniform float uBendYaw;
  uniform float uStun;

  vec3 deformWyrm(vec3 p, float t) {
    float swayT = max(0.0, t - 0.14);
    float waveMask = pow(max(swayT, 0.0001), 1.25);
    float waveY = sin(uSwimPhase - t * 5.6) * uSwimAmp * waveMask * 3.1;
    float swayX = cos(uSwimPhase * 0.65 - t * 4.2) * uSwimAmp * waveMask * 1.35;
    float turnCurve = uBendYaw * swayT * swayT * 11.2;
    float droopY = -uStun * pow(max(swayT, 0.0001), 1.2) * 2.4;
    float dyaw = uBendYaw * swayT * 0.72;
    return vec3(p.x * cos(dyaw) + swayX + turnCurve, p.y + waveY + droopY, p.z);
  }
`;

const wyrmRibbonVert = /* glsl */ `
  attribute float aSpineT;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;

  ${WYRM_SPINE_GLSL}

  void main() {
    vUv = uv;
    vec3 p = deformWyrm(position, aSpineT);

    vec3 pFwd = deformWyrm(position + vec3(0.0, 0.0, 0.35), clamp(aSpineT + 0.0073, 0.0, 1.0));
    float dx = (pFwd.x - p.x) / 0.35;
    float dy = (pFwd.y - p.y) / 0.35;
    vec3 n = normal;
    n.z -= n.x * dx * 0.85 + n.y * dy * 0.85;
    n = normalize(n);

    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const wyrmSkinVert = /* glsl */ `
  attribute float aSpineT;
  attribute vec4 aMask;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  ${WYRM_SPINE_GLSL}

  void main() {
    vMask = aMask;
    vSpineT = aSpineT;
    vec3 p = deformWyrm(position, aSpineT);

    vec3 pFwd = deformWyrm(position + vec3(0.0, 0.0, 0.38), clamp(aSpineT + 0.0079, 0.0, 1.0));
    float dx = (pFwd.x - p.x) / 0.38;
    float dy = (pFwd.y - p.y) / 0.38;
    vec3 n = normal;
    n.z -= n.x * dx * 0.85 + n.y * dy * 0.85;
    n = normalize(n);

    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const wyrmSkinFrag = /* glsl */ `
  precision highp float;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;
  uniform vec3 uSunDir;

  ${GLSL_NOISE_3D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 baseN = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);

    // Subtle diamond draconic scale lattice + storm-worn bump
    vec3 pTex = vLocalPos * 0.65;
    float n0 = fbm3(pTex * 1.6);
    float scaleWave = sin(vLocalPos.z * 3.8 + sin(vLocalPos.x * 2.8) * 1.6) * sin(vLocalPos.y * 4.2 + vLocalPos.z * 1.9);
    float scaleMask = smoothstep(-0.2, 0.85, scaleWave) * (1.0 - vMask.x * 0.55);
    vec3 N = normalize(baseN + vec3(n0 - 0.5, scaleMask * 0.28, (n0 - 0.5) * 0.8) * 0.26);

    vec3 stormIndigo = vec3(0.08, 0.14, 0.26);
    vec3 cobaltTeal = vec3(0.14, 0.34, 0.48);
    vec3 platinumBelly = vec3(0.64, 0.72, 0.80);
    vec3 hornBone = vec3(0.76, 0.74, 0.66);

    vec3 albedo = mix(stormIndigo, cobaltTeal, scaleMask * 0.7 + smoothstep(0.3, 0.75, n0) * 0.3);
    albedo = mix(albedo, platinumBelly, clamp(vMask.z * 0.92, 0.0, 1.0));
    albedo = mix(albedo, hornBone, clamp(vMask.x * 0.88 + vMask.y * 0.75, 0.0, 0.95));

    float wrap = max((dot(N, L) + 0.45) / 1.45, 0.0);
    float hemi = N.y * 0.5 + 0.5;
    vec3 ambient = mix(vec3(0.09, 0.16, 0.28), vec3(0.45, 0.62, 0.74), hemi);
    vec3 col = albedo * (ambient + vec3(1.0, 0.95, 0.86) * wrap * 1.05);

    vec3 H = normalize(V + L);
    float spec = pow(max(dot(N, H), 0.0001), 68.0) * 0.68;
    float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 2.8);
    vec3 rimCol = mix(vec3(0.35, 0.88, 1.0), vec3(1.0, 0.78, 0.28), 0.25 + uTelegraph * 0.65);
    col += vec3(1.0, 0.95, 0.88) * spec + rimCol * fres * (0.48 + uTelegraph * 0.55);

    // Racing crackling electric amber-cyan leyline arcs
    float arcRaw = abs(fbm3(vLocalPos * vec3(0.42, 0.58, 0.36) + vec3(0.0, uTime * 0.8, -uTime * (2.2 + uTelegraph * 4.5))) - 0.5);
    float bolt = smoothstep(0.048, 0.004, arcRaw) * smoothstep(0.15, 0.75, vMask.w + vMask.y * 0.8);
    vec3 arcCol = mix(vec3(0.24, 0.92, 1.0), vec3(1.0, 0.78, 0.30), 0.3 + 0.5 * sin(uTime * 8.0 - vSpineT * 10.0));
    col += arcCol * bolt * (0.85 + uTelegraph * 2.85);

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const stormWingVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  uniform float uTime;
  uniform float uFlapAmp;
  uniform float uTelegraph;
  void main() {
    vUv = uv;
    vec3 p = position;
    float trail = smoothstep(0.18, 1.0, uv.y);
    float span = smoothstep(0.08, 1.0, uv.x);
    p.y += sin(uTime * (4.8 + uTelegraph * 6.0) + span * 4.6 + uv.y * 2.1) * 0.35 * trail * span * (0.45 + uFlapAmp);
    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const stormWingFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;
  uniform vec3 uSunDir;

  ${GLSL_NOISE_2D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);

    float leadSpar = 1.0 - smoothstep(0.05, 0.24, vUv.y);
    float fingerRib = pow(max(sin((vUv.x * 11.0 - vUv.y * 2.4) * 3.14159) * 0.5 + 0.5, 0.0001), 10.0) * (1.0 - leadSpar * 0.5);

    vec3 darkSpar = vec3(0.11, 0.17, 0.30);
    vec3 membraneBase = mix(vec3(0.12, 0.28, 0.44), vec3(0.24, 0.48, 0.62), vUv.x * 0.7 + vUv.y * 0.3);
    vec3 albedo = mix(membraneBase, darkSpar, clamp(leadSpar * 0.8 + fingerRib * 0.55, 0.0, 0.92));

    float wrap = max((dot(N, L) + 0.48) / 1.48, 0.0);
    float sss = pow(max(dot(V, -L), 0.0001), 2.1) * (1.0 - leadSpar * 0.7);
    float fres = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.8);
    vec3 col = albedo * (vec3(0.14, 0.26, 0.40) + vec3(1.0, 0.94, 0.82) * wrap * 0.95);
    col += vec3(0.38, 0.86, 1.0) * (sss * 0.7 + fres * 0.35);

    // Crackling electric amber-cyan lightning veins across translucent membrane
    float flow = uTime * (1.8 + uTelegraph * 6.5);
    float v1 = abs(fbm2(vec2(vUv.x * 8.5 - flow * 0.45, vUv.y * 6.0)) - 0.5);
    float v2 = abs(fbm2(vec2(vUv.x * 14.0 - flow * 0.8, vUv.y * 10.5 + 4.1)) - 0.5);
    float veinA = smoothstep(0.038 + uTelegraph * 0.025, 0.003, v1);
    float veinB = smoothstep(0.030 + uTelegraph * 0.022, 0.002, v2);
    float flicker = 0.72 + 0.28 * sin(uTime * (9.0 + uTelegraph * 22.0) + vUv.x * 12.0);
    vec3 cyanArc = vec3(0.24, 0.94, 1.0);
    vec3 amberArc = vec3(1.0, 0.74, 0.22);
    vec3 arcMix = mix(cyanArc, amberArc, smoothstep(0.25, 0.8, v2 * 12.0 + uTelegraph * 0.45));
    float arcStrength = (veinA * 0.95 + veinB * 1.15 + fingerRib * 0.28) * flicker * (0.65 + uTelegraph * 2.85);
    col += arcMix * arcStrength;

    // Brighten membrane translucency edge glow during storm telegraph
    float edgeGlow = smoothstep(0.76, 1.0, vUv.y) * (0.35 + uTelegraph * 1.35);
    col += mix(cyanArc, amberArc, 0.5) * edgeGlow;

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    float alpha = mix(0.95, 0.66, smoothstep(0.22, 0.92, vUv.y) * smoothstep(0.14, 0.95, vUv.x));
    alpha = clamp(alpha + arcStrength * 0.14, 0.0, 0.98);
    gl_FragColor = vec4(col, alpha);
  }
`;

function createSkyWyrmRig() {
  const tracker = createResourceTracker();
  const root = new THREE.Group();
  root.name = 'TempestSkyWyrm';
  const emissiveList = [];

  const uniforms = {
    uTime: { value: 0 },
    uSwimPhase: { value: 0 },
    uSwimAmp: { value: 0.55 },
    uBendYaw: { value: 0 },
    uFlapAmp: { value: 0.55 },
    uTelegraph: { value: 0 },
    uHitFlash: { value: 0 },
    uStun: { value: 0 },
    uSunDir: { value: DEFAULT_SUN_DIR.clone() },
  };

  const skinMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: wyrmSkinVert,
      fragmentShader: wyrmSkinFrag,
      uniforms,
      side: THREE.FrontSide,
    })
  );

  const wingMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: stormWingVert,
      fragmentShader: stormWingFrag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
    })
  );

  const ribbonMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: wyrmRibbonVert,
      fragmentShader: stormWingFrag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
    })
  );

  const hornGlowMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ffd26b',
      emissive: '#3fe8ff',
      emissiveIntensity: 1.9,
      roughness: 0.22,
      metalness: 0.2,
    })
  );
  trackStandardEmissive(emissiveList, { material: hornGlowMat }, '#3fe8ff', 1.9);

  const eyeMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ffe27c',
      emissive: '#ffaa28',
      emissiveIntensity: 2.8,
      roughness: 0.14,
    })
  );
  trackStandardEmissive(emissiveList, { material: eyeMat }, '#ffaa28', 2.8);

  const mawMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#88f8ff',
      emissive: '#42dcff',
      emissiveIntensity: 1.8,
      roughness: 0.18,
    })
  );
  trackStandardEmissive(emissiveList, { material: mawMat }, '#42dcff', 1.8);

  // 1. Continuous 48m sinuous sky-leviathan lofted hull (56x30)
  const hullGeo = tracker.geo(
    buildLoftedHull({
      zMin: WYRM_Z_MIN,
      zMax: WYRM_Z_MAX,
      rings: 56,
      segs: 30,
      halfWProfile: [
        [0.0, 0.45],
        [0.05, 1.85],
        [0.12, 3.05],
        [0.20, 3.45],
        [0.30, 3.15],
        [0.44, 2.55],
        [0.60, 1.82],
        [0.76, 1.15],
        [0.90, 0.62],
        [1.0, 0.24],
      ],
      topHProfile: [
        [0.0, 0.42],
        [0.06, 1.65],
        [0.14, 2.85],
        [0.24, 3.15],
        [0.36, 2.65],
        [0.52, 2.02],
        [0.68, 1.42],
        [0.84, 0.92],
        [1.0, 0.34],
      ],
      botDProfile: [
        [0.0, 0.34],
        [0.06, 1.35],
        [0.14, 2.35],
        [0.25, 2.72],
        [0.38, 2.28],
        [0.54, 1.62],
        [0.70, 1.08],
        [0.85, 0.68],
        [1.0, 0.26],
      ],
      centerYProfile: [
        [0.0, 0.85],
        [0.1, 0.55],
        [0.24, 0.35],
        [0.5, 0.12],
        [0.8, 0.0],
        [1.0, 0.0],
      ],
      sculptFn: (u, _theta, sinT, cosT, rx, ry, rz) => {
        // Swept draconic sternal keel & brow crests
        if (u > 0.16 && u < 0.44 && cosT < -0.45) {
          ry -= Math.pow(-cosT - 0.45, 1.8) * 0.65 * Math.sin(((u - 0.16) / 0.28) * Math.PI);
        }
        if (u < 0.18 && cosT > 0.5) {
          ry += Math.pow(cosT, 2.2) * 0.48 * (1.0 - u / 0.18);
        }
        if (cosT > 0.68 && u > 0.15) {
          ry += Math.pow((cosT - 0.68) / 0.32, 2.0) * 0.42;
        }
        return [rx, ry, rz];
      },
      maskFn: (u, _theta, _sinT, cosT) => {
        const crown = (1.0 - smoothstep(0.14, 0.26, u)) * smoothstep(0.25, 0.72, cosT);
        const belly = smoothstep(0.1, -0.5, cosT);
        const leyline = Math.exp(-Math.pow((cosT - 0.18) / 0.42, 2));
        return [crown, smoothstep(0.0, 0.12, 0.12 - u), belly, leyline];
      },
    })
  );
  root.add(new THREE.Mesh(hullGeo, skinMat));

  // 2. Crowned lightning horns (6 sweeping fulgurite horns)
  const hornDefs = [
    // Primary swept lightning crown antlers
    { side: 1, pts: [[1.3, 2.25, -14.8], [3.2, 4.8, -11.2], [5.8, 6.9, -6.5], [4.6, 8.8, -3.6]], rx: 0.65, ry: 0.42, tipGlow: true },
    { side: -1, pts: [[-1.3, 2.25, -14.8], [-3.2, 4.8, -11.2], [-5.8, 6.9, -6.5], [-4.6, 8.8, -3.6]], rx: 0.65, ry: 0.42, tipGlow: true },
    // Mid lateral storm horns
    { side: 1, pts: [[2.15, 1.45, -13.6], [4.6, 2.55, -10.5], [6.4, 3.1, -6.8]], rx: 0.44, ry: 0.3, tipGlow: false },
    { side: -1, pts: [[-2.15, 1.45, -13.6], [-4.6, 2.55, -10.5], [-6.4, 3.1, -6.8]], rx: 0.44, ry: 0.3, tipGlow: false },
    // Forward nasal lightning spear & cheek tusks
    { side: 1, pts: [[1.4, 0.15, -16.8], [2.4, -0.35, -18.8], [2.8, 0.25, -20.8]], rx: 0.28, ry: 0.2, tipGlow: true },
    { side: -1, pts: [[-1.4, 0.15, -16.8], [-2.4, -0.35, -18.8], [-2.8, 0.25, -20.8]], rx: 0.28, ry: 0.2, tipGlow: true },
  ];
  for (const h of hornDefs) {
    const hGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: h.pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
        segU: 16,
        segV: 8,
        radiusXFn: (u) => h.rx * (1 - u * 0.85),
        radiusYFn: (u) => h.ry * (1 - u * 0.85),
        zMin: WYRM_Z_MIN,
        zLen: WYRM_LEN,
        maskFn: (u) => [1.0, 0.85, 0.0, 0.4 + u * 0.6],
      })
    );
    root.add(new THREE.Mesh(hGeo, skinMat));
    if (h.tipGlow) {
      const lastPt = h.pts[h.pts.length - 1];
      const tipOrb = new THREE.Mesh(tracker.geo(new THREE.OctahedronGeometry(0.42, 1)), hornGlowMat);
      tipOrb.position.set(lastPt[0], lastPt[1], lastPt[2]);
      tipOrb.scale.set(0.65, 1.35, 0.65);
      root.add(tipOrb);
    }
  }

  // Draconic storm maw & lower hinged jaw
  const lowerJaw = new THREE.Group();
  lowerJaw.position.set(0, -0.2, -14.8);
  const jawGeo = tracker.geo(
    buildCurvedTubeLoft({
      points: [
        new THREE.Vector3(0, -0.3, 0.4),
        new THREE.Vector3(0, -0.55, -2.5),
        new THREE.Vector3(0, -0.25, -4.8),
      ],
      segU: 10,
      segV: 10,
      radiusXFn: (u) => 1.75 * (1 - u * 0.68),
      radiusYFn: (u) => 0.65 * (1 - u * 0.62),
      zMin: WYRM_Z_MIN,
      zLen: WYRM_LEN,
      maskFn: () => [0.85, 0.35, 0.25, 0.65],
    })
  );
  lowerJaw.add(new THREE.Mesh(jawGeo, skinMat));
  root.add(lowerJaw);

  const mawCore = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(1.45, 14, 12)), mawMat);
  mawCore.position.set(0, 0.15, -17.4);
  mawCore.scale.set(0.95, 0.65, 1.3);
  root.add(mawCore);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, 0.15, -20.2);
  root.add(mouthAnchor);

  // 4 glowing storm-amber eyes
  const eyeGeo = tracker.geo(new THREE.SphereGeometry(0.32, 12, 10));
  for (const side of [-1, 1]) {
    for (const [ex, ey, ez, s] of [
      [2.15, 1.25, -15.4, 1.0],
      [2.65, 0.85, -14.1, 0.68],
    ]) {
      const eMesh = new THREE.Mesh(eyeGeo, eyeMat);
      eMesh.position.set(side * ex, ey, ez);
      eMesh.scale.set(s * 0.72, s * 0.85, s * 1.15);
      root.add(eMesh);
    }
  }

  // 3. 4 large swept airfoil storm-membrane wings (front pair + secondary rear pair)
  const buildWingAssembly = ({ spanEnd, rootChord, sweepBack, archHeight, segSpan = 26 }) => {
    const grp = new THREE.Group();
    // Structural sculpted leading wing-arm bone spar
    const sparGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(-0.8, 0.15, 0),
          new THREE.Vector3(spanEnd * 0.34, archHeight * 0.95, sweepBack * 0.22 - 0.6),
          new THREE.Vector3(spanEnd * 0.72, archHeight * 0.85, sweepBack * 0.62),
          new THREE.Vector3(spanEnd, archHeight * 0.1, sweepBack),
        ],
        segU: 20,
        segV: 8,
        radiusXFn: (u) => 0.56 * (1 - u * 0.82),
        radiusYFn: (u) => 0.42 * (1 - u * 0.82),
        zMin: WYRM_Z_MIN,
        zLen: WYRM_LEN,
        maskFn: (u) => [0.95, 0.5, 0.0, u],
      })
    );
    grp.add(new THREE.Mesh(sparGeo, skinMat));

    // DoubleSide translucent storm-membrane airfoil with scalloped trailing fingers
    const memGeo = tracker.geo(
      buildSweptMembraneWing({
        spanStart: -0.6,
        spanEnd,
        segSpan,
        segChord: 14,
        sweepFn: (u) => Math.pow(u, 1.38) * sweepBack - Math.sin(u * Math.PI * 0.92) * 1.55,
        chordFn: (u) => rootChord * (1.0 - Math.pow(u, 1.35) * 0.78) + 0.75,
        archFn: (u) => Math.sin(u * Math.PI * 0.78) * archHeight - Math.pow(u, 2.0) * 0.85,
        scallopFn: (u) => Math.sin(u * Math.PI * 5.0) * 1.25 * smoothstep(0.18, 0.85, u),
        camberFn: (u, v) => Math.sin(v * Math.PI) * 0.78 * (1 - u * 0.6),
      })
    );
    const memMesh = new THREE.Mesh(memGeo, wingMat);
    grp.add(memMesh);
    return grp;
  };

  const frontLeftPivot = new THREE.Group();
  const frontRightPivot = new THREE.Group();
  frontLeftPivot.position.set(-1.55, 1.15, -5.8);
  frontRightPivot.position.set(1.55, 1.15, -5.8);
  const fwLeft = buildWingAssembly({ spanEnd: 24.5, rootChord: 10.6, sweepBack: 11.4, archHeight: 2.3, segSpan: 28 });
  fwLeft.scale.set(-1, 1, 1);
  frontLeftPivot.add(fwLeft);
  frontRightPivot.add(buildWingAssembly({ spanEnd: 24.5, rootChord: 10.6, sweepBack: 11.4, archHeight: 2.3, segSpan: 28 }));
  root.add(frontLeftPivot, frontRightPivot);

  const rearLeftPivot = new THREE.Group();
  const rearRightPivot = new THREE.Group();
  rearLeftPivot.position.set(-1.25, 0.35, 6.2);
  rearRightPivot.position.set(1.25, 0.35, 6.2);
  const rwLeft = buildWingAssembly({ spanEnd: 13.8, rootChord: 6.4, sweepBack: 8.6, archHeight: 0.9, segSpan: 20 });
  rwLeft.scale.set(-1, 1, 1);
  rearLeftPivot.add(rwLeft);
  rearRightPivot.add(buildWingAssembly({ spanEnd: 13.8, rootChord: 6.4, sweepBack: 8.6, archHeight: 0.9, segSpan: 20 }));
  root.add(rearLeftPivot, rearRightPivot);

  // 4. Flowing ribbon tail fins synced to GPU spine wave
  for (const side of [-1, 1]) {
    const rPos = [];
    const rUv = [];
    const rSpT = [];
    const rIdx = [];
    const segU = 18;
    const segV = 4;
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const z = 19.2 + u * 13.5;
      const width = Math.sin(Math.pow(u, 0.65) * Math.PI) * 3.8 + 0.18;
      const xRoot = side * (0.25 + u * 2.2);
      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV;
        rPos.push(xRoot + side * v * width, Math.sin(u * Math.PI * 2.2) * 0.45 * v, z);
        rUv.push(u, v);
        rSpT.push(clamp((z - WYRM_Z_MIN) / WYRM_LEN, 0, 1));
      }
    }
    for (let iu = 0; iu < segU; iu++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = iu * (segV + 1) + iv;
        const b = a + segV + 1;
        const c = b + 1;
        const d = a + 1;
        rIdx.push(a, d, b, d, c, b);
      }
    }
    const rGeo = tracker.geo(new THREE.BufferGeometry());
    rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
    rGeo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(rSpT, 1));
    rGeo.setIndex(rIdx);
    rGeo.computeVertexNormals();
    root.add(new THREE.Mesh(rGeo, ribbonMat));
  }

  // 5. Dorsal lightning spines + 4 hideable fulgurite armor collar plates
  for (let i = 0; i < 10; i++) {
    const f = i / 9;
    const z = -11.5 + f * 32.0;
    const h = 2.8 * (1 - f * 0.45) * (0.8 + Math.sin(f * Math.PI) * 0.35);
    const spGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(0, 1.35 * (1 - f * 0.45), z - 0.3),
          new THREE.Vector3(0, 1.35 * (1 - f * 0.45) + h * 0.55, z + 0.7),
          new THREE.Vector3(0, 1.35 * (1 - f * 0.45) + h, z + 2.1),
        ],
        segU: 8,
        segV: 6,
        radiusXFn: (t) => 0.14 * (1 - t * 0.8),
        radiusYFn: (t) => 0.62 * (1 - t * 0.82),
        zMin: WYRM_Z_MIN,
        zLen: WYRM_LEN,
      })
    );
    root.add(new THREE.Mesh(spGeo, skinMat));
  }

  const armorPlates = [];
  const wyrmPlateDefs = [
    { z: -9.8, rx: 3.1, ry: 2.35, arc: Math.PI * 0.68 },
    { z: -5.4, rx: 3.5, ry: 2.65, arc: Math.PI * 0.62 },
    { z: -0.6, rx: 3.35, ry: 2.45, arc: Math.PI * 0.6 },
    { z: 4.5, rx: 2.9, ry: 2.15, arc: Math.PI * 0.58 },
  ];
  for (const pd of wyrmPlateDefs) {
    const pGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: Array.from({ length: 7 }, (_, idx) => {
          const a = ((idx / 6) - 0.5) * pd.arc;
          return new THREE.Vector3(Math.sin(a) * pd.rx, Math.cos(a) * pd.ry + 0.45, pd.z);
        }),
        segU: 10,
        segV: 6,
        radiusXFn: () => 0.95,
        radiusYFn: () => 0.28,
        zMin: WYRM_Z_MIN,
        zLen: WYRM_LEN,
        maskFn: () => [1.0, 0.95, 0.0, 1.0],
      })
    );
    const mesh = new THREE.Mesh(pGeo, skinMat);
    root.add(mesh);
    armorPlates.push(mesh);
  }

  let flapPhase = Math.random() * Math.PI * 2;
  let swimPhase = Math.random() * Math.PI * 2;
  let smoothBend = 0;
  let smoothStun = 0;
  let smoothTele = 0;

  return {
    root,
    type: ENEMY_TYPES.SKY_WYRM,
    isBoss: true,
    hitRadius: 16,
    updateVisuals(dt, time, state = {}) {
      const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
      const speed = state.speed ?? 20;
      const turnRate = state.turnRate ?? 0;
      const telegraph = clamp(state.telegraph ?? 0, 0, 1);
      const stunned = !!state.stunned;
      const hitFlash = clamp(state.hitFlash ?? 0, 0, 1);
      const armorRatio = clamp(state.armorRatio ?? 1, 0, 1);

      smoothStun += ((stunned ? 1 : 0) - smoothStun) * (1 - Math.exp(-safeDt * 7.0));
      smoothTele += (telegraph - smoothTele) * (1 - Math.exp(-safeDt * 8.5));
      smoothBend += (clamp(turnRate * 0.55, -1, 1) - smoothBend) * (1 - Math.exp(-safeDt * 4.8));

      const flapSpeed = stunned ? 1.1 : 2.35 + speed * 0.04 + telegraph * 2.2;
      flapPhase += safeDt * flapSpeed;
      swimPhase += safeDt * (stunned ? 0.95 : 1.9 + speed * 0.032);

      const flapAmp = stunned ? 0.09 : 0.34 + telegraph * 0.16;
      const frontAngle = Math.sin(flapPhase) * flapAmp - smoothStun * 0.34 + smoothTele * 0.2;
      const rearAngle = Math.sin(flapPhase - 0.85) * flapAmp * 0.88 - smoothStun * 0.26;
      const sweep = -0.14 - smoothTele * 0.26;

      frontLeftPivot.rotation.set(0, sweep, -frontAngle);
      frontRightPivot.rotation.set(0, -sweep, frontAngle);
      rearLeftPivot.rotation.set(0, sweep * 0.7, -rearAngle);
      rearRightPivot.rotation.set(0, -sweep * 0.7, rearAngle);

      // Jaw opens wide emitting crackling storm glow during telegraph
      lowerJaw.rotation.x = smoothTele * 0.58 + smoothStun * 0.22;
      mawCore.scale.set(
        0.95 + smoothTele * 0.55,
        0.65 + smoothTele * 0.72,
        1.3 + smoothTele * 0.38
      );

      uniforms.uTime.value = time;
      uniforms.uSwimPhase.value = swimPhase;
      uniforms.uSwimAmp.value = stunned ? 0.22 : 0.52 + telegraph * 0.25;
      uniforms.uBendYaw.value = smoothBend;
      uniforms.uFlapAmp.value = flapAmp * 2.2;
      uniforms.uTelegraph.value = telegraph;
      uniforms.uHitFlash.value = hitFlash;
      uniforms.uStun.value = smoothStun;
      readSunDir(uniforms.uSunDir.value, state.sunDir);

      updateTrackedEmissives(emissiveList, time, hitFlash, smoothStun);
      const calm = 1.0 - smoothStun * 0.7;
      eyeMat.emissiveIntensity += telegraph * 3.8 * calm;
      hornGlowMat.emissiveIntensity += (telegraph * 4.2 + Math.sin(time * 12.0) * 0.35) * calm;
      mawMat.emissiveIntensity += telegraph * 4.5 * calm;

      const visiblePlates = Math.ceil(armorRatio * armorPlates.length);
      for (let i = 0; i < armorPlates.length; i++) {
        armorPlates[i].visible = i < visiblePlates;
      }
    },
    getMouthOrTurretWorldPos(outVec = new THREE.Vector3()) {
      mouthAnchor.updateWorldMatrix(true, false);
      return mouthAnchor.getWorldPosition(outVec);
    },
    dispose() {
      tracker.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 3. IRONCLAD HARPOON DREDGER (Poacher Trimaran Vessel)
// ---------------------------------------------------------------------------

const ironHullVert = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ironHullFrag = /* glsl */ `
  precision highp float;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uHitFlash;
  uniform float uStun;
  uniform float uAlert;
  uniform vec3 uSunDir;

  ${GLSL_NOISE_3D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);

    float grime = fbm3(vLocalPos * vec3(0.75, 1.1, 0.45));
    float seam = smoothstep(0.92, 0.99, sin(vLocalPos.z * 2.1)) * 0.35 + smoothstep(0.93, 0.99, sin(vLocalPos.y * 3.4)) * 0.25;
    float rustMask = smoothstep(0.56, 0.82, grime) * smoothstep(1.2, -0.4, vLocalPos.y);

    vec3 darkIron = vec3(0.11, 0.135, 0.165);
    vec3 gunmetal = vec3(0.20, 0.24, 0.28);
    vec3 rust = vec3(0.32, 0.15, 0.08);
    vec3 hazardStripe = vec3(0.74, 0.44, 0.10);

    vec3 albedo = mix(darkIron, gunmetal, smoothstep(0.25, 0.72, grime) * 0.85);
    albedo *= (1.0 - seam * 0.55);
    albedo = mix(albedo, rust, rustMask * 0.72);
    // Subtle industrial amber prow chevron marking
    float stripeZone = smoothstep(-7.6, -7.2, vLocalPos.z) * (1.0 - smoothstep(-5.8, -5.4, vLocalPos.z)) * smoothstep(0.3, 0.75, abs(vLocalPos.x) * 0.35);
    albedo = mix(albedo, hazardStripe, stripeZone * 0.65);

    float wrap = max((dot(N, L) + 0.36) / 1.36, 0.0);
    float hemi = N.y * 0.5 + 0.5;
    vec3 ambient = mix(vec3(0.08, 0.14, 0.20), vec3(0.42, 0.54, 0.62), hemi);
    vec3 col = albedo * (ambient + vec3(1.0, 0.93, 0.82) * wrap * 1.05);

    vec3 H = normalize(V + L);
    float spec = pow(max(dot(N, H), 0.0001), 46.0) * (0.72 - rustMask * 0.42);
    float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.0);
    col += vec3(0.95, 0.92, 0.86) * spec + vec3(0.55, 0.72, 0.82) * fres * 0.38;

    // Warm furnace bounce glow along aft flanks
    float aftBounce = smoothstep(2.0, 7.8, vLocalPos.z) * smoothstep(2.2, 0.0, vLocalPos.y);
    col += vec3(1.0, 0.44, 0.10) * aftBounce * 0.12 * (0.85 + 0.15 * sin(uTime * 6.0));
    col += vec3(1.0, 0.22, 0.14) * uAlert * fres * 0.25;

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const searchlightVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const searchlightFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  uniform float uTime;
  uniform float uAlert;
  uniform float uStun;
  uniform float uHitFlash;

  ${GLSL_NOISE_2D}

  void main() {
    // vUv.y: 0 at bow lamp emitter -> 1 at 32m far end
    float distFade = pow(max(1.0 - vUv.y, 0.0001), 1.65) * smoothstep(0.0, 0.06, vUv.y);
    float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float softEdge = pow(max(ndv, 0.0001), 1.45);
    float mist = 0.76 + 0.24 * fbm2(vec2(vUv.x * 10.0 + uTime * 0.35, vUv.y * 5.0 - uTime * 1.4));
    float lockPulse = 1.0 + uAlert * 0.45 * sin(uTime * 16.0 - vUv.y * 14.0);

    vec3 amber = vec3(1.0, 0.667, 0.267);   // #ffaa44
    vec3 crimson = vec3(1.0, 0.231, 0.188); // #ff3b30
    vec3 stunTint = vec3(0.35, 0.92, 1.0);
    vec3 col = mix(amber, crimson, clamp(uAlert, 0.0, 1.0));
    col = mix(col, stunTint, uStun * 0.55);
    col = mix(col, vec3(1.0, 0.92, 0.75), uHitFlash * 0.5);

    float stunFlicker = uStun > 0.05 ? (0.35 + 0.65 * step(0.35, sin(uTime * 29.0))) : 1.0;
    float alpha = distFade * softEdge * mist * lockPulse * stunFlicker * (0.34 + uAlert * 0.22);
    gl_FragColor = vec4(col * (1.25 + uAlert * 0.65), clamp(alpha, 0.0, 0.72));
  }
`;

function createHarpoonSkiffRig() {
  const tracker = createResourceTracker();
  const root = new THREE.Group();
  root.name = 'IroncladHarpoonSkiff';
  const hullGroup = new THREE.Group();
  root.add(hullGroup);
  const emissiveList = [];

  const uniforms = {
    uTime: { value: 0 },
    uHitFlash: { value: 0 },
    uStun: { value: 0 },
    uAlert: { value: 0 },
    uSunDir: { value: DEFAULT_SUN_DIR.clone() },
  };

  const ironMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: ironHullVert,
      fragmentShader: ironHullFrag,
      uniforms,
      side: THREE.FrontSide,
    })
  );

  const furnaceMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ff9630',
      emissive: '#ff6f14',
      emissiveIntensity: 2.3,
      roughness: 0.28,
    })
  );
  trackStandardEmissive(emissiveList, { material: furnaceMat }, '#ff6f14', 2.3);

  const bridgeGlassMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ffbe66',
      emissive: '#ff8a24',
      emissiveIntensity: 1.5,
      roughness: 0.14,
      metalness: 0.65,
    })
  );
  trackStandardEmissive(emissiveList, { material: bridgeGlassMat }, '#ff8a24', 1.5);

  const steelMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#46515e',
      emissive: '#100c08',
      emissiveIntensity: 0.1,
      roughness: 0.34,
      metalness: 0.85,
    })
  );
  trackStandardEmissive(emissiveList, { material: steelMat }, '#100c08', 0.1);

  const lockTipMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ffaa44',
      emissive: '#ff8822',
      emissiveIntensity: 1.8,
      roughness: 0.2,
    })
  );

  // 1. Stealth tumblehome center hull (faceted angular warship silhouette)
  // Build clean 8-point symmetric stealth hull cross-sections
  const makeHullStation = (z, topW, chineW, botW, deckY, chineY, keelY) => ({
    z,
    pts: [
      [topW * 0.5, deckY],
      [topW, deckY - 0.18],
      [chineW, chineY],
      [botW, keelY + 0.15],
      [-botW, keelY + 0.15],
      [-chineW, chineY],
      [-topW, deckY - 0.18],
      [-topW * 0.5, deckY],
    ],
  });
  const mainHullGeo = tracker.geo(
    buildFacetedHull([
      makeHullStation(-9.5, 0.14, 0.24, 0.08, 1.05, 0.15, -0.95),
      makeHullStation(-6.6, 1.05, 1.75, 0.55, 1.58, 0.28, -1.15),
      makeHullStation(-2.2, 1.92, 2.55, 1.15, 1.82, 0.22, -1.25),
      makeHullStation(3.6, 1.98, 2.48, 1.22, 1.92, 0.22, -1.2),
      makeHullStation(8.4, 1.52, 1.85, 0.85, 1.55, 0.25, -0.78),
    ])
  );
  hullGroup.add(new THREE.Mesh(mainHullGeo, ironMat));

  // Raised angular stealth bridge superstructure
  const bridgeGeo = tracker.geo(
    buildFacetedHull([
      makeHullStation(0.1, 0.85, 1.25, 1.35, 3.65, 2.55, 1.7),
      makeHullStation(2.1, 1.12, 1.52, 1.62, 4.1, 2.95, 1.75),
      makeHullStation(5.4, 1.02, 1.42, 1.52, 3.72, 2.6, 1.75),
    ])
  );
  hullGroup.add(new THREE.Mesh(bridgeGeo, ironMat));

  // Sloped glowing amber bridge slit visor
  const visorGeo = tracker.geo(
    buildFacetedHull([
      makeHullStation(-0.08, 0.72, 0.96, 0.92, 3.38, 3.05, 2.92),
      makeHullStation(0.45, 0.9, 1.15, 1.1, 3.45, 3.12, 2.98),
    ])
  );
  hullGroup.add(new THREE.Mesh(visorGeo, bridgeGlassMat));

  // 2. Twin outrigger wave-piercing stealth pontoons + swept hydrofoil cross-wings
  for (const side of [-1, 1]) {
    const px = side * 5.65;
    const makePontoonStation = (z, w, dY, kY) => ({
      z,
      pts: [
        [px + w * 0.4, dY],
        [px + w * 0.9, dY - 0.25],
        [px + w, (dY + kY) * 0.48],
        [px + w * 0.45, kY],
        [px - w * 0.45, kY],
        [px - w, (dY + kY) * 0.48],
        [px - w * 0.9, dY - 0.25],
        [px - w * 0.4, dY],
      ],
    });
    const pontGeo = tracker.geo(
      buildFacetedHull([
        makePontoonStation(-7.2, 0.12, 0.78, -0.65),
        makePontoonStation(-4.2, 0.75, 1.18, -0.82),
        makePontoonStation(1.5, 0.95, 1.24, -0.86),
        makePontoonStation(6.4, 0.68, 0.98, -0.62),
      ])
    );
    hullGroup.add(new THREE.Mesh(pontGeo, ironMat));

    // Swept arched hydrofoil cross-wing connecting center hull to pontoon
    const wingCurve = [
      new THREE.Vector3(side * 1.4, 1.15, 0.4),
      new THREE.Vector3(side * 3.55, 1.68, 1.05),
      new THREE.Vector3(side * 5.6, 0.88, 1.75),
    ];
    const strutGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: wingCurve,
        segU: 12,
        segV: 6,
        radiusXFn: () => 0.34,
        radiusYFn: () => 1.95,
      })
    );
    hullGroup.add(new THREE.Mesh(strutGeo, ironMat));

    // Submerged foil blade keel beneath pontoon
    const foilGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(px, -0.78, -0.8),
          new THREE.Vector3(px - side * 1.35, -1.55, -0.2),
          new THREE.Vector3(px - side * 3.1, -1.78, 0.5),
        ],
        segU: 10,
        segV: 6,
        radiusXFn: () => 0.14,
        radiusYFn: () => 0.78,
      })
    );
    hullGroup.add(new THREE.Mesh(foilGeo, steelMat));

    // Angled rear exhaust funnel stacks + glowing amber furnace vents
    const stackCurve = [
      new THREE.Vector3(side * 1.18, 2.35, 5.2),
      new THREE.Vector3(side * 1.42, 4.35, 6.25),
      new THREE.Vector3(side * 1.52, 5.1, 6.9),
    ];
    hullGroup.add(
      new THREE.Mesh(
        tracker.geo(
          buildCurvedTubeLoft({
            points: stackCurve,
            segU: 6,
            segV: 6,
            radiusXFn: (u) => 0.48 - u * 0.08,
            radiusYFn: (u) => 0.62 - u * 0.12,
          })
        ),
        ironMat
      )
    );
    const ventCap = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.32, 0.36, 0.25, 6)), furnaceMat);
    ventCap.position.set(side * 1.5, 5.02, 6.82);
    ventCap.rotation.x = 0.42;
    hullGroup.add(ventCap);

    // Side hull amber furnace grate vents
    for (let k = 0; k < 3; k++) {
      const vent = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.26, 0.26, 0.2, 6)), furnaceMat);
      vent.position.set(side * 1.98, 1.05, 2.8 + k * 1.45);
      vent.rotation.z = Math.PI / 2;
      vent.scale.set(0.65, 1.0, 1.55);
      hullGroup.add(vent);
    }

    // Hydrojet stern thruster nozzles
    const jet = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.38, 0.48, 0.65, 8)), furnaceMat);
    jet.position.set(side * 0.92, -0.15, 8.55);
    jet.rotation.x = Math.PI / 2;
    hullGroup.add(jet);
  }

  // 3. Deck-mounted rotating Harpoon Launcher Turret
  const turretYaw = new THREE.Group();
  turretYaw.position.set(0, 1.88, -2.6);
  const turretRing = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(1.15, 1.38, 0.55, 8)), steelMat);
  turretYaw.add(turretRing);

  const turretPitch = new THREE.Group();
  turretPitch.position.set(0, 0.58, 0);
  const housing = new THREE.Mesh(
    tracker.geo(
      buildFacetedHull([
        { z: -0.95, pts: [[0.55, 0.42], [0.75, 0.05], [0.65, -0.4], [-0.65, -0.4], [-0.75, 0.05], [-0.55, 0.42]] },
        { z: 1.05, pts: [[0.65, 0.55], [0.85, 0.05], [0.72, -0.42], [-0.72, -0.42], [-0.85, 0.05], [-0.65, 0.55]] },
      ])
    ),
    ironMat
  );
  turretPitch.add(housing);

  // Twin magnetic launcher rails
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.11, 0.14, 3.8, 6)), steelMat);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(side * 0.34, 0.1, -2.15);
    turretPitch.add(rail);
  }

  // Loaded barbed harpoon spear tipped with lock-on beacon
  const spear = new THREE.Mesh(tracker.geo(new THREE.ConeGeometry(0.22, 1.35, 4)), lockTipMat);
  spear.rotation.x = -Math.PI / 2;
  spear.position.set(0, 0.1, -4.15);
  turretPitch.add(spear);

  const turretTipAnchor = new THREE.Object3D();
  turretTipAnchor.position.set(0, 0.1, -4.75);
  turretPitch.add(turretTipAnchor);

  turretYaw.add(turretPitch);
  hullGroup.add(turretYaw);

  // 4. 32m additive translucent Searchlight Cone projecting straight forward (-Z)
  const searchlightLen = 32.0;
  const coneGeo = tracker.geo(new THREE.CylinderGeometry(0.32, 7.2, searchlightLen, 26, 8, true));
  // Default CylinderGeometry top (radius 0.32) is +Y, bottom (7.2) is -Y.
  // Rotate so top apex sits at z=0 and wide mouth extends to z=-32.
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, -searchlightLen * 0.5);
  const searchlightMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: searchlightVert,
      fragmentShader: searchlightFrag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  // Flip UV.y so 0 is at apex (z=0) and 1 is at far end (z=-32)
  const slUv = coneGeo.attributes.uv;
  for (let i = 0; i < slUv.count; i++) {
    slUv.setY(i, 1.0 - slUv.getY(i));
  }
  const searchlightMesh = new THREE.Mesh(coneGeo, searchlightMat);
  searchlightMesh.position.set(0, 3.62, -0.55);
  searchlightMesh.rotation.x = -0.06;
  hullGroup.add(searchlightMesh);

  // Bow lamp lens orb
  const lampLens = new THREE.Mesh(tracker.geo(new THREE.SphereGeometry(0.36, 10, 8)), lockTipMat);
  lampLens.position.set(0, 3.62, -0.55);
  hullGroup.add(lampLens);

  let smoothAlert = 0;
  let smoothStun = 0;
  let smoothRoll = 0;
  const _amber = new THREE.Color('#ffaa44');
  const _crimson = new THREE.Color('#ff3b30');

  return {
    root,
    type: ENEMY_TYPES.HARPOON_SKIFF,
    isBoss: false,
    hitRadius: 8.5,
    updateVisuals(dt, time, state = {}) {
      const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
      const speed = state.speed ?? 14;
      const turnRate = state.turnRate ?? 0;
      const telegraph = clamp(state.telegraph ?? 0, 0, 1);
      const stunned = !!state.stunned;
      const hitFlash = clamp(state.hitFlash ?? 0, 0, 1);
      const alert = clamp(Math.max(state.searchlightAlert ?? 0, telegraph), 0, 1);

      smoothAlert += (alert - smoothAlert) * (1 - Math.exp(-safeDt * 8.0));
      smoothStun += ((stunned ? 1 : 0) - smoothStun) * (1 - Math.exp(-safeDt * 6.5));
      smoothRoll += (clamp(-turnRate * 0.25, -0.26, 0.26) - smoothRoll) * (1 - Math.exp(-safeDt * 5.0));

      uniforms.uTime.value = time;
      uniforms.uHitFlash.value = hitFlash;
      uniforms.uStun.value = smoothStun;
      uniforms.uAlert.value = smoothAlert;
      readSunDir(uniforms.uSunDir.value, state.sunDir);

      // Buoyant hydrofoil chop & list when stunned
      hullGroup.position.y = Math.sin(time * 2.1) * 0.18 - smoothStun * 0.55;
      hullGroup.rotation.z = Math.sin(time * 1.45) * 0.04 + smoothRoll + smoothStun * 0.22;
      hullGroup.rotation.x = clamp(speed * 0.004, 0, 0.09) + Math.cos(time * 1.8) * 0.025;

      // Turret tracks tightly during lock-on, sweeps leisurely when patrolling
      const sweepYaw = (1.0 - smoothAlert) * Math.sin(time * 0.85) * 0.42 * (1.0 - smoothStun * 0.75);
      turretYaw.rotation.y = sweepYaw + Math.sin(time * 28.0) * 0.015 * smoothAlert;
      turretPitch.rotation.x = -0.05 + smoothAlert * 0.08 - smoothStun * 0.24;
      searchlightMesh.rotation.y = sweepYaw * 0.65;

      // Shift tip beacon color amber -> crimson
      lockTipMat.color.copy(_amber).lerp(_crimson, smoothAlert);
      lockTipMat.emissive.copy(_amber).lerp(_crimson, smoothAlert);
      lockTipMat.emissiveIntensity = 1.6 + smoothAlert * 2.8 + hitFlash * 2.5;

      furnaceMat.emissiveIntensity = (1.8 + speed * 0.04 + Math.sin(time * 9.0) * 0.22) * (1.0 - smoothStun * 0.55);
      updateTrackedEmissives(emissiveList, time, hitFlash, smoothStun);
    },
    getMouthOrTurretWorldPos(outVec = new THREE.Vector3()) {
      turretTipAnchor.updateWorldMatrix(true, false);
      return turretTipAnchor.getWorldPosition(outVec);
    },
    dispose() {
      tracker.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 4. GALE-RAPTOR (Swarming Aerial Hunter, ~9.5m wingspan)
// ---------------------------------------------------------------------------

const raptorSkinVert = /* glsl */ `
  attribute float aSpineT;
  attribute vec4 aMask;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vSpineT;
  uniform float uSwimPhase;
  uniform float uStun;
  void main() {
    vSpineT = aSpineT;
    vec3 p = position;
    float tailW = pow(max(aSpineT, 0.0001), 1.45);
    p.y += sin(uSwimPhase - aSpineT * 4.5) * 0.26 * tailW - uStun * tailW * 0.45;
    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const raptorSkinFrag = /* glsl */ `
  precision highp float;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vSpineT;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;
  uniform vec3 uSunDir;

  ${GLSL_NOISE_3D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);

    float tex = fbm3(vLocalPos * 1.6);
    vec3 slate = vec3(0.11, 0.14, 0.21);
    vec3 rustWing = vec3(0.46, 0.16, 0.12);
    vec3 belly = vec3(0.62, 0.56, 0.48);

    float topMask = smoothstep(-0.2, 0.55, N.y);
    vec3 albedo = mix(belly, mix(slate, rustWing, smoothstep(0.35, 0.72, tex)), topMask);

    float wrap = max((dot(N, L) + 0.45) / 1.45, 0.0);
    vec3 ambient = mix(vec3(0.12, 0.20, 0.28), vec3(0.48, 0.62, 0.70), N.y * 0.5 + 0.5);
    vec3 col = albedo * (ambient + vec3(1.0, 0.94, 0.82) * wrap * 1.05);

    vec3 H = normalize(V + L);
    float spec = pow(max(dot(N, H), 0.0001), 54.0) * 0.58;
    float fres = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 2.8);
    col += vec3(1.0, 0.9, 0.76) * spec + vec3(1.0, 0.58, 0.24) * fres * (0.28 + uTelegraph * 0.6);

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const raptorWingVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  uniform float uTime;
  uniform float uFlapAmp;
  void main() {
    vUv = uv;
    vec3 p = position;
    p.y += sin(uTime * 11.0 + uv.x * 5.0) * 0.12 * smoothstep(0.25, 1.0, uv.y) * uv.x * (0.4 + uFlapAmp);
    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const raptorWingFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;
  uniform vec3 uSunDir;

  ${GLSL_NOISE_2D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);

    float lead = 1.0 - smoothstep(0.06, 0.26, vUv.y);
    float rays = pow(max(sin((vUv.x * 9.0 - vUv.y * 1.8) * 3.14159) * 0.5 + 0.5, 0.0001), 7.0);
    float mottle = fbm2(vUv * 8.0);

    vec3 baseCol = mix(vec3(0.16, 0.19, 0.26), vec3(0.58, 0.20, 0.12), smoothstep(0.25, 0.85, vUv.x + mottle * 0.25));
    baseCol = mix(baseCol, vec3(0.10, 0.12, 0.18), lead * 0.85);
    float sss = pow(max(dot(V, -L), 0.0001), 2.0) * (1.0 - lead * 0.7);
    float wrap = max((dot(N, L) + 0.45) / 1.45, 0.0);

    vec3 col = baseCol * (vec3(0.14, 0.22, 0.30) + vec3(1.0, 0.92, 0.80) * wrap * 1.0);
    col += vec3(1.0, 0.52, 0.22) * (sss * 0.65 + rays * 0.24 * (0.6 + uTelegraph * 1.8));
    // Glowing razor leading-edge wind shear stripe
    float edgeGlow = smoothstep(0.14, 0.0, vUv.y) * smoothstep(0.1, 0.9, vUv.x);
    col += vec3(1.0, 0.68, 0.26) * edgeGlow * (0.38 + uTelegraph * 1.65);

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    float alpha = mix(0.96, 0.76, smoothstep(0.3, 0.95, vUv.y) * smoothstep(0.2, 0.95, vUv.x));
    gl_FragColor = vec4(col, alpha);
  }
`;

function createSkyRaptorRig() {
  const tracker = createResourceTracker();
  const root = new THREE.Group();
  root.name = 'GaleRaptor';
  const emissiveList = [];

  const uniforms = {
    uTime: { value: 0 },
    uSwimPhase: { value: 0 },
    uFlapAmp: { value: 0.7 },
    uTelegraph: { value: 0 },
    uHitFlash: { value: 0 },
    uStun: { value: 0 },
    uSunDir: { value: DEFAULT_SUN_DIR.clone() },
  };

  const skinMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: raptorSkinVert,
      fragmentShader: raptorSkinFrag,
      uniforms,
      side: THREE.FrontSide,
    })
  );

  const wingMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: raptorWingVert,
      fragmentShader: raptorWingFrag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
    })
  );

  const eyeMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ffbe44',
      emissive: '#ff961c',
      emissiveIntensity: 2.8,
      roughness: 0.14,
    })
  );
  trackStandardEmissive(emissiveList, { material: eyeMat }, '#ff961c', 2.8);

  const stingerMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#ff6e3a',
      emissive: '#ff3b1c',
      emissiveIntensity: 1.5,
      roughness: 0.24,
      metalness: 0.3,
    })
  );
  trackStandardEmissive(emissiveList, { material: stingerMat }, '#ff3b1c', 1.5);

  // 1. Sleek sculpted sky-manta/ikran predator torso (nose -3.9 .. tail +2.6)
  const hullGeo = tracker.geo(
    buildLoftedHull({
      zMin: -3.9,
      zMax: 2.6,
      rings: 28,
      segs: 18,
      halfWProfile: [
        [0.0, 0.04],
        [0.08, 0.36],
        [0.24, 0.96],
        [0.44, 1.05],
        [0.68, 0.62],
        [0.88, 0.28],
        [1.0, 0.12],
      ],
      topHProfile: [
        [0.0, 0.04],
        [0.10, 0.38],
        [0.26, 0.72],
        [0.48, 0.68],
        [0.74, 0.38],
        [1.0, 0.12],
      ],
      botDProfile: [
        [0.0, 0.04],
        [0.12, 0.28],
        [0.32, 0.56],
        [0.54, 0.48],
        [0.78, 0.26],
        [1.0, 0.1],
      ],
      centerYProfile: [
        [0.0, -0.1],
        [0.16, 0.12],
        [0.4, 0.08],
        [1.0, 0.0],
      ],
      sculptFn: (u, _t, _sinT, cosT, rx, ry, rz) => {
        if (cosT > 0.55) {
          ry += Math.pow((cosT - 0.55) / 0.45, 2) * 0.26 * (1 - u * 0.5);
        }
        return [rx, ry, rz];
      },
    })
  );
  root.add(new THREE.Mesh(hullGeo, skinMat));

  // Swept cranial crest blade
  const crestGeo = tracker.geo(
    buildCurvedTubeLoft({
      points: [
        new THREE.Vector3(0, 0.22, -3.1),
        new THREE.Vector3(0, 0.98, -1.65),
        new THREE.Vector3(0, 0.72, -0.35),
      ],
      segU: 10,
      segV: 6,
      radiusXFn: (u) => 0.08 * (1 - u * 0.65),
      radiusYFn: (u) => 0.36 * Math.sin(u * Math.PI * 0.85 + 0.2),
      zMin: -3.9,
      zLen: 6.5,
    })
  );
  root.add(new THREE.Mesh(crestGeo, skinMat));

  // 2. Razor-winged flapping custom shader wings (~9.2m total wingspan!)
  const makeRaptorWing = () => {
    const grp = new THREE.Group();
    const sparGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(-0.2, 0.05, -0.35),
          new THREE.Vector3(1.55, 0.36, -0.9),
          new THREE.Vector3(3.0, 0.2, -0.05),
          new THREE.Vector3(4.05, -0.16, 1.3),
        ],
        segU: 12,
        segV: 6,
        radiusXFn: (u) => 0.16 * (1 - u * 0.78),
        radiusYFn: (u) => 0.11 * (1 - u * 0.78),
        zMin: -3.9,
        zLen: 6.5,
      })
    );
    grp.add(new THREE.Mesh(sparGeo, skinMat));

    const memGeo = tracker.geo(
      buildSweptMembraneWing({
        spanStart: -0.15,
        spanEnd: 4.05,
        segSpan: 18,
        segChord: 10,
        sweepFn: (u) => Math.pow(u, 1.45) * 1.95 - Math.sin(u * Math.PI * 0.88) * 0.86,
        chordFn: (u) => 2.65 * (1 - Math.pow(u, 1.32) * 0.8) + 0.22,
        archFn: (u) => Math.sin(u * Math.PI * 0.82) * 0.38 - u * 0.16,
        scallopFn: (u) => Math.sin(u * Math.PI * 4.0) * 0.3 * smoothstep(0.2, 0.9, u),
        camberFn: (u, v) => Math.sin(v * Math.PI) * 0.2 * (1 - u * 0.5),
      })
    );
    grp.add(new THREE.Mesh(memGeo, wingMat));
    return grp;
  };

  const leftWingPivot = new THREE.Group();
  const rightWingPivot = new THREE.Group();
  leftWingPivot.position.set(-0.55, 0.12, -0.4);
  rightWingPivot.position.set(0.55, 0.12, -0.4);
  const lw = makeRaptorWing();
  lw.scale.set(-1, 1, 1);
  leftWingPivot.add(lw);
  rightWingPivot.add(makeRaptorWing());
  root.add(leftWingPivot, rightWingPivot);

  // 3. Glowing amber eyes
  const eyeGeo = tracker.geo(new THREE.SphereGeometry(0.14, 10, 8));
  for (const side of [-1, 1]) {
    const e = new THREE.Mesh(eyeGeo, eyeMat);
    e.position.set(side * 0.48, 0.22, -2.55);
    e.scale.set(0.7, 0.82, 1.2);
    root.add(e);
  }

  // 4. Twin barbed tail stingers
  const tailPivots = [];
  for (const side of [-1, 1]) {
    const tp = new THREE.Group();
    tp.position.set(side * 0.24, 0.0, 2.15);
    const tailGeo = tracker.geo(
      buildCurvedTubeLoft({
        points: [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(side * 0.55, 0.05, 1.35),
          new THREE.Vector3(side * 1.15, 0.18, 2.65),
        ],
        segU: 10,
        segV: 6,
        radiusXFn: (u) => 0.11 * (1 - u * 0.55),
        radiusYFn: (u) => 0.09 * (1 - u * 0.55),
        zMin: -3.9,
        zLen: 6.5,
      })
    );
    tp.add(new THREE.Mesh(tailGeo, skinMat));

    const barb = new THREE.Mesh(tracker.geo(new THREE.ConeGeometry(0.16, 0.95, 4)), stingerMat);
    barb.rotation.x = Math.PI / 2;
    barb.rotation.z = side * 0.25;
    barb.position.set(side * 1.25, 0.2, 3.05);
    tp.add(barb);

    root.add(tp);
    tailPivots.push({ tp, side });
  }

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, 0.02, -3.95);
  root.add(mouthAnchor);

  let flapPhase = Math.random() * Math.PI * 2;
  let smoothStun = 0;

  return {
    root,
    type: ENEMY_TYPES.SKY_RAPTOR,
    isBoss: false,
    hitRadius: 4.5,
    updateVisuals(dt, time, state = {}) {
      const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
      const speed = state.speed ?? 24;
      const telegraph = clamp(state.telegraph ?? 0, 0, 1);
      const stunned = !!state.stunned;
      const hitFlash = clamp(state.hitFlash ?? 0, 0, 1);

      smoothStun += ((stunned ? 1 : 0) - smoothStun) * (1 - Math.exp(-safeDt * 8.0));
      const flapSpeed = stunned ? 2.4 : 6.2 + speed * 0.14 + telegraph * 3.5;
      flapPhase += safeDt * flapSpeed;

      const flapAmp = stunned ? 0.18 : 0.48 * (1 - telegraph * 0.35);
      const ang = Math.sin(flapPhase) * flapAmp - smoothStun * 0.42;
      const sweep = -0.08 - telegraph * 0.32;

      leftWingPivot.rotation.set(0, sweep, -ang);
      rightWingPivot.rotation.set(0, -sweep, ang);

      for (const { tp, side } of tailPivots) {
        tp.rotation.y = Math.sin(flapPhase * 0.5 + side * 0.8) * 0.18;
        tp.rotation.x = Math.cos(flapPhase * 0.8) * 0.14 - smoothStun * 0.32;
      }

      uniforms.uTime.value = time;
      uniforms.uSwimPhase.value = flapPhase;
      uniforms.uFlapAmp.value = flapAmp * 1.4;
      uniforms.uTelegraph.value = telegraph;
      uniforms.uHitFlash.value = hitFlash;
      uniforms.uStun.value = smoothStun;
      readSunDir(uniforms.uSunDir.value, state.sunDir);

      updateTrackedEmissives(emissiveList, time, hitFlash, smoothStun);
      const calm = 1.0 - smoothStun * 0.7;
      eyeMat.emissiveIntensity += telegraph * 3.2 * calm;
      stingerMat.emissiveIntensity += telegraph * 2.8 * calm;
    },
    getMouthOrTurretWorldPos(outVec = new THREE.Vector3()) {
      mouthAnchor.updateWorldMatrix(true, false);
      return mouthAnchor.getWorldPosition(outVec);
    },
    dispose() {
      tracker.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 5. PHANTOM MAW-EEL (Translucent Cyan-Violet Deep Ribbon Hunter, 18m)
// ---------------------------------------------------------------------------

const EEL_Z_MIN = -7.2;
const EEL_Z_MAX = 10.8;
const EEL_LEN = EEL_Z_MAX - EEL_Z_MIN;

const EEL_SLITHER_GLSL = /* glsl */ `
  uniform float uSwimPhase;
  uniform float uSwimAmp;
  uniform float uBendYaw;
  uniform float uStun;

  vec3 deformEel(vec3 p, float t) {
    float swayT = max(0.0, t - 0.14);
    float wMask = pow(max(swayT, 0.0001), 1.08);
    float slither = sin(uSwimPhase - t * 8.4) * uSwimAmp * wMask * 2.1;
    float swayY = cos(uSwimPhase * 0.5 - t * 4.5) * uSwimAmp * wMask * 0.32;
    float turn = uBendYaw * swayT * swayT * 4.2;
    float droop = -uStun * pow(max(swayT, 0.0001), 1.2) * 1.1;
    return vec3(p.x + slither + turn, p.y + swayY + droop, p.z);
  }
`;

const eelVert = /* glsl */ `
  attribute float aSpineT;
  attribute vec4 aMask;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  ${EEL_SLITHER_GLSL}

  void main() {
    vMask = aMask;
    vSpineT = aSpineT;
    vec3 p = deformEel(position, aSpineT);

    vec3 pFwd = deformEel(position + vec3(0.0, 0.0, 0.2), clamp(aSpineT + 0.011, 0.0, 1.0));
    float dx = (pFwd.x - p.x) / 0.2;
    vec3 n = normal;
    n.z -= n.x * dx * 0.9;
    n = normalize(n);

    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const eelSkinFrag = /* glsl */ `
  precision highp float;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;

  ${GLSL_NOISE_3D}
  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
    float ndv = abs(dot(N, V));
    float fres = pow(max(1.0 - ndv, 0.0001), 2.1);

    float flow = fbm3(vLocalPos * vec3(0.85, 0.95, 0.52) + vec3(0.0, 0.0, -uTime * 1.4));
    vec3 deepViolet = vec3(0.18, 0.08, 0.42);
    vec3 ghostCyan = vec3(0.14, 0.92, 1.0);
    vec3 pulseMagenta = vec3(0.76, 0.28, 1.0);

    vec3 col = mix(deepViolet, ghostCyan * 0.85, fres * 0.85 + flow * 0.3);
    col = mix(col, pulseMagenta, smoothstep(0.55, 0.88, flow) * 0.45 + vMask.x * 0.3);
    // Ghostly bioluminescent edge halo & pulsing spine waves
    float wave = 0.65 + 0.35 * sin(uTime * 4.2 - vSpineT * 12.0);
    col += mix(ghostCyan, pulseMagenta, uTelegraph * 0.65) * (fres * 1.15 + vMask.w * 0.35) * wave * (0.85 + uTelegraph * 1.65);

    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    // Translucent outer mantle revealing glowing internal spine cores!
    float alpha = clamp(0.28 + fres * 0.62 + vMask.x * 0.22 + uHitFlash * 0.4, 0.22, 0.92);
    gl_FragColor = vec4(col, alpha);
  }
`;

const eelCoreFrag = /* glsl */ `
  precision highp float;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vSpineT;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;

  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
    float pulse = 0.62 + 0.38 * sin(uTime * 5.2 - vSpineT * 14.0);
    vec3 c1 = vec3(0.32, 1.0, 0.98);
    vec3 c2 = vec3(0.68, 0.36, 1.0);
    vec3 col = mix(c1, c2, 0.5 + 0.5 * sin(vSpineT * 9.0 - uTime * 2.5)) * (1.55 + pulse * 0.95 + uTelegraph * 1.8);
    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const eelFinFrag = /* glsl */ `
  precision highp float;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  uniform float uTime;
  uniform float uTelegraph;
  uniform float uHitFlash;
  uniform float uStun;

  ${GLSL_STATUS_FX}

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
    float tip = vMask.y;
    float ray = pow(max(sin(vSpineT * 46.0) * 0.5 + 0.5, 0.0001), 4.0);
    vec3 col = mix(vec3(0.26, 0.16, 0.62), vec3(0.22, 0.96, 1.0), tip * 0.78 + ray * 0.25);
    col *= 1.0 + uTelegraph * 1.45;
    col = applyCombatStatus(col, N, V, vLocalPos, uTime, uHitFlash, uStun);
    float alpha = clamp((0.68 - tip * 0.42) + ray * 0.2 + uTelegraph * 0.15, 0.12, 0.85);
    gl_FragColor = vec4(col, alpha);
  }
`;

function createAbyssalEelRig() {
  const tracker = createResourceTracker();
  const root = new THREE.Group();
  root.name = 'PhantomMawEel';
  const emissiveList = [];

  const uniforms = {
    uTime: { value: 0 },
    uSwimPhase: { value: 0 },
    uSwimAmp: { value: 0.75 },
    uBendYaw: { value: 0 },
    uTelegraph: { value: 0 },
    uHitFlash: { value: 0 },
    uStun: { value: 0 },
  };

  const outerMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: eelVert,
      fragmentShader: eelSkinFrag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    })
  );

  const coreMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: eelVert,
      fragmentShader: eelCoreFrag,
      uniforms,
      side: THREE.FrontSide,
    })
  );

  const finMat = tracker.mat(
    new THREE.ShaderMaterial({
      vertexShader: eelVert,
      fragmentShader: eelFinFrag,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    })
  );

  const fangMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#c8f8ff',
      emissive: '#44e6ff',
      emissiveIntensity: 1.4,
      roughness: 0.18,
      transparent: true,
      opacity: 0.9,
    })
  );
  trackStandardEmissive(emissiveList, { material: fangMat }, '#44e6ff', 1.4);

  const eyeMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: '#8efff8',
      emissive: '#3ef6ff',
      emissiveIntensity: 2.8,
      roughness: 0.12,
    })
  );
  trackStandardEmissive(emissiveList, { material: eyeMat }, '#3ef6ff', 2.8);

  // 1. Internal glowing bioluminescent spine core (renderOrder 0 -> visible inside outer mantle!)
  const spineCoreGeo = tracker.geo(
    buildCurvedTubeLoft({
      points: [
        new THREE.Vector3(0, 0.05, -5.2),
        new THREE.Vector3(0, 0.08, -1.0),
        new THREE.Vector3(0, 0.0, 4.2),
        new THREE.Vector3(0, 0.0, 9.8),
      ],
      segU: 32,
      segV: 8,
      radiusXFn: (u) => 0.34 * (1 - u * 0.72),
      radiusYFn: (u) => 0.42 * (1 - u * 0.72),
      zMin: EEL_Z_MIN,
      zLen: EEL_LEN,
    })
  );
  const coreMesh = new THREE.Mesh(spineCoreGeo, coreMat);
  coreMesh.renderOrder = 0;
  root.add(coreMesh);

  // 14 pulsing internal vertebral orb nodes along the exact spine shader
  const nodeBaseGeo = tracker.geo(new THREE.SphereGeometry(1.0, 10, 8));
  for (let i = 0; i < 14; i++) {
    const f = i / 13;
    const z = -4.6 + f * 13.6;
    const r = (0.48 - f * 0.28);
    const g = nodeBaseGeo.clone();
    g.scale(r * 0.85, r * 1.15, r * 1.05);
    g.translate(0, 0.05, z);
    const cnt = g.attributes.position.count;
    const spArr = new Float32Array(cnt).fill(clamp((z - EEL_Z_MIN) / EEL_LEN, 0, 1));
    const mkArr = new Float32Array(cnt * 4);
    g.setAttribute('aSpineT', new THREE.BufferAttribute(spArr, 1));
    g.setAttribute('aMask', new THREE.BufferAttribute(mkArr, 4));
    tracker.geo(g);
    const orb = new THREE.Mesh(g, coreMat);
    orb.renderOrder = 0;
    root.add(orb);
  }

  // 2. Translucent cyan-violet 18m ribbon-eel lofted outer mantle (44x22, renderOrder 1)
  const hullGeo = tracker.geo(
    buildLoftedHull({
      zMin: EEL_Z_MIN,
      zMax: EEL_Z_MAX,
      rings: 44,
      segs: 22,
      halfWProfile: [
        [0.0, 0.25],
        [0.06, 1.38],
        [0.14, 1.62],
        [0.24, 1.08],
        [0.44, 0.86],
        [0.68, 0.56],
        [0.88, 0.28],
        [1.0, 0.08],
      ],
      topHProfile: [
        [0.0, 0.28],
        [0.07, 1.12],
        [0.18, 1.32],
        [0.38, 1.18],
        [0.64, 0.88],
        [0.86, 0.52],
        [1.0, 0.16],
      ],
      botDProfile: [
        [0.0, 0.22],
        [0.08, 0.92],
        [0.20, 1.15],
        [0.42, 1.02],
        [0.68, 0.72],
        [0.88, 0.44],
        [1.0, 0.14],
      ],
      sculptFn: (u, _t, _s, cosT, rx, ry, rz) => {
        // Hammerhead ghost-crest skull hood flaring near head
        const hood = smoothstep(0.02, 0.08, u) * (1.0 - smoothstep(0.14, 0.24, u));
        rx *= 1.0 + hood * 0.32 * Math.max(0, cosT + 0.3);
        return [rx, ry, rz];
      },
      maskFn: (u, _t, _s, cosT) => {
        const hood = 1.0 - smoothstep(0.12, 0.24, u);
        return [hood, 0.0, smoothstep(0.1, -0.5, cosT), 1.0 - Math.abs(cosT)];
      },
    })
  );
  const mantleMesh = new THREE.Mesh(hullGeo, outerMat);
  mantleMesh.renderOrder = 1;
  root.add(mantleMesh);

  // 3. Undulating dorsal & ventral translucent ribbon crests
  const buildRibbonCrest = (dirY, zStart, zEnd, maxH) => {
    const segU = 28;
    const segV = 4;
    const pos = [];
    const spT = [];
    const msk = [];
    const idx = [];
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const z = zStart + (zEnd - zStart) * u;
      const st = clamp((z - EEL_Z_MIN) / EEL_LEN, 0, 1);
      const h = Math.sin(Math.pow(u, 0.65) * Math.PI) * maxH * (1 - u * 0.22) + 0.12;
      const base = dirY > 0 ? sampleProfile([[0, 1.0], [0.5, 0.92], [1, 0.12]], u) : sampleProfile([[0, 0.85], [0.5, 0.72], [1, 0.12]], u);
      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV;
        pos.push(Math.sin(u * Math.PI * 6.0) * 0.18 * v, dirY * (base + v * h), z);
        spT.push(st);
        msk.push(0.0, v, 0.0, 1.0);
      }
    }
    for (let iu = 0; iu < segU; iu++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = iu * (segV + 1) + iv;
        const b = a + segV + 1;
        const c = b + 1;
        const d = a + 1;
        idx.push(a, d, b, d, c, b);
      }
    }
    const g = tracker.geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spT, 1));
    g.setAttribute('aMask', new THREE.Float32BufferAttribute(msk, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, finMat);
    m.renderOrder = 2;
    return m;
  };
  root.add(buildRibbonCrest(1, -3.5, 11.4, 1.85));
  root.add(buildRibbonCrest(-1, -1.2, 11.2, 1.35));

  // 4. Hinged needle-fanged upper & lower jaws
  const upperJaw = new THREE.Group();
  const lowerJaw = new THREE.Group();
  upperJaw.position.set(0, 0.18, -5.6);
  lowerJaw.position.set(0, -0.22, -5.6);

  const fangGeo = tracker.geo(new THREE.ConeGeometry(0.11, 0.92, 5));
  const addFangRow = (grp, ySign) => {
    for (let side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const f = new THREE.Mesh(fangGeo, fangMat);
        f.position.set(side * (0.95 - i * 0.18), -ySign * 0.25, -0.25 - i * 0.45);
        f.rotation.x = ySign > 0 ? Math.PI - 0.35 : 0.35;
        f.rotation.z = side * -0.18;
        grp.add(f);
      }
    }
  };
  addFangRow(upperJaw, 1);
  addFangRow(lowerJaw, -1);

  // Sculpted mandibles cradling fangs
  for (const [grp, yDir] of [[upperJaw, 1], [lowerJaw, -1]]) {
    for (const side of [-1, 1]) {
      const mGeo = tracker.geo(
        buildCurvedTubeLoft({
          points: [
            new THREE.Vector3(side * 1.15, 0, 0.4),
            new THREE.Vector3(side * 0.85, yDir * 0.12, -1.0),
            new THREE.Vector3(side * 0.18, yDir * 0.05, -1.95),
          ],
          segU: 8,
          segV: 6,
          radiusXFn: (u) => 0.28 * (1 - u * 0.65),
          radiusYFn: (u) => 0.22 * (1 - u * 0.65),
          zMin: EEL_Z_MIN,
          zLen: EEL_LEN,
        })
      );
      const mMesh = new THREE.Mesh(mGeo, outerMat);
      mMesh.renderOrder = 1;
      grp.add(mMesh);
    }
  }
  root.add(upperJaw, lowerJaw);

  // 4 eerie recessed pale-cyan ghost eyes
  const eyeGeo = tracker.geo(new THREE.SphereGeometry(0.18, 10, 8));
  for (const side of [-1, 1]) {
    for (const [ex, ey, ez, s] of [
      [1.22, 0.38, -5.85, 1.0],
      [1.42, 0.08, -5.1, 0.7],
    ]) {
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      e.position.set(side * ex, ey, ez);
      e.scale.setScalar(s);
      root.add(e);
    }
  }

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.04, -7.25);
  root.add(mouthAnchor);

  let swimPhase = Math.random() * Math.PI * 2;
  let smoothBend = 0;
  let smoothTele = 0;
  let smoothStun = 0;

  return {
    root,
    type: ENEMY_TYPES.ABYSSAL_EEL,
    isBoss: false,
    hitRadius: 5.0,
    updateVisuals(dt, time, state = {}) {
      const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
      const speed = state.speed ?? 18;
      const turnRate = state.turnRate ?? 0;
      const telegraph = clamp(state.telegraph ?? 0, 0, 1);
      const stunned = !!state.stunned;
      const hitFlash = clamp(state.hitFlash ?? 0, 0, 1);

      smoothStun += ((stunned ? 1 : 0) - smoothStun) * (1 - Math.exp(-safeDt * 7.5));
      smoothTele += (telegraph - smoothTele) * (1 - Math.exp(-safeDt * 9.0));
      smoothBend += (clamp(turnRate * 0.55, -1, 1) - smoothBend) * (1 - Math.exp(-safeDt * 5.0));

      const freq = stunned ? 1.5 : 3.2 + speed * 0.08 + telegraph * 2.2;
      swimPhase += safeDt * freq;

      upperJaw.rotation.x = -(0.12 + smoothTele * 0.52);
      lowerJaw.rotation.x = 0.12 + smoothTele * 0.58 + smoothStun * 0.25;

      uniforms.uTime.value = time;
      uniforms.uSwimPhase.value = swimPhase;
      uniforms.uSwimAmp.value = stunned ? 0.28 : 0.65 + speed * 0.012;
      uniforms.uBendYaw.value = smoothBend;
      uniforms.uTelegraph.value = telegraph;
      uniforms.uHitFlash.value = hitFlash;
      uniforms.uStun.value = smoothStun;

      updateTrackedEmissives(emissiveList, time, hitFlash, smoothStun);
      eyeMat.emissiveIntensity += telegraph * 3.4 * (1.0 - smoothStun * 0.7);
    },
    getMouthOrTurretWorldPos(outVec = new THREE.Vector3()) {
      mouthAnchor.updateWorldMatrix(true, false);
      return mouthAnchor.getWorldPosition(outVec);
    },
    dispose() {
      tracker.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Public Factory
// ---------------------------------------------------------------------------

export function createEnemyRig(type) {
  switch (type) {
    case ENEMY_TYPES.BONE_REAVER:
      return createBoneReaverRig();
    case ENEMY_TYPES.SKY_WYRM:
      return createSkyWyrmRig();
    case ENEMY_TYPES.HARPOON_SKIFF:
      return createHarpoonSkiffRig();
    case ENEMY_TYPES.SKY_RAPTOR:
      return createSkyRaptorRig();
    case ENEMY_TYPES.ABYSSAL_EEL:
      return createAbyssalEelRig();
    default:
      throw new Error(`Unknown enemy type: ${type}`);
  }
}
