import * as THREE from 'three';

const oceanVertexShader = /* glsl */ `
  uniform float uWaveTime;
  uniform vec2 uWorldOffset;
  uniform vec4 uWaves[8];
  uniform float uWaveSpeeds[8];
  uniform float uAmpScale;
  uniform float uChopScale;
  uniform vec2 uCenterSnap;

  varying vec3 vWorldPos;
  varying vec3 vWaveNormal;
  varying float vWaveHeight;
  varying float vFoamCrest;
  varying float vDist;

  void main() {
    vec3 basePos = position;
    basePos.x += uCenterSnap.x;
    basePos.z += uCenterSnap.y;

    float wx = basePos.x + uWorldOffset.x;
    float wz = basePos.z + uWorldOffset.y;

    vec3 disp = vec3(0.0);
    vec3 t = vec3(1.0, 0.0, 0.0);
    vec3 b = vec3(0.0, 0.0, 1.0);
    float jac = 1.0;

    for (int i = 0; i < 8; i++) {
      vec4 w = uWaves[i];
      float k = 6.2831853 / w.w;
      float f = k * (w.x * wx + w.y * wz - uWaveSpeeds[i] * uWaveTime);
      float sinF = sin(f);
      float cosF = cos(f);
      float st = w.z * uAmpScale * (i > 3 ? uChopScale : 1.0);
      float a = st / k;

      disp.x += w.x * a * cosF * 0.52;
      disp.z += w.y * a * cosF * 0.52;
      disp.y += a * sinF;

      t.x -= w.x * w.x * st * sinF;
      t.y += w.x * st * cosF;
      t.z -= w.x * w.y * st * sinF;

      b.x -= w.x * w.y * st * sinF;
      b.y += w.y * st * cosF;
      b.z -= w.y * w.y * st * sinF;

      jac -= st * sinF * 0.55;
    }

    vec3 worldP = basePos + disp;
    vWorldPos = worldP;
    vWaveNormal = normalize(cross(b, t));
    vWaveHeight = disp.y;
    vFoamCrest = clamp((0.58 - jac) * 2.2, 0.0, 1.0);
    vDist = length(worldP.xz - cameraPosition.xz);

    gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);
  }
`;

