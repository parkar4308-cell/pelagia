import * as THREE from 'three';

export const CREATURE_PALETTES = {
  sapphire: {
    id: 'sapphire',
    name: 'Pelagic Sapphire',
    body: '#17384d',
    crest: '#d6dfd8',
    belly: '#8fb4be',
    biolume: '#3df5e6',
    wingBase: '#134258',
    wingGlow: '#48eedf',
    swatch: 'linear-gradient(135deg, #17384d 40%, #3df5e6)',
    unlockBond: 1,
  },
  coral: {
    id: 'coral',
    name: 'Solar Coral',
    body: '#2a3348',
    crest: '#ecd8c6',
    belly: '#c9a690',
    biolume: '#ffa466',
    wingBase: '#4d3540',
    wingGlow: '#ff956e',
    swatch: 'linear-gradient(135deg, #3c2f3f 40%, #ff9d6a)',
    unlockBond: 2,
  },
  eclipse: {
    id: 'eclipse',
    name: 'Obsidian Eclipse',
    body: '#0f1b26',
    crest: '#566d7e',
    belly: '#324a5b',
    biolume: '#26ffe8',
    wingBase: '#0d2938',
    wingGlow: '#32ffe8',
    swatch: 'linear-gradient(135deg, #0d151d 40%, #24ffe6)',
    unlockBond: 4,
  },
  ivory: {
    id: 'ivory',
    name: 'Aether Ivory',
    body: '#6e8c96',
    crest: '#f6f2e8',
    belly: '#e2ecf0',
    biolume: '#9bf5d8',
    wingBase: '#6f9aa8',
    wingGlow: '#b8ffea',
    swatch: 'linear-gradient(135deg, #d8e4e8 40%, #7bf2d2)',
    unlockBond: 6,
  },
};

const HULL_Z_MIN = -15.4;
const HULL_Z_MAX = 25.0;
const HULL_LEN = HULL_Z_MAX - HULL_Z_MIN;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Shared Catmull-Rom-like spline interpolation over sorted control points [[u, val], ...].
 */