const oceanFragmentShader = /* glsl */ `
  precision highp float;

  varying vec3 vWorldPos;
  varying vec3 vWaveNormal;
  varying float vWaveHeight;
  varying float vFoamCrest;
  varying float vDist;

  uniform float uWaveTime;
  uniform vec2 uWorldOffset;
  uniform vec3 uSunDir;
  uniform vec3 uPlanetDir;
  uniform vec3 uSunColor;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uCloudColor;
  uniform vec3 uOceanDeep;
  uniform vec3 uOceanShallow;
  uniform vec3 uSssColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uFoamTint;
  uniform vec3 uBiolumeColor;
  uniform float uBiolumeIntensity;
  uniform float uEclipse;
  uniform float uLightningFlash;
  uniform vec3 uLightningPos;

  // 64-entry ring buffer for wakes, splash rings & bioluminescent dinoflagellate trails
  uniform vec4 uWakePoints[64];
  uniform vec3 uSonarOrigin;
  uniform float uSonarRadius;
  uniform float uSonarAlpha;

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

  float fbmMicro(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = p * 2.13 + vec2(4.2, 8.7);
      a *= 0.48;
    }
    return v;
  }

  vec3 sampleReflectedSky(vec3 r) {
    float elev = clamp(r.y, 0.0, 1.0);
    vec3 sky = mix(uHorizon, uZenith, pow(max(elev, 0.0001), 0.52));
    float sDot = max(dot(r, normalize(uSunDir)), 0.0);
    sky += uSunColor * (pow(sDot, 10.0) * 0.42 + pow(sDot, 180.0) * 2.9 * (1.0 - uEclipse * 0.6));

    // Analytically reflected ringed gas giant glow
    float pDot = max(dot(r, normalize(uPlanetDir)), 0.0);
    float planetDisc = smoothstep(0.96, 0.985, pDot);
    vec3 giantTint = mix(vec3(0.45, 0.72, 0.78), vec3(0.95, 0.55, 0.25), uEclipse);
    sky = mix(sky, giantTint * 0.95, planetDisc * 0.55);

    // Subtle reflected cloud streaks
    if (r.y > 0.03) {
      vec2 cuv = r.xz / (r.y + 0.28) * 1.15 + uWaveTime * 0.012;
      float cf = smoothstep(0.48, 0.78, fbmMicro(cuv));
      sky = mix(sky, uCloudColor * 0.85, cf * 0.36 * smoothstep(0.03, 0.2, r.y));
    }

    // Lightning flash sky reflection
    if (uLightningFlash > 0.01) {
      sky += vec3(0.76, 0.90, 1.0) * uLightningFlash * 0.75;
    }

    return sky;
  }

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 sunD = normalize(uSunDir);
    vec2 wp = vWorldPos.xz + uWorldOffset;

    // 3-octave drifting micro-normal detail faded smoothly with distance
    float detailFade = 1.0 - smoothstep(45.0, 620.0, vDist);
    vec2 uv1 = wp * 0.22 + vec2(uWaveTime * 0.14, -uWaveTime * 0.09);
    vec2 uv2 = wp * 0.53 + vec2(-uWaveTime * 0.19, uWaveTime * 0.13);
    float e = 0.22;
    float h0 = fbmMicro(uv1) * 0.65 + fbmMicro(uv2) * 0.35;
    float hx = fbmMicro(uv1 + vec2(e, 0.0)) * 0.65 + fbmMicro(uv2 + vec2(e, 0.0)) * 0.35;
    float hz = fbmMicro(uv1 + vec2(0.0, e)) * 0.65 + fbmMicro(uv2 + vec2(0.0, e)) * 0.35;
    vec3 microN = normalize(vec3((h0 - hx) * 1.9, 1.0, (h0 - hz) * 1.9));

    vec3 N = normalize(vWaveNormal + vec3(microN.x, 0.0, microN.z) * (0.28 * detailFade));

    // ---- UNDERWATER UNDERSIDE BRANCH (Snell's Window!) ----
    if (!gl_FrontFacing) {
      vec3 uN = -N;
      float cosI = clamp(dot(V, uN), 0.0, 1.0);
      // Critical angle for water->air ~48.6 deg -> cos ~0.66
      float snell = smoothstep(0.56, 0.78, cosI);
      float glint = pow(max(dot(reflect(-V, uN), sunD), 0.0), 16.0);
      vec3 refractedSky = mix(uHorizon, uSunColor, 0.35) * (1.1 + glint * 0.8);
      vec3 internalRefl = mix(uOceanDeep * 0.45, uOceanShallow * 0.55, h0);
      vec3 underCol = mix(internalRefl, refractedSky, snell);
      // Shimmering caustic edge along Snell's boundary
      float edgeRing = smoothstep(0.52, 0.66, cosI) * smoothstep(0.84, 0.66, cosI);
      underCol += uSssColor * edgeRing * (0.35 + h0 * 0.45);
      float uFog = 1.0 - exp(-vDist * 0.011);
      underCol = mix(underCol, uOceanDeep * 0.65, clamp(uFog, 0.0, 1.0));
      gl_FragColor = vec4(underCol, 1.0);
      return;
    }

    // ---- ABOVE-WATER OPTICS ----
    float ndv = clamp(dot(N, V), 0.001, 1.0);
    // Schlick Fresnel with seawater F0 = 0.02
    float fresnel = 0.02 + 0.98 * pow(max(1.0 - ndv, 0.0001), 4.6);

    // Analytical ray-traced reflection
    vec3 R = reflect(-V, N);
    R.y = max(R.y, 0.015);
    vec3 refl = sampleReflectedSky(R);

    // Beer-Lambert shallow/deep absorption & backlit subsurface scattering
    float crestMask = smoothstep(-0.8, 3.2, vWaveHeight);
    vec3 bodyCol = mix(uOceanDeep, uOceanShallow, crestMask * 0.62 + 0.14);
    float sssPower = pow(max(dot(V, -sunD + N * 0.42), 0.0), 3.0);
    vec3 sss = uSssColor * sssPower * (0.38 + crestMask * 0.92) * (1.0 - uEclipse * 0.55);

    vec3 col = mix(bodyCol + sss, refl, clamp(fresnel * 1.06, 0.0, 0.96));

    // Crisp sun specular sparkle
    vec3 H = normalize(V + sunD);
    float specTight = pow(max(dot(N, H), 0.0), 380.0) * 3.8;
    float specBroad = pow(max(dot(N, H), 0.0), 42.0) * 0.36;
    col += uSunColor * (specTight + specBroad) * (1.0 - uEclipse * 0.62);

    // Storm lightning surface glint
    if (uLightningFlash > 0.01) {
      vec3 toBolt = normalize(uLightningPos - vWorldPos);
      float lSpec = pow(max(dot(R, toBolt), 0.0), 22.0);
      col += vec3(0.75, 0.92, 1.0) * lSpec * uLightningFlash * 1.4;
    }

    // Whitecap lace foam on steep crests
    float lace = fbmMicro(wp * 0.46 + uWaveTime * 0.25);
    float foam = smoothstep(0.28, 0.85, vFoamCrest * (0.55 + lace * 0.85));
    col = mix(col, uFoamTint, foam * 0.78);

    // GPU wake trail & bioluminescent dinoflagellate ring buffer
    float wakeFoam = 0.0;
    float wakeGlow = 0.0;
    if (vDist < 420.0) {
      for (int i = 0; i < 64; i++) {
        vec4 wk = uWakePoints[i];
        if (wk.w <= 0.01) continue;
        vec2 dVec = vWorldPos.xz - wk.xy;
        float distSq = dot(dVec, dVec);
        float radius = 3.2 + wk.z * 9.5;
        if (distSq < radius * radius * 2.2) {
          float d = sqrt(distSq);
          float ring = smoothstep(radius, radius * 0.18, d) * wk.w;
          float ripple = 0.55 + 0.45 * sin(d * 1.8 - wk.z * 7.5);
          wakeFoam = max(wakeFoam, ring * ripple);
          wakeGlow += ring * (0.45 + 0.55 * ripple) * 0.55;
        }
      }
      wakeFoam = clamp(wakeFoam * (0.65 + lace * 0.55), 0.0, 0.92);
      col = mix(col, uFoamTint, wakeFoam * 0.68);
      col += uBiolumeColor * clamp(wakeGlow, 0.0, 2.2) * (0.28 + uBiolumeIntensity * 1.38);
    }

    // Expanding Whale-Song Sonar Pulse Ring
    if (uSonarAlpha > 0.01) {
      float sd = length(vWorldPos.xz - uSonarOrigin.xz);
      float band = exp(-abs(sd - uSonarRadius) * 0.095);
      col += uBiolumeColor * band * uSonarAlpha * 2.1;
    }

    // Atmospheric distance fog seamlessly melting into sky horizon
    float fogFactor = 1.0 - exp(-pow(vDist * uFogDensity, 1.55));
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Builds a high-density radial concentric ocean mesh (fine triangles near
 * camera, broad quads out to the 3800m horizon).
 */
function buildRadialOceanGeometry(radialSteps = 120, angularSteps = 116, maxRadius = 3800) {
  const positions = [];
  const indices = [];

  // Center vertex
  positions.push(0, 0, 0);

  for (let r = 1; r <= radialSteps; r++) {
    const t = r / radialSteps;
    // Cubic concentration gives razor-sharp waves near the leviathan
    const radius = maxRadius * Math.pow(t, 2.65);
    for (let a = 0; a < angularSteps; a++) {
      const ang = (a / angularSteps) * Math.PI * 2;
      positions.push(Math.cos(ang) * radius, 0, Math.sin(ang) * radius);
    }
  }

  // Center fan
  for (let a = 0; a < angularSteps; a++) {
    const next = (a + 1) % angularSteps;
    indices.push(0, 1 + next, 1 + a);
  }

  // Outer rings
  for (let r = 1; r < radialSteps; r++) {
    const ringStart = 1 + (r - 1) * angularSteps;
    const nextRingStart = 1 + r * angularSteps;
    for (let a = 0; a < angularSteps; a++) {
      const next = (a + 1) % angularSteps;
      const v0 = ringStart + a;
      const v1 = ringStart + next;
      const v2 = nextRingStart + a;
      const v3 = nextRingStart + next;
      indices.push(v0, v1, v3);
      indices.push(v0, v3, v2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export const WAKE_BUFFER_SIZE = 64;

export function createOceanSurface(waveField) {
  const geo = buildRadialOceanGeometry(120, 116, 3800);
  const wakePoints = [];
  for (let i = 0; i < WAKE_BUFFER_SIZE; i++) {
    wakePoints.push(new THREE.Vector4(0, 0, 10, 0));
  }

  const uniforms = {
    uWaveTime: { value: 0 },
    uWorldOffset: { value: waveField.worldOffset },
    uWaves: { value: waveField.waveUniforms },
    uWaveSpeeds: { value: waveField.waveSpeeds },
    uAmpScale: { value: 1.0 },
    uChopScale: { value: 1.0 },
    uCenterSnap: { value: new THREE.Vector2(0, 0) },
    uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
    uPlanetDir: { value: new THREE.Vector3(-0.4, 0.45, -0.78) },
    uSunColor: { value: new THREE.Color('#fff1ce') },
    uZenith: { value: new THREE.Color('#145a8a') },
    uHorizon: { value: new THREE.Color('#7fd4d8') },
    uCloudColor: { value: new THREE.Color('#f9f4e6') },
    uOceanDeep: { value: new THREE.Color('#04293d') },
    uOceanShallow: { value: new THREE.Color('#0b7b82') },
    uSssColor: { value: new THREE.Color('#29e0be') },
    uFogColor: { value: new THREE.Color('#7ac7cf') },
    uFogDensity: { value: 0.00028 },
    uFoamTint: { value: new THREE.Color('#eef9fb') },
    uBiolumeColor: { value: new THREE.Color('#2cf5e8') },
    uBiolumeIntensity: { value: 0.14 },
    uEclipse: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uLightningPos: { value: new THREE.Vector3(320, 260, -480) },
    uWakePoints: { value: wakePoints },
    uSonarOrigin: { value: new THREE.Vector3() },
    uSonarRadius: { value: 0.0 },
    uSonarAlpha: { value: 0.0 },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: oceanVertexShader,
    fragmentShader: oceanFragmentShader,
    uniforms,
    side: THREE.DoubleSide,
    transparent: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'PelagiaOceanSurface';
  mesh.frustumCulled = false;

  let wakeCursor = 0;

  function emitWake(x, z, intensity = 1.0) {
    wakePoints[wakeCursor].set(x, z, 0.0, intensity);
    wakeCursor = (wakeCursor + 1) % WAKE_BUFFER_SIZE;
  }

  function updateWakes(dt) {
    for (let i = 0; i < WAKE_BUFFER_SIZE; i++) {
      const wp = wakePoints[i];
      if (wp.w > 0) {
        wp.z += dt;
        wp.w = Math.max(0, wp.w - dt * 0.22);
      }
    }
  }

  function shiftOrigin(dx, dz) {
    for (let i = 0; i < WAKE_BUFFER_SIZE; i++) {
      if (wakePoints[i].w > 0) {
        wakePoints[i].x -= dx;
        wakePoints[i].y -= dz;
      }
    }
    uniforms.uSonarOrigin.value.x -= dx;
    uniforms.uSonarOrigin.value.z -= dz;
  }

  return { mesh, uniforms, emitWake, updateWakes, shiftOrigin };
}