function sampleProfile(pts, u) {
  if (u <= pts[0][0]) return pts[0][1];
  const last = pts.length - 1;
  if (u >= pts[last][0]) return pts[last][1];
  for (let i = 0; i < last; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (u >= a[0] && u <= b[0]) {
      const t = (u - a[0]) / (b[0] - a[0]);
      // Smooth cubic hermite with finite-difference tangents
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(last, i + 2)];
      const m0 = ((b[1] - prev[1]) / (b[0] - prev[0])) * (b[0] - a[0]);
      const m1 = ((next[1] - a[1]) / (next[0] - a[0])) * (b[0] - a[0]);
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

// Anatomical profiles along normalized spine t = 0 (horn tip) .. 1 (tail fluke root)
const PROFILE_HALF_W = [
  [0.0, 0.05],
  [0.03, 0.28],
  [0.08, 0.62],
  [0.13, 1.15],
  [0.17, 2.55],
  [0.23, 3.85],
  [0.29, 4.18],
  [0.37, 3.65],
  [0.46, 3.05],
  [0.57, 2.28],
  [0.69, 1.48],
  [0.82, 0.88],
  [0.93, 0.54],
  [1.0, 0.44],
];

const PROFILE_TOP_H = [
  [0.0, 0.06],
  [0.04, 0.34],
  [0.09, 0.72],
  [0.14, 1.38],
  [0.19, 2.48],
  [0.25, 3.05],
  [0.32, 2.95],
  [0.41, 2.55],
  [0.52, 2.02],
  [0.64, 1.46],
  [0.77, 1.05],
  [0.9, 0.88],
  [1.0, 0.62],
];

const PROFILE_BOT_D = [
  [0.0, 0.04],
  [0.05, 0.26],
  [0.12, 0.68],
  [0.17, 1.42],
  [0.24, 2.38],
  [0.33, 2.68],
  [0.44, 2.38],
  [0.56, 1.72],
  [0.69, 1.12],
  [0.82, 0.82],
  [0.94, 0.68],
  [1.0, 0.48],
];

const PROFILE_CENTER_Y = [
  [0.0, 1.62],
  [0.05, 1.24],
  [0.12, 0.74],
  [0.19, 0.46],
  [0.3, 0.36],
  [0.45, 0.24],
  [0.62, 0.1],
  [0.82, 0.02],
  [1.0, 0.0],
];

/**
 * Shared GLSL spine-bend math matching JS evalSpineOffset() identically so
 * continuous hull, brow fins, fluke, eyes, rider, hooks, and base stay locked.
 */
const SPINE_BEND_GLSL = /* glsl */ `
  uniform float uBendYaw;
  uniform float uBendPitch;
  uniform float uSwimPhase;
  uniform float uSwimAmp;
  uniform float uArchPose;

  vec3 deformSpine(vec3 p, float t) {
    float swayT = max(0.0, t - 0.16);
    float tailCurve = swayT * swayT;
    float swayX = uBendYaw * tailCurve * 7.8;
    float waveY = sin(uSwimPhase - t * 4.8) * uSwimAmp * pow(max(t, 0.0), 1.35) * 3.1;
    float archY = (uArchPose * (1.0 - pow(abs(t - 0.44) * 2.1, 2.0)) * 2.2) - uBendPitch * tailCurve * 2.8;
    // Slight lateral yaw rotation on far tail so cross-sections never shear
    float dyaw = uBendYaw * swayT * 0.68;
    float rx = p.x * cos(dyaw);
    return vec3(rx + swayX, p.y + waveY + archY, p.z);
  }
`;

const leviathanSkinVert = /* glsl */ `
  attribute float aSpineT;
  attribute vec4 aMask;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  ${SPINE_BEND_GLSL}

  void main() {
    vMask = aMask;
    vSpineT = aSpineT;
    vec3 p = deformSpine(position, aSpineT);

    // Analytical bent normal approximation via small spine derivative
    vec3 pFwd = deformSpine(position + vec3(0.0, 0.0, 0.35), clamp(aSpineT + 0.0085, 0.0, 1.0));
    vec3 tang = normalize(pFwd - p);
    float swayDeriv = (pFwd.x - p.x) / 0.35;
    float pitchDeriv = (pFwd.y - p.y) / 0.35;
    vec3 n = normal;
    n.z -= n.x * swayDeriv * 0.85 + n.y * pitchDeriv * 0.85;
    n = normalize(n);

    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const leviathanSkinFrag = /* glsl */ `
  precision highp float;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec4 vMask;
  varying float vSpineT;

  uniform float uTime;
  uniform vec3 uBodyColor;
  uniform vec3 uCrestColor;
  uniform vec3 uBellyColor;
  uniform vec3 uBiolumeColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizonColor;
  uniform float uBiolume;
  uniform float uUnderwater;
  uniform float uCleanliness;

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

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 baseN = normalize(vNormal);

    // Organic marine skin micro-bump & weathered bone striations
    vec3 pTex = vLocalPos * vec3(0.55, 0.72, 0.42);
    float m0 = fbm3(pTex * 1.4);
    float mx = fbm3(pTex * 1.4 + vec3(0.14, 0.0, 0.0));
    float my = fbm3(pTex * 1.4 + vec3(0.0, 0.14, 0.0));
    float mz = fbm3(pTex * 1.4 + vec3(0.0, 0.0, 0.14));
    vec3 bump = vec3(m0 - mx, m0 - my, m0 - mz) * mix(1.4, 2.6, vMask.x);
    vec3 N = normalize(baseN + bump * 0.28);

    // Subtle longitudinal striations on the supercavitation horn
    float hornFlute = vMask.y * (sin(atan(vLocalPos.y - 1.0, vLocalPos.x) * 10.0) * 0.5 + 0.5);

    // Countershading: dark pelagic slate top -> teal mottled flank -> ivory belly
    float mottling = smoothstep(0.32, 0.72, fbm3(pTex * 0.85 + vec3(2.1, 0.0, 4.4)));
    vec3 flankTint = mix(uBodyColor, uBodyColor * 1.45 + vec3(0.04, 0.12, 0.14), mottling);
    vec3 albedo = mix(flankTint, uBellyColor, clamp(vMask.z * (0.78 + mottling * 0.25), 0.0, 1.0));

    // Armored Tulkun bow crest & carved ivory hydro-ram horn
    vec3 boneColor = mix(uCrestColor * 0.82, uCrestColor * 1.08, m0);
    boneColor *= (0.86 + 0.14 * hornFlute);
    // Subtle weathering patina on crest edges
    float patina = (1.0 - uCleanliness) * smoothstep(0.45, 0.8, m0) * 0.35;
    boneColor = mix(boneColor, vec3(0.36, 0.45, 0.38), patina * vMask.x);
    albedo = mix(albedo, boneColor, clamp(vMask.x + vMask.y, 0.0, 1.0));

    // Soft ventral throat groove ambient occlusion
    if (vMask.z > 0.35 && vSpineT > 0.16 && vSpineT < 0.56) {
      float grooveAO = 0.76 + 0.24 * cos(vLocalPos.x * 11.2);
      albedo *= mix(1.0, grooveAO, smoothstep(0.35, 0.8, vMask.z));
    }

    // Physical-feeling wet marine lighting (sky hemisphere bounce ensures zero black silhouette!)
    float ndl = max(dot(N, L), 0.0);
    float wrap = max((dot(N, L) + 0.38) / 1.38, 0.0);
    float hemi = N.y * 0.5 + 0.5;
    vec3 ambient = mix(vec3(0.05, 0.18, 0.26), uHorizonColor * 0.62, hemi);
    vec3 diffuse = albedo * (ambient * 0.85 + uSunColor * wrap * 1.05);

    // Wet seawater clearcoat specular + grazing Fresnel sky sheen
    vec3 H = normalize(V + L);
    float roughness = mix(0.26, 0.44, vMask.x);
    float specTight = pow(max(dot(N, H), 0.0), mix(130.0, 48.0, roughness)) * (0.95 - vMask.x * 0.35);
    float specBroad = pow(max(dot(N, H), 0.0), 22.0) * 0.26;
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.4);
    vec3 rimCol = mix(uHorizonColor, uBiolumeColor, 0.25 + uBiolume * 0.35);
    vec3 col = diffuse + uSunColor * (specTight + specBroad) + rimCol * fresnel * (0.38 + ndl * 0.22);

    // Pandoran bioluminescent freckles & calligraphic flank veins (zero blocky strips!)
    vec3 spCoord = vLocalPos * 2.15;
    float speckField = fbm3(spCoord * 1.7 + vec3(0.0, 0.0, 1.5));
    float dots = smoothstep(0.66, 0.77, speckField) * vMask.w;
    float veinsRaw = abs(fbm3(vLocalPos * vec3(0.45, 0.9, 0.36) + vec3(3.1)) - 0.52);
    float fineVein = smoothstep(0.036, 0.004, veinsRaw) * smoothstep(0.25, 0.65, vMask.w);
    // Horn resonance inlaid lines
    float hornVein = vMask.y * smoothstep(0.92, 0.99, sin(atan(vLocalPos.y - 1.1, vLocalPos.x) * 4.0) * 0.5 + 0.5) * smoothstep(0.1, 0.85, 1.0 - vSpineT * 4.0);
    float pulse = 0.72 + 0.28 * sin(uTime * 1.9 - vSpineT * 7.2);
    float bioMask = (dots * 1.15 + fineVein * 0.95 + hornVein * 1.2) * pulse;
    col += uBiolumeColor * bioMask * (0.28 + uBiolume * 1.45);

    // Live underwater dancing turquoise caustics over wet hide!
    if (uUnderwater > 0.02 && N.y > -0.2) {
      vec2 cuv = vWorldPos.xz * 0.24 + vec2(uTime * 0.45, -uTime * 0.32);
      float c1 = sin(cuv.x * 2.8 + sin(cuv.y * 2.2 - uTime * 0.9));
      float c2 = cos(cuv.y * 3.1 + cos(cuv.x * 2.5 + uTime * 1.1));
      float caust = pow(max(c1 * c2, 0.0), 3.0);
      col += vec3(0.28, 0.95, 0.88) * caust * max(N.y, 0.0) * uUnderwater * 0.72;
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const wingVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  uniform float uTime;
  uniform float uFlapAmp;
  void main() {
    vUv = uv;
    vec3 p = position;
    // Soft aerodynamic camber flutter along trailing edge
    float trail = smoothstep(0.22, 1.0, uv.y);
    float span = smoothstep(0.08, 1.0, uv.x);
    p.y += sin(uTime * 4.2 + span * 4.2 + uv.y * 1.6) * 0.22 * trail * span * uFlapAmp;
    vLocalPos = p;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const wingFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  uniform vec3 uBaseColor;
  uniform vec3 uGlowColor;
  uniform vec3 uCrestColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizonColor;
  uniform float uBiolume;
  uniform float uTime;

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
      p = p * 2.05 + vec2(3.7, 7.1);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Leading edge muscular armor arm blending naturally into translucent membrane
    float armMask = 1.0 - smoothstep(0.06, 0.30, vUv.y);
    float rootMask = 1.0 - smoothstep(0.0, 0.24, vUv.x);
    float edgeFade = smoothstep(0.82, 1.0, vUv.y);

    // Fine organic branching ray-ribs & mottled skin pores (zero zebra stripes!)
    float nDetail = fbm2(vec2(vUv.x * 7.0, vUv.y * 5.0));
    float rayAngle = (vUv.x * 16.0 - vUv.y * 3.8) + nDetail * 1.3;
    float ribs = pow(max(sin(rayAngle * 3.14159) * 0.5 + 0.5, 0.0), 8.0) * (1.0 - armMask * 0.65);

    // Subtle capillary branching network
    float net = 1.0 - smoothstep(0.02, 0.09, abs(fbm2(vec2(vUv.x * 14.0, vUv.y * 10.0)) - 0.5));
    // Scattered Pandoran bioluminescent constellations
    float stars = smoothstep(0.73, 0.84, fbm2(vUv * vec2(26.0, 18.0) + vec2(4.2, 1.9))) * (1.0 - armMask * 0.7);

    vec3 membrane = mix(uBaseColor, uBaseColor * 0.6 + vec3(0.05, 0.26, 0.32), smoothstep(0.2, 0.9, vUv.x));
    membrane = mix(membrane, uCrestColor * 0.92, clamp(armMask * 0.65 + rootMask * 0.25, 0.0, 0.8));

    float wrap = max((dot(N, L) + 0.45) / 1.45, 0.0);
    float sss = pow(max(dot(V, -L), 0.0), 2.2) * (1.0 - armMask * 0.7) * (0.45 + 0.55 * vUv.y);
    float fresnel = pow(max(1.0 - abs(dot(N, V)), 0.0), 3.0);
    float spec = pow(max(dot(N, normalize(V + L)), 0.0), 64.0) * 0.55;

    vec3 ambient = mix(vec3(0.06, 0.20, 0.28), uHorizonColor * 0.65, N.y * 0.5 + 0.5);
    vec3 col = membrane * (ambient * 0.8 + uSunColor * wrap * 1.05);
    col += uSunColor * spec + uHorizonColor * fresnel * 0.28;

    float pulse = 0.76 + 0.24 * sin(uTime * 2.1 - vUv.x * 4.8);
    col += uGlowColor * (sss * 0.85 + ribs * (0.14 + uBiolume * 0.45) + net * 0.14 * (0.4 + uBiolume) + stars * pulse * (0.35 + uBiolume * 1.35) + edgeFade * 0.18 * (0.5 + uBiolume));

    float alpha = mix(0.98, 0.78, smoothstep(0.24, 0.92, vUv.y) * smoothstep(0.16, 0.95, vUv.x));
    gl_FragColor = vec4(col, alpha);
  }
`;

const cavVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  uniform float uTime;
  void main() {
    vUv = uv;
    vec3 p = position;
    float ripple = sin(uv.y * 28.0 - uTime * 36.0) * 0.14 * uv.y;
    p.x *= (1.0 + ripple * 0.08);
    p.y *= (1.0 + ripple * 0.08);
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const cavFragmentShader = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  uniform float uTime;
  uniform float uIntensity;
  void main() {
    float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float rim = pow(max(1.0 - ndv, 0.0), 1.85);
    float streaks = 0.55 + 0.45 * sin(vUv.y * 34.0 - uTime * 48.0 + sin(vUv.x * 24.0) * 2.5);
    float fadeTail = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
    float coreTip = smoothstep(0.16, 0.0, vUv.y) * 1.4;
    vec3 col = mix(vec3(0.75, 0.96, 1.0), vec3(0.28, 0.96, 0.92), vUv.y);
    float alpha = (rim * streaks * 0.72 + coreTip) * fadeTail * uIntensity;
    gl_FragColor = vec4(col * (1.2 + streaks * 0.9), clamp(alpha, 0.0, 0.85));
  }
`;

const cloakVertexShader = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uSpeed;
  void main() {
    vUv = uv;
    vec3 p = position;
    float flutter = smoothstep(0.0, 1.0, uv.y);
    p.x += sin(uTime * (8.0 + uSpeed * 0.25) + uv.y * 7.0) * 0.24 * flutter;
    p.y += cos(uTime * (10.0 + uSpeed * 0.2) + uv.y * 5.0) * 0.12 * flutter;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const cloakFragmentShader = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  void main() {
    float fold = 0.82 + 0.18 * sin(vUv.x * 16.0);
    vec3 col = mix(vec3(0.56, 0.22, 0.15), vec3(0.82, 0.44, 0.24), vUv.x) * fold;
    col *= (0.7 + 0.3 * (1.0 - vUv.y));
    gl_FragColor = vec4(col, 1.0);
  }
`;

const bowHeadlightVert = /* glsl */ `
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

const bowHeadlightFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  uniform float uTime;
  uniform float uOpacity;
  void main() {
    // vUv.y = 1 at narrow bow end, 0 at far 38m end
    float distT = clamp(1.0 - vUv.y, 0.0, 1.0);
    float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float softEdge = pow(max(ndv, 0.0001), 1.45);
    float axialFade = smoothstep(0.0, 0.06, distT) * pow(max(1.0 - distT, 0.0001), 1.85);
    float dustShimmer = 0.88 + 0.12 * sin(vUv.x * 24.0 + uTime * 1.4 + distT * 11.0);
    vec3 col = mix(vec3(0.96, 0.88, 0.56), vec3(0.32, 0.94, 0.92), smoothstep(0.04, 0.65, distT));
    float alpha = softEdge * axialFade * dustShimmer * uOpacity;
    gl_FragColor = vec4(col * (1.15 - distT * 0.45), clamp(alpha, 0.0, 0.48));
  }
`;

/**
 * Generates ONE seamless high-resolution organic whale hull from the tip of the
 * supercavitation bow horn (z=-15.4) through the sweeping armored Tulkun prow
 * to the slender tapering tail peduncle (z=+25.0).
 */
function buildContinuousLeviathanHull() {
  const rings = 88;
  const segs = 52;
  const positions = [];
  const spineT = [];
  const masks = []; // x=armorCrest, y=hornTip, z=ventralBelly, w=flankBiolume
  const indices = [];

  for (let ir = 0; ir <= rings; ir++) {
    const u = ir / rings;
    const z = HULL_Z_MIN + u * HULL_LEN;
    const halfW = Math.max(0.03, sampleProfile(PROFILE_HALF_W, u));
    const topH = Math.max(0.03, sampleProfile(PROFILE_TOP_H, u));
    const botD = Math.max(0.03, sampleProfile(PROFILE_BOT_D, u));
    const centerY = sampleProfile(PROFILE_CENTER_Y, u);

    // Mask weights along spine
    const isHorn = 1.0 - smoothstep(0.11, 0.18, u);
    const bowArmorZone = smoothstep(0.12, 0.17, u) * (1.0 - smoothstep(0.28, 0.40, u));
    const throatZone = smoothstep(0.16, 0.23, u) * (1.0 - smoothstep(0.50, 0.62, u));
    const dorsalKeelZone = smoothstep(0.32, 0.46, u) * (1.0 - smoothstep(0.92, 1.0, u));

    for (let is = 0; is <= segs; is++) {
      // theta = 0 top center, PI/2 right side, PI belly center, 3PI/2 left side
      const theta = (is / segs) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      let rx = halfW * sinT;
      let ry = (cosT >= 0 ? topH : botD) * cosT;

      // Sculpt broad armored Tulkun brow crown & lateral jaw ridge smoothly
      if (bowArmorZone > 0.01) {
        const crownFlat = Math.max(0, cosT);
        ry -= crownFlat * crownFlat * 0.24 * bowArmorZone * topH;
        // Cheek/jaw flare at upper-lateral angles
        const cheek = Math.exp(-Math.pow((cosT - 0.18) / 0.34, 2));
        rx *= 1.0 + cheek * 0.16 * bowArmorZone;
        // Raised armored brow arch
        const browRidge = Math.exp(-Math.pow((cosT - 0.56) / 0.22, 2));
        ry += browRidge * 0.26 * bowArmorZone;
      }

      // Sculpt slight dorsal ridge keel along back & tail peduncle
      if (cosT > 0.55 && dorsalKeelZone > 0.01) {
        const ridge = Math.pow((cosT - 0.55) / 0.45, 2.2);
        ry += ridge * (0.24 + 0.16 * smoothstep(0.68, 0.95, u)) * dorsalKeelZone;
      }

      // Sculpt hydro-ram horn slight dorsal/ventral diamond fluting
      if (isHorn > 0.01) {
        const keel = Math.abs(cosT);
        rx *= 1.0 - keel * 0.22 * isHorn;
        ry += Math.pow(Math.max(0, cosT), 3.0) * 0.14 * isHorn;
      }

      // Sculpt real ventral throat pleats directly into vertices!
      if (throatZone > 0.01 && cosT < -0.22) {
        const pMask = smoothstep(-0.22, -0.58, cosT) * throatZone;
        const pleat = Math.sin(rx * 11.2) * 0.085 * pMask;
        ry += pleat;
      }

      positions.push(rx, centerY + ry, z);
      spineT.push(u);

      const armorCrest =
        clamp(bowArmorZone * smoothstep(0.08, 0.56, cosT), 0, 1) * 0.92 +
        clamp(dorsalKeelZone * smoothstep(0.76, 0.96, cosT) * 0.42, 0, 0.42);
      const ventralBelly = smoothstep(0.05, -0.52, cosT) * (1.0 - isHorn);
      const flankBiolume =
        Math.exp(-Math.pow((cosT - 0.12) / 0.48, 2)) *
        smoothstep(0.18, 0.28, u) *
        (1.0 - smoothstep(0.92, 1.0, u));

      masks.push(clamp(armorCrest, 0, 1), isHorn, ventralBelly, flankBiolume);
    }
  }

  for (let ir = 0; ir < rings; ir++) {
    for (let is = 0; is < segs; is++) {
      const a = ir * (segs + 1) + is;
      const b = a + segs + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spineT, 1));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(masks, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Lofts sweeping double-curved organic Tulkun brow armor flanges rooted deeply
 * inside the skull and sweeping gracefully outward and back.
 */
function buildTulkunBrowFlange(side = 1) {
  const segU = 22; // root -> swept tip
  const segV = 12; // closed airfoil perimeter
  const positions = [];
  const spineT = [];
  const masks = [];
  const indices = [];

  for (let iu = 0; iu <= segU; iu++) {
    const u = iu / segU;
    // Root embedded inside skull at x=side*1.3, sweeping out to side*5.5 and back
    const cx = side * (1.25 + Math.pow(u, 0.92) * 4.25);
    const cy = 2.05 + Math.sin(u * Math.PI * 0.78) * 0.65 - u * 1.15;
    const cz = -8.6 + Math.pow(u, 1.18) * 6.2;

    const chord = (1.0 - Math.pow(u, 1.35) * 0.72) * 3.15 + 0.3;
    const thick = (1.0 - u * 0.78) * 0.74 + 0.08;
    const tilt = side * (0.35 + u * 0.32);

    for (let iv = 0; iv <= segV; iv++) {
      const ang = (iv / segV) * Math.PI * 2;
      const lx = Math.sin(ang) * thick;
      const ly = Math.cos(ang) * thick * 0.7;
      const lz = Math.cos(ang) * chord * 0.5;
      // Rotate cross section slightly to sweep like organic armor blade
      const rx = cx + lx * Math.cos(tilt) - ly * Math.sin(tilt);
      const ry = cy + lx * Math.sin(tilt) + ly * Math.cos(tilt);
      const rz = cz + lz;
      positions.push(rx, ry, rz);
      spineT.push(clamp((rz - HULL_Z_MIN) / HULL_LEN, 0, 1));
      masks.push(0.95, 0.08, 0.0, smoothstep(0.25, 0.85, u) * 0.45);
    }
  }

  for (let iu = 0; iu < segU; iu++) {
    for (let iv = 0; iv < segV; iv++) {
      const a = iu * (segV + 1) + iv;
      const b = a + segV + 1;
      const c = b + 1;
      const d = a + 1;
      if (side > 0) indices.push(a, b, d, b, c, d);
      else indices.push(a, d, b, d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spineT, 1));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(masks, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Seamless closed thick airfoil crescent whale tail fluke attached deeply into
 * the tail peduncle (z = 22.8 .. 28.2).
 */
function buildContinuousFluke() {
  const segSpan = 36; // left tip (-1) .. center (0) .. right tip (+1)
  const segLoop = 16; // closed hydrofoil cross-section
  const positions = [];
  const spineT = [];
  const masks = [];
  const indices = [];

  for (let ix = 0; ix <= segSpan; ix++) {
    const s = (ix / segSpan) * 2 - 1; // -1 .. +1
    const absS = Math.abs(s);
    const x = s * 9.8;
    // Swept crescent curve with authentic central fluke notch
    const notch = Math.exp(-Math.pow(absS / 0.14, 2)) * 1.35;
    const sweepBack = Math.pow(absS, 1.35) * 4.8 + notch * 0.45;
    const chord = (1.0 - Math.pow(absS, 1.45) * 0.78) * 4.6 - notch * 0.8 + 0.55;
    const thick = (1.0 - Math.pow(absS, 0.85) * 0.86) * 0.62 + 0.06;
    const archY = -Math.pow(absS, 1.8) * 0.42;

    for (let ip = 0; ip <= segLoop; ip++) {
      const a = (ip / segLoop) * Math.PI * 2;
      const chordPos = 0.5 - 0.5 * Math.cos(a); // 0 leading -> 1 trailing
      const yProf = Math.sin(a) * Math.sin(chordPos * Math.PI) * thick;
      const z = 23.0 + sweepBack + chordPos * chord;
      const y = archY + yProf;
      positions.push(x, y, z);
      spineT.push(clamp((z - HULL_Z_MIN) / HULL_LEN, 0, 1));
      masks.push(
        (1.0 - smoothstep(0.08, 0.35, chordPos)) * 0.38,
        0.0,
        a > Math.PI ? 0.45 : 0.0,
        smoothstep(0.2, 0.9, absS) * 0.85
      );
    }
  }

  for (let ix = 0; ix < segSpan; ix++) {
    for (let ip = 0; ip < segLoop; ip++) {
      const a = ix * (segLoop + 1) + ip;
      const b = a + segLoop + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aSpineT', new THREE.Float32BufferAttribute(spineT, 1));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(masks, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Closed thick 3D airfoil humpback × sky-manta wing extending along +X,
 * starting deep inside the torso (x = -2.2 overlap) for zero detached gap!
 */
function buildOrganicWingGeometry() {
  const segX = 34;
  const segLoop = 18; // wrapped top + bottom closed airfoil
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let ix = 0; ix <= segX; ix++) {
    const u = ix / segX;
    // Start inside torso (-2.2m overlap!) sweeping gracefully out to 18.8m tip
    const span = -2.2 + u * 21.0;
    // Authentic sweeping curve with subtle humpback leading-edge tubercles
    const tubercle = Math.sin(u * Math.PI * 9.0) * 0.22 * smoothstep(0.18, 0.65, u) * (1.0 - smoothstep(0.82, 1.0, u));
    const sweepBack = Math.pow(u, 1.48) * 9.2 - Math.sin(u * Math.PI * 0.9) * 1.45 - tubercle;
    const scallop = Math.sin(u * Math.PI * 7.0) * 0.34 * smoothstep(0.25, 0.85, u);
    const chord = (1.0 - Math.pow(u, 1.38) * 0.84) * 7.8 + 0.65 + scallop;
    const maxThick = (1.0 - Math.pow(u, 0.72) * 0.90) * 1.18 + 0.06;
    const archY = Math.sin(u * Math.PI * 0.78) * 1.4 - Math.pow(u, 2.0) * 0.75;

    for (let ip = 0; ip <= segLoop; ip++) {
      const a = (ip / segLoop) * Math.PI * 2;
      const v = 0.5 - 0.5 * Math.cos(a); // 0 leading edge -> 1 trailing edge
      // Airfoil thickness concentrated near leading muscular arm, tapering razor-sleek backward
      const profileT = Math.sin(Math.pow(v, 0.65) * Math.PI);
      const ridge = Math.sin(u * Math.PI * 12.0) * 0.045 * v * (1.0 - u * 0.5);
      const camber = Math.sin(v * Math.PI) * 0.42 * (1.0 - u * 0.65);
      const y = archY + camber + Math.sin(a) * profileT * maxThick + ridge;
      const z = sweepBack + v * chord;
      positions.push(span, y, z);
      uvs.push(u, v);
    }
  }

  for (let ix = 0; ix < segX; ix++) {
    for (let ip = 0; ip < segLoop; ip++) {
      const a = ix * (segLoop + 1) + ip;
      const b = a + segLoop + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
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
 * Dynamic 3D braided tubular rope (real cylinder thickness — never 1px lines!)
 * driven by Verlet physics nodes for Dune-style Maker Hook reins & grapple tethers.
 */
class TubeVerletRein {
  constructor(count = 14, radius = 0.085, color = '#d8be92', emissive = '#000000') {
    this.count = count;
    this.radius = radius;
    this.radialSegs = 6;
    this.nodes = [];
    this.prev = [];
    for (let i = 0; i < count; i++) {
      this.nodes.push(new THREE.Vector3());
      this.prev.push(new THREE.Vector3());
    }

    const vertCount = count * (this.radialSegs + 1);
    this.posArr = new Float32Array(vertCount * 3);
    const indices = [];
    for (let i = 0; i < count - 1; i++) {
      for (let j = 0; j < this.radialSegs; j++) {
        const a = i * (this.radialSegs + 1) + j;
        const b = a + this.radialSegs + 1;
        const c = b + 1;
        const d = a + 1;
        indices.push(a, d, b, d, c, b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3));
    geo.setIndex(indices);
    this.mat = new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity: emissive === '#000000' ? 0 : 0.9,
      roughness: 0.72,
      metalness: 0.1,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;

    this._dir = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._side = new THREE.Vector3();
    this._binorm = new THREE.Vector3();
  }

  snap(start, end) {
    for (let i = 0; i < this.count; i++) {
      const t = i / (this.count - 1);
      this.nodes[i].lerpVectors(start, end, t);
      this.prev[i].copy(this.nodes[i]);
    }
  }

  update(dt, start, end, tension, gravityY = -9.8, windVec = null) {
    const step = Math.min(dt, 0.033);
    const segLen = Math.max(0.15, (start.distanceTo(end) * (1.14 - tension * 0.14)) / (this.count - 1));
    this.nodes[0].copy(start);
    this.nodes[this.count - 1].copy(end);

    for (let i = 1; i < this.count - 1; i++) {
      const n = this.nodes[i];
      const p = this.prev[i];
      const vx = (n.x - p.x) * 0.86;
      const vy = (n.y - p.y) * 0.86;
      const vz = (n.z - p.z) * 0.86;
      p.copy(n);
      n.x += vx;
      n.y += vy + gravityY * (1.0 - tension * 0.84) * step * step * 2.1;
      n.z += vz;
      if (windVec) {
        n.x += windVec.x * step * step * 0.42 * (1.0 - tension * 0.68);
        n.z += windVec.z * step * step * 0.42 * (1.0 - tension * 0.68);
      }
      if (tension > 0.25) {
        n.y += Math.sin(performance.now() * 0.04 + i * 1.4) * 0.03 * tension;
      }
    }

    for (let iter = 0; iter < 5; iter++) {
      this.nodes[0].copy(start);
      this.nodes[this.count - 1].copy(end);
      for (let i = 0; i < this.count - 1; i++) {
        const a = this.nodes[i];
        const b = this.nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dy, dz) || 0.0001;
        const diff = (d - segLen) / d;
        if (i !== 0) {
          a.x += dx * diff * 0.5;
          a.y += dy * diff * 0.5;
          a.z += dz * diff * 0.5;
        }
        if (i + 1 !== this.count - 1) {
          b.x -= dx * diff * 0.5;
          b.y -= dy * diff * 0.5;
          b.z -= dz * diff * 0.5;
        }
      }
    }

    // Rebuild smooth cylindrical tube vertices along nodes
    let ptr = 0;
    for (let i = 0; i < this.count; i++) {
      const curr = this.nodes[i];
      const next = this.nodes[Math.min(this.count - 1, i + 1)];
      const prev = this.nodes[Math.max(0, i - 1)];
      this._dir.subVectors(next, prev).normalize();
      if (Math.abs(this._dir.y) > 0.92) this._up.set(1, 0, 0);
      else this._up.set(0, 1, 0);
      this._side.crossVectors(this._dir, this._up).normalize();
      this._binorm.crossVectors(this._side, this._dir).normalize();
      for (let j = 0; j <= this.radialSegs; j++) {
        const ang = (j / this.radialSegs) * Math.PI * 2;
        const ca = Math.cos(ang) * this.radius;
        const sa = Math.sin(ang) * this.radius;
        this.posArr[ptr++] = curr.x + this._side.x * ca + this._binorm.x * sa;
        this.posArr[ptr++] = curr.y + this._side.y * ca + this._binorm.y * sa;
        this.posArr[ptr++] = curr.z + this._side.z * ca + this._binorm.z * sa;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

export class LeviathanMesh {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'SkyTulkunLeviathan';
    this.palette = CREATURE_PALETTES.sapphire;
    this.poseOverride = 'current';
    this.biolumeBoost = 0.0;

    // Shared GPU-skinned wet marine skin shader uniforms
    this.skinUniforms = {
      uTime: { value: 0 },
      uBendYaw: { value: 0 },
      uBendPitch: { value: 0 },
      uSwimPhase: { value: 0 },
      uSwimAmp: { value: 0.45 },
      uArchPose: { value: 0 },
      uBodyColor: { value: new THREE.Color(this.palette.body) },
      uCrestColor: { value: new THREE.Color(this.palette.crest) },
      uBellyColor: { value: new THREE.Color(this.palette.belly) },
      uBiolumeColor: { value: new THREE.Color(this.palette.biolume) },
      uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
      uSunColor: { value: new THREE.Color('#fff1ce') },
      uHorizonColor: { value: new THREE.Color('#7fd4d8') },
      uBiolume: { value: 0.35 },
      uUnderwater: { value: 0.0 },
      uCleanliness: { value: 0.85 },
    };

    this.skinMat = new THREE.ShaderMaterial({
      vertexShader: leviathanSkinVert,
      fragmentShader: leviathanSkinFrag,
      uniforms: this.skinUniforms,
      side: THREE.FrontSide,
    });

    this.wingUniforms = {
      uTime: { value: 0 },
      uFlapAmp: { value: 0.4 },
      uBaseColor: { value: new THREE.Color(this.palette.wingBase) },
      uGlowColor: { value: new THREE.Color(this.palette.wingGlow) },
      uCrestColor: { value: new THREE.Color(this.palette.crest) },
      uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
      uSunColor: { value: new THREE.Color('#fff1ce') },
      uHorizonColor: { value: new THREE.Color('#7fd4d8') },
      uBiolume: { value: 0.35 },
    };

    this.wingMat = new THREE.ShaderMaterial({
      vertexShader: wingVert,
      fragmentShader: wingFrag,
      uniforms: this.wingUniforms,
      side: THREE.DoubleSide,
      transparent: true,
    });

    this.metalMat = new THREE.MeshStandardMaterial({
      color: '#a8bac4',
      roughness: 0.3,
      metalness: 0.82,
    });
    this.brassMat = new THREE.MeshStandardMaterial({
      color: '#d8ab62',
      roughness: 0.28,
      metalness: 0.84,
    });
    this.crestBoneMat = new THREE.MeshStandardMaterial({
      color: this.palette.crest,
      roughness: 0.48,
      metalness: 0.1,
    });
    this.biolumeMat = new THREE.MeshStandardMaterial({
      color: this.palette.biolume,
      emissive: this.palette.biolume,
      emissiveIntensity: 1.5,
      roughness: 0.2,
      transparent: true,
      opacity: 0.82,
    });

    // 1. Seamless Continuous Whale Hull + Swept Tulkun Brow Armor + Crescent Fluke
    this.hullMesh = new THREE.Mesh(buildContinuousLeviathanHull(), this.skinMat);
    this.root.add(this.hullMesh);

    this.leftBrow = new THREE.Mesh(buildTulkunBrowFlange(-1), this.skinMat);
    this.rightBrow = new THREE.Mesh(buildTulkunBrowFlange(1), this.skinMat);
    this.root.add(this.leftBrow, this.rightBrow);

    this.flukeMesh = new THREE.Mesh(buildContinuousFluke(), this.skinMat);
    this.root.add(this.flukeMesh);

    // Subtle glowing silk trailing filaments attached near fluke tips
    this.ribbonLeft = new THREE.Mesh(new THREE.ConeGeometry(0.14, 11, 6), this.biolumeMat);
    this.ribbonLeft.rotation.x = Math.PI / 2;
    this.ribbonRight = this.ribbonLeft.clone();
    this.root.add(this.ribbonLeft, this.ribbonRight);

    // 2. Recessed Amber Quad-Eyes nestled cleanly into Tulkun brow ridges
    this._buildQuadEyes();

    // 3. Seamless Thick-Rooted Airfoil Wing-Fins (deep inside torso!)
    this.leftWingPivot = new THREE.Group();
    this.rightWingPivot = new THREE.Group();
    this._buildWingFins();

    // 4. Supercavitation Vapor Shroud & Underwater Bow Headlight Cone
    this._buildSupercavitationCone();
    this._buildBowHeadlight();

    // 5. Dune-Style Rider & Curved Maker Hooks
    this._buildRiderAndHooks();

    // 6. 6 Visible Sleek Dorsal Base Modules
    this._buildDorsalBaseModules();

    // 7. Organic Bow Barnacles
    this._buildBarnacles();

    // 8. Dual 3D Braided Tubular Verlet Maker-Hook Reins
    this.leftRein = new TubeVerletRein(14, 0.085, '#e2ca9e');
    this.rightRein = new TubeVerletRein(14, 0.085, '#e2ca9e');
    this.scene.add(this.leftRein.mesh, this.rightRein.mesh);

    this.grappleLeft = {
      active: false,
      timer: 0,
      target: new THREE.Vector3(),
      line: new TubeVerletRein(10, 0.075, '#76f8eb', '#2cf2df'),
    };
    this.grappleRight = {
      active: false,
      timer: 0,
      target: new THREE.Vector3(),
      line: new TubeVerletRein(10, 0.075, '#76f8eb', '#2cf2df'),
    };
    this.grappleLeft.line.mesh.visible = false;
    this.grappleRight.line.mesh.visible = false;
    this.scene.add(this.grappleLeft.line.mesh, this.grappleRight.line.mesh);

    this.scene.add(this.root);

    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();
    this._tmpD = new THREE.Vector3();
    this._windTmp = new THREE.Vector3();
    this._wingBeatPhase = 0;
    this._swimPhase = 0;
    this._bendYaw = 0;
    this._bowLightOpacity = 0;
  }

  _buildQuadEyes() {
    const lidMat = new THREE.MeshStandardMaterial({ color: '#13242e', roughness: 0.45 });
    const irisMat = new THREE.MeshStandardMaterial({
      color: '#ffbe55',
      emissive: '#ff9628',
      emissiveIntensity: 1.9,
      roughness: 0.12,
    });
    const pupilMat = new THREE.MeshBasicMaterial({ color: '#090909' });

    const pairs = [
      { pos: [3.24, 0.9, -6.0], r: 0.25 },
      { pos: [3.42, 0.34, -4.95], r: 0.17 },
    ];
    for (const side of [-1, 1]) {
      for (const eye of pairs) {
        const g = new THREE.Group();
        g.position.set(side * eye.pos[0], eye.pos[1], eye.pos[2]);
        g.lookAt(side * 12, eye.pos[1] - 0.35, eye.pos[2] - 4.0);
        const socket = new THREE.Mesh(new THREE.TorusGeometry(eye.r * 1.16, eye.r * 0.32, 8, 16), lidMat);
        g.add(socket);
        const iris = new THREE.Mesh(new THREE.SphereGeometry(eye.r, 12, 10), irisMat);
        iris.scale.set(1, 0.78, 0.55);
        g.add(iris);
        const pupil = new THREE.Mesh(new THREE.SphereGeometry(eye.r * 0.46, 8, 8), pupilMat);
        pupil.scale.set(0.55, 0.95, 0.48);
        pupil.position.z = eye.r * 0.34;
        g.add(pupil);
        this.root.add(g);
      }
    }
  }

  _buildWingFins() {
    this.leftWingPivot.position.set(-1.35, 0.45, -1.3);
    this.rightWingPivot.position.set(1.35, 0.45, -1.3);
    this.root.add(this.leftWingPivot, this.rightWingPivot);

    const wingGeo = buildOrganicWingGeometry();
    const leftMesh = new THREE.Mesh(wingGeo, this.wingMat);
    leftMesh.scale.set(-1, 1, 1);
    this.leftWingPivot.add(leftMesh);

    const rightMesh = new THREE.Mesh(wingGeo, this.wingMat);
    this.rightWingPivot.add(rightMesh);
  }

  _buildSupercavitationCone() {
    const cavGeo = new THREE.CylinderGeometry(0.18, 6.4, 29.0, 28, 12, true);
    cavGeo.rotateX(Math.PI / 2);
    cavGeo.translate(0, 0, 14.5);

    this.cavUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0.0 },
    };
    const cavMat = new THREE.ShaderMaterial({
      vertexShader: cavVertexShader,
      fragmentShader: cavFragmentShader,
      uniforms: this.cavUniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.cavCone = new THREE.Mesh(cavGeo, cavMat);
    this.cavCone.position.set(0, 1.55, -15.4);
    this.cavCone.visible = false;
    this.root.add(this.cavCone);

    this.hornTipAnchor = new THREE.Object3D();
    this.hornTipAnchor.position.set(0, 1.6, -15.4);
    this.root.add(this.hornTipAnchor);
  }

  _buildBowHeadlight() {
    // Soft additive translucent beam extending 38m forward (-Z) from the Tulkun bow
    const coneGeo = new THREE.CylinderGeometry(0.65, 11.5, 38.0, 28, 10, true);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, -19.0);

    this.bowLightUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    };
    const coneMat = new THREE.ShaderMaterial({
      vertexShader: bowHeadlightVert,
      fragmentShader: bowHeadlightFrag,
      uniforms: this.bowLightUniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.bowHeadlight = new THREE.Mesh(coneGeo, coneMat);
    this.bowHeadlight.position.set(0, 1.05, -10.5);
    this.bowHeadlight.visible = false;
    this.root.add(this.bowHeadlight);
  }

  _buildRiderAndHooks() {
    // Low-profile leather saddle pad contoured directly onto the shoulder ridge (zero floating hoop)
    const saddlePad = new THREE.Mesh(
      new THREE.SphereGeometry(1.55, 16, 12),
      new THREE.MeshStandardMaterial({ color: '#473329', roughness: 0.78 })
    );
    saddlePad.scale.set(1.05, 0.24, 1.55);
    saddlePad.position.set(0, 2.58, -0.55);
    this.root.add(saddlePad);

    // Subtle brass saddle trim arch hugging the pad
    const saddleRim = new THREE.Mesh(
      new THREE.TorusGeometry(1.32, 0.08, 8, 22),
      this.brassMat
    );
    saddleRim.rotation.x = Math.PI / 2;
    saddleRim.scale.set(1.05, 1.48, 1.0);
    saddleRim.position.set(0, 2.66, -0.55);
    this.root.add(saddleRim);

    this.riderGroup = new THREE.Group();
    this.riderGroup.position.set(0, 2.68, -0.6);
    this.root.add(this.riderGroup);

    const suitMat = new THREE.MeshStandardMaterial({ color: '#243440', roughness: 0.62 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.78, 6, 10), suitMat);
    torso.position.set(0, 0.78, 0);
    torso.rotation.x = -0.26;
    this.riderGroup.add(torso);

    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), suitMat);
    hood.position.set(0, 1.48, -0.2);
    this.riderGroup.add(hood);

    const cloakGeo = new THREE.PlaneGeometry(0.92, 2.75, 6, 12);
    cloakGeo.rotateX(Math.PI * 0.42);
    cloakGeo.translate(0, 0.95, 1.25);
    this.cloakUniforms = { uTime: { value: 0 }, uSpeed: { value: 12 } };
    this.riderCloak = new THREE.Mesh(
      cloakGeo,
      new THREE.ShaderMaterial({
        vertexShader: cloakVertexShader,
        fragmentShader: cloakFragmentShader,
        uniforms: this.cloakUniforms,
        side: THREE.DoubleSide,
      })
    );
    this.riderGroup.add(this.riderCloak);

    this.leftHandAnchor = new THREE.Object3D();
    this.leftHandAnchor.position.set(-0.52, 1.02, -0.42);
    this.riderGroup.add(this.leftHandAnchor);

    this.rightHandAnchor = new THREE.Object3D();
    this.rightHandAnchor.position.set(0.52, 1.02, -0.42);
    this.riderGroup.add(this.rightHandAnchor);

    // Curved Dune Maker Hooks clamped solidly down inside the Tulkun brow armor seams!
    const hookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.68, 0.12),
      new THREE.Vector3(0, 0.25, -0.18),
      new THREE.Vector3(0, 0.72, -0.82),
      new THREE.Vector3(0, 0.18, -1.35),
    ]);
    const hookGeo = new THREE.TubeGeometry(hookCurve, 14, 0.16, 8, false);
    const hookMat = new THREE.MeshStandardMaterial({
      color: '#c9d7de',
      roughness: 0.28,
      metalness: 0.65,
    });

    this.leftHookPivot = new THREE.Group();
    this.leftHookPivot.position.set(-2.38, 2.22, -5.05);
    this.leftHookPivot.add(new THREE.Mesh(hookGeo, hookMat));
    this.root.add(this.leftHookPivot);

    this.rightHookPivot = new THREE.Group();
    this.rightHookPivot.position.set(2.38, 2.22, -5.05);
    this.rightHookPivot.add(new THREE.Mesh(hookGeo, hookMat));
    this.root.add(this.rightHookPivot);

    this.leftHookTip = new THREE.Object3D();
    this.leftHookTip.position.set(0, 0.72, -0.82);
    this.leftHookPivot.add(this.leftHookTip);

    this.rightHookTip = new THREE.Object3D();
    this.rightHookTip.position.set(0, 0.72, -0.82);
    this.rightHookPivot.add(this.rightHookTip);
  }

  _buildDorsalBaseModules() {
    this.baseModules = {};

    // 1. Brass Galley Hearth Brazier & Glowing Cauldron
    const galley = new THREE.Group();
    galley.position.set(0, 2.52, 2.1);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.09, 8, 18), this.brassMat);
    frame.rotation.x = Math.PI / 2;
    galley.add(frame);
    const pot = new THREE.Mesh(new THREE.SphereGeometry(0.54, 14, 10, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.58), this.metalMat);
    galley.add(pot);
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 12, 8),
      new THREE.MeshStandardMaterial({ color: '#ffad52', emissive: '#ff7b1c', emissiveIntensity: 2.2 })
    );
    glow.position.y = 0.06;
    galley.add(glow);
    galley.visible = false;
    this.root.add(galley);
    this.baseModules.galley = galley;

    // 2. Twin Curved Bone-Brass Hook Winch Booms
    const winch = new THREE.Group();
    winch.position.set(0, 2.32, 0.65);
    for (const side of [-1, 1]) {
      const boomCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.9, 0, 0),
        new THREE.Vector3(side * 2.1, 0.75, 0.15),
        new THREE.Vector3(side * 3.1, 1.05, -0.35),
      ]);
      winch.add(new THREE.Mesh(new THREE.TubeGeometry(boomCurve, 12, 0.09, 8, false), this.brassMat));
      const spool = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 8, 16), this.crestBoneMat);
      spool.position.set(side * 1.4, 0.35, 0.25);
      winch.add(spool);
    }
    winch.visible = false;
    this.root.add(winch);
    this.baseModules.winch = winch;

    // 3. Curved Translucent Aether Condenser Sail Fins
    const sail = new THREE.Group();
    sail.position.set(0, 2.18, 4.15);
    const mastCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 2.4, 0.35),
      new THREE.Vector3(0, 4.4, 1.25),
    ]);
    sail.add(new THREE.Mesh(new THREE.TubeGeometry(mastCurve, 12, 0.09, 8, false), this.crestBoneMat));
    const finGeo = buildOrganicWingGeometry();
    for (const side of [-1, 1]) {
      const f = new THREE.Mesh(finGeo, this.wingMat);
      f.scale.set(side * 0.16, 0.22, 0.28);
      f.rotation.z = side * 1.1;
      f.position.set(side * 0.1, 1.8, 0.35);
      sail.add(f);
    }
    sail.visible = false;
    this.root.add(sail);
    this.baseModules.sail = sail;

    // 4. Delicate Bone-Chime Bond Shrine
    const shrine = new THREE.Group();
    shrine.position.set(0, 1.85, 6.4);
    shrine.add(new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.08, 8, 24, Math.PI), this.crestBoneMat));
    for (let i = -1; i <= 1; i++) {
      const chime = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.65 + Math.abs(i) * 0.18, 8), this.biolumeMat);
      chime.position.set(i * 0.34, 0.45, 0);
      shrine.add(chime);
    }
    shrine.visible = false;
    this.root.add(shrine);
    this.baseModules.shrine = shrine;

    // 5. Gilded Inlaid Supercavitation Horn Bands hugging the sculpted horn!
    const hornPlate = new THREE.Group();
    const bands = [
      { z: -9.8, rx: 0.92, ry: 0.85, y: 0.72 },
      { z: -11.6, rx: 0.64, ry: 0.62, y: 0.94 },
      { z: -13.4, rx: 0.38, ry: 0.38, y: 1.22 },
    ];
    for (const b of bands) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(b.rx, 0.075, 8, 24), this.brassMat);
      band.scale.set(1, b.ry / b.rx, 1);
      band.position.set(0, b.y, b.z);
      hornPlate.add(band);
    }
    hornPlate.visible = false;
    this.root.add(hornPlate);
    this.baseModules.hornPlate = hornPlate;

    // 6. Acoustic Aegis Spire — brass-and-ivory pedestal, counter-rotating runic astrolabe rings & crystal core
    const aegis = new THREE.Group();
    aegis.position.set(0, 2.05, 5.2);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.78, 0.34, 8), this.crestBoneMat);
    plinth.position.y = 0.17;
    aegis.add(plinth);

    const waistRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.07, 8, 18), this.brassMat);
    waistRing.rotation.x = Math.PI / 2;
    waistRing.position.y = 0.42;
    aegis.add(waistRing);

    const spireShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.36, 1.15, 8), this.crestBoneMat);
    spireShaft.position.y = 0.92;
    aegis.add(spireShaft);

    const cradleRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.055, 8, 16), this.brassMat);
    cradleRing.rotation.x = Math.PI / 2;
    cradleRing.position.y = 1.48;
    aegis.add(cradleRing);

    const aegisCyanMat = new THREE.MeshStandardMaterial({
      color: '#6ffaf0',
      emissive: '#2cf2e2',
      emissiveIntensity: 1.75,
      roughness: 0.18,
      metalness: 0.35,
    });
    const aegisCoreMat = new THREE.MeshStandardMaterial({
      color: '#ffe59c',
      emissive: '#4cf8e8',
      emissiveIntensity: 2.1,
      roughness: 0.12,
      metalness: 0.2,
    });

    this.aegisOuterRing = new THREE.Group();
    this.aegisOuterRing.position.y = 2.05;
    this.aegisOuterRing.add(new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.065, 8, 28), this.brassMat));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const node = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), aegisCyanMat);
      node.position.set(Math.cos(a) * 1.05, Math.sin(a) * 1.05, 0);
      this.aegisOuterRing.add(node);
    }
    aegis.add(this.aegisOuterRing);

    this.aegisInnerRing = new THREE.Group();
    this.aegisInnerRing.position.y = 2.05;
    this.aegisInnerRing.add(new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.052, 8, 24), aegisCyanMat));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const node = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), this.brassMat);
      node.position.set(Math.cos(a) * 0.76, Math.sin(a) * 0.76, 0);
      this.aegisInnerRing.add(node);
    }
    aegis.add(this.aegisInnerRing);

    this.aegisCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), aegisCoreMat);
    this.aegisCore.scale.set(0.85, 1.45, 0.85);
    this.aegisCore.position.y = 2.05;
    aegis.add(this.aegisCore);

    aegis.visible = false;
    this.root.add(aegis);
    this.baseModules.aegis = aegis;
  }

  _buildBarnacles() {
    this.barnacles = [];
    const barnMat = new THREE.MeshStandardMaterial({ color: '#9ca89c', roughness: 0.92 });
    const spots = [
      [1.8, 3.05, -6.2],
      [-2.0, 2.95, -5.8],
      [2.8, 2.32, -6.9],
      [-2.7, 2.25, -6.4],
      [0.9, 3.22, -7.2],
      [-1.1, 3.18, -6.6],
      [3.35, 1.48, -5.1],
      [-3.25, 1.42, -5.0],
      [1.6, 2.86, -3.6],
      [-1.65, 2.86, -3.5],
    ];
    for (const [x, y, z] of spots) {
      const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), barnMat);
      b.scale.set(1.2, 0.55, 1.2);
      b.position.set(x, y, z);
      b.visible = false;
      this.root.add(b);
      this.barnacles.push(b);
    }
  }

  syncBaseModules(modules) {
    Object.keys(this.baseModules).forEach((key) => {
      const lv = modules[key] || 0;
      const obj = this.baseModules[key];
      obj.visible = lv > 0;
      obj.scale.setScalar(0.88 + lv * 0.1);
    });
  }

  syncBarnacles(cleanliness) {
    this.skinUniforms.uCleanliness.value = Math.max(0, Math.min(1, cleanliness / 100));
    const dirtyRatio = 1.0 - this.skinUniforms.uCleanliness.value;
    const count = Math.round(dirtyRatio * this.barnacles.length);
    for (let i = 0; i < this.barnacles.length; i++) {
      this.barnacles[i].visible = i < count;
    }
    return count;
  }

  setPalette(paletteId) {
    const p = CREATURE_PALETTES[paletteId] || CREATURE_PALETTES.sapphire;
    this.palette = p;
    this.skinUniforms.uBodyColor.value.set(p.body);
    this.skinUniforms.uCrestColor.value.set(p.crest);
    this.skinUniforms.uBellyColor.value.set(p.belly);
    this.skinUniforms.uBiolumeColor.value.set(p.biolume);
    this.wingUniforms.uBaseColor.value.set(p.wingBase);
    this.wingUniforms.uGlowColor.value.set(p.wingGlow);
    this.wingUniforms.uCrestColor.value.set(p.crest);
    this.crestBoneMat.color.set(p.crest);
    this.biolumeMat.color.set(p.biolume);
    this.biolumeMat.emissive.set(p.biolume);
  }

  setRiderVisible(visible) {
    this.riderGroup.visible = visible;
  }

  triggerShieldPulse() {
    this.biolumeBoost = 2.0;
  }

  triggerGrapple(side, worldTarget) {
    const g = side === 'left' ? this.grappleLeft : this.grappleRight;
    g.active = true;
    g.timer = 0.55;
    g.target.copy(worldTarget);
    g.line.mesh.visible = true;
    const hand = side === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
    hand.getWorldPosition(this._tmpA);
    g.line.snap(this._tmpA, g.target);
  }

  getHornWorldPosition(target) {
    return this.hornTipAnchor.getWorldPosition(target);
  }

  getWingtipWorldPositions(leftOut, rightOut) {
    leftOut.set(-18.2, 0.25, 8.2);
    rightOut.set(18.2, 0.25, 8.2);
    this.leftWingPivot.localToWorld(leftOut);
    this.rightWingPivot.localToWorld(rightOut);
  }

  update(dt, time, physics, input, weatherState, bondLevel = 1, underwaterAmount = 0) {
    this.root.position.copy(physics.position);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(physics.pitch, physics.yaw, physics.roll);

    const speed = physics.speed;
    const state = physics.state;
    const inFlight = state === 'SKY_SOAR' || state === 'BREACH_LAUNCH';
    const diving = state === 'DEEP_DIVE';
    const cav = physics.cavitationLevel;

    // Wing posture adapts gracefully across realms + Photo Mode poses
    let targetWingSweep = -0.18;
    let targetDihedral = 0.14;
    let targetFlapAmp = 0.28;
    let flapSpeed = 1.9 + speed * 0.035;

    if (diving) {
      targetWingSweep = -0.68 - cav * 0.24;
      targetDihedral = -0.16;
      targetFlapAmp = 0.16;
      flapSpeed = 1.5;
    } else if (inFlight) {
      targetWingSweep = 0.06;
      targetDihedral = 0.22;
      targetFlapAmp = input.bothHeave ? 1.1 : 0.42;
      flapSpeed = input.bothHeave ? 4.2 : 2.0;
    } else if (state === 'ANCHORED_DRIFT') {
      targetWingSweep = -0.04;
      targetDihedral = -0.04;
      targetFlapAmp = 0.12;
      flapSpeed = 1.2;
    }

    if (this.poseOverride === 'unfurl') {
      targetWingSweep = 0.08;
      targetDihedral = 0.24;
      targetFlapAmp = 0.12;
    } else if (this.poseOverride === 'arch') {
      targetWingSweep = 0.1;
      targetDihedral = 0.36;
    }

    this._wingBeatPhase += dt * flapSpeed;
    const flapAngle =
      inFlight && input.bothHeave
        ? Math.sin(this._wingBeatPhase) * 0.34
        : Math.sin(this._wingBeatPhase) * 0.13;

    const wingLerp = 1.0 - Math.exp(-dt * 4.5);
    this.leftWingPivot.rotation.y += (targetWingSweep - this.leftWingPivot.rotation.y) * wingLerp;
    this.rightWingPivot.rotation.y += (-targetWingSweep - this.rightWingPivot.rotation.y) * wingLerp;
    this.leftWingPivot.rotation.z += (-(targetDihedral + flapAngle) - this.leftWingPivot.rotation.z) * wingLerp;
    this.rightWingPivot.rotation.z += (targetDihedral + flapAngle - this.rightWingPivot.rotation.z) * wingLerp;

    // Smooth GPU spine bending & sinusoidal swim undulation (zero rigid beads!)
    const targetBendYaw = (input.leftPull - input.rightPull) * 0.65;
    this._bendYaw += (targetBendYaw - this._bendYaw) * Math.min(1, dt * 6.0);
    const swimFreq = diving ? 3.2 + speed * 0.05 : inFlight ? 1.6 : 2.3 + speed * 0.025;
    this._swimPhase += dt * swimFreq;
    const swimAmp = cav > 0.25 ? 0.12 : inFlight ? 0.22 : 0.45;
    const archVal = this.poseOverride === 'arch' ? 1.0 : physics.state === 'BREACH_LAUNCH' ? 0.55 : 0.0;

    this.skinUniforms.uTime.value = time;
    this.skinUniforms.uBendYaw.value = this._bendYaw;
    this.skinUniforms.uBendPitch.value = physics.pitch * 0.32;
    this.skinUniforms.uSwimPhase.value = this._swimPhase;
    this.skinUniforms.uSwimAmp.value = swimAmp;
    this.skinUniforms.uArchPose.value = archVal;
    this.skinUniforms.uSunDir.value.copy(weatherState.sunDir);
    this.skinUniforms.uSunColor.value.copy(weatherState.sunColor);
    this.skinUniforms.uHorizonColor.value.copy(weatherState.horizon);
    this.skinUniforms.uUnderwater.value = underwaterAmount;

    const bioTarget =
      weatherState.biolumeIntensity * 1.05 +
      (bondLevel - 1) * 0.08 +
      this.biolumeBoost +
      (this.poseOverride === 'biolume' ? 1.5 : 0.0) +
      cav * 0.85;
    this.biolumeBoost = Math.max(0, this.biolumeBoost - dt * 0.65);
    this.skinUniforms.uBiolume.value = bioTarget;

    this.wingUniforms.uTime.value = time;
    this.wingUniforms.uFlapAmp.value = targetFlapAmp;
    this.wingUniforms.uSunDir.value.copy(weatherState.sunDir);
    this.wingUniforms.uSunColor.value.copy(weatherState.sunColor);
    this.wingUniforms.uHorizonColor.value.copy(weatherState.horizon);
    this.wingUniforms.uBiolume.value = bioTarget;
    this.biolumeMat.emissiveIntensity = 0.8 + bioTarget * 1.7;

    // Position delicate trailing fluke silk ribbons at the GPU-deformed fluke tips!
    const tailWaveY = Math.sin(this._swimPhase - 4.8) * swimAmp * 3.1;
    const tailX = this._bendYaw * Math.pow(0.84, 2) * 7.8;
    const ribbonOffX = 8.4 * Math.cos(this._bendYaw * 0.55);
    this.ribbonLeft.position.set(tailX - ribbonOffX, tailWaveY - 0.15, 33.0);
    this.ribbonRight.position.set(tailX + ribbonOffX, tailWaveY - 0.15, 33.0);

    // Maker Hooks rock visibly backward when pulled
    this.leftHookPivot.rotation.x = input.leftPull * 0.36;
    this.rightHookPivot.rotation.x = input.rightPull * 0.36;
    this.riderGroup.rotation.z = (input.leftPull - input.rightPull) * 0.28;
    this.riderGroup.rotation.x = -input.bothHeave * 0.24 + cav * 0.22;

    this.cloakUniforms.uTime.value = time;
    this.cloakUniforms.uSpeed.value = speed;

    // Animate Acoustic Aegis Spire counter-rotating runic astrolabe rings & crystal core
    if (this.baseModules.aegis && this.baseModules.aegis.visible) {
      this.aegisOuterRing.rotation.y = time * 1.15;
      this.aegisOuterRing.rotation.x = 0.48 + Math.sin(time * 0.7) * 0.14;
      this.aegisInnerRing.rotation.y = -time * 1.65;
      this.aegisInnerRing.rotation.z = 0.65 + Math.cos(time * 0.9) * 0.18;
      this.aegisCore.position.y = 2.05 + Math.sin(time * 2.4) * 0.14;
      this.aegisCore.rotation.y = time * 1.4;
    }

    // Supercavitation vapor cone visibility & shimmer
    this.cavCone.visible = cav > 0.03;
    if (this.cavCone.visible) {
      this.cavUniforms.uTime.value = time;
      this.cavUniforms.uIntensity.value = cav;
      const coneScale = 0.72 + cav * 0.42;
      this.cavCone.scale.set(coneScale, coneScale, 0.85 + cav * 0.35);
    }

    // Underwater bioluminescent bow headlight cone smoothly fades in below 0.25 underwaterAmount
    const targetBowLight = underwaterAmount > 0.25 ? Math.min(1, (underwaterAmount - 0.25) / 0.55) : 0;
    this._bowLightOpacity += (targetBowLight - this._bowLightOpacity) * Math.min(1, dt * 3.5);
    this.bowHeadlight.visible = this._bowLightOpacity > 0.01;
    if (this.bowHeadlight.visible) {
      this.bowLightUniforms.uTime.value = time;
      this.bowLightUniforms.uOpacity.value = this._bowLightOpacity * (0.28 + Math.min(0.14, this.biolumeBoost * 0.06));
    }

    // Update world-space 3D braided tubular Verlet Maker-Hook Reins
    this.root.updateMatrixWorld(true);
    this._windTmp.set(weatherState.windDir.x * weatherState.windSpeed, 0, weatherState.windDir.y * weatherState.windSpeed);
    this.leftHandAnchor.getWorldPosition(this._tmpA);
    this.leftHookTip.getWorldPosition(this._tmpB);
    this.leftRein.update(dt, this._tmpA, this._tmpB, input.leftPull, -8.5, this._windTmp);

    this.rightHandAnchor.getWorldPosition(this._tmpC);
    this.rightHookTip.getWorldPosition(this._tmpD);
    this.rightRein.update(dt, this._tmpC, this._tmpD, input.rightPull, -8.5, this._windTmp);

    // Update harvest grapple tethers
    for (const [g, hand] of [
      [this.grappleLeft, this.leftHandAnchor],
      [this.grappleRight, this.rightHandAnchor],
    ]) {
      if (g.active) {
        g.timer -= dt;
        hand.getWorldPosition(this._tmpA);
        g.line.update(dt, this._tmpA, g.target, 0.92, -2.0, null);
        if (g.timer <= 0) {
          g.active = false;
          g.line.mesh.visible = false;
        }
      }
    }
  }

  shiftOrigin(dx, dz) {
    this.root.position.x -= dx;
    this.root.position.z -= dz;
    for (const r of [this.leftRein, this.rightRein, this.grappleLeft.line, this.grappleRight.line]) {
      for (let i = 0; i < r.nodes.length; i++) {
        r.nodes[i].x -= dx;
        r.nodes[i].z -= dz;
        r.prev[i].x -= dx;
        r.prev[i].z -= dz;
      }
    }
    this.grappleLeft.target.x -= dx;
    this.grappleLeft.target.z -= dz;
    this.grappleRight.target.x -= dx;
    this.grappleRight.target.z -= dz;
  }
}
