import * as THREE from 'three';

const skyVertexShader = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = position;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const skyFragmentShader = /* glsl */ `
  precision highp float;

  varying vec3 vWorldDir;

  uniform float uTime;
  uniform vec2 uWorldOffset;
  uniform vec3 uSunDir;
  uniform vec3 uPlanetDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uCloudColor;
  uniform vec3 uCloudShadow;
  uniform float uCloudCoverage;
  uniform float uCloudDensity;
  uniform float uEclipse;
  uniform float uAurora;
  uniform float uStars;
  uniform float uLightningFlash;
  uniform vec3 uLightningPos;
  uniform vec2 uWindDir;
  uniform float uWindSpeed;
  uniform int uCloudSteps;
  uniform vec3 uOceanDeep;
  uniform vec3 uBiolumeColor;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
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
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.03 + vec3(13.1, 7.7, 5.3);
      a *= 0.48;
    }
    return v;
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p *= 2.07;
      a *= 0.5;
    }
    return v;
  }

  float hgPhase(float cosTheta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.001), 1.5));
  }

  float sampleCloud(vec3 p) {
    float h = clamp((p.y - 240.0) / 360.0, 0.0, 1.0);
    float heightProfile = smoothstep(0.0, 0.22, h) * smoothstep(1.0, 0.62, h);
    vec2 drift = (uWorldOffset * 0.00018) + uWindDir * uTime * (0.015 + uWindSpeed * 0.0009);
    vec3 q = vec3(p.xz * 0.00145 + drift, h * 1.15);
    float base = fbm3(q);
    float detail = noise3(q * 3.2 - vec3(uTime * 0.02, 0.0, 0.0));
    float d = base * 0.82 + detail * 0.22;
    float threshold = mix(0.68, 0.28, uCloudCoverage);
    float density = smoothstep(threshold, threshold + 0.34, d) * heightProfile * uCloudDensity;
    return max(density, 0.0);
  }

  vec3 renderAtmosphere(vec3 rd, float sunDot) {
    float elev = clamp(rd.y, 0.0, 1.0);
    vec3 sky = mix(uHorizon, uZenith, pow(max(elev, 0.0001), 0.56));
    // Mie scattering glow around sun
    float mie = pow(max(sunDot, 0.0), 8.0) * 0.38 + pow(max(sunDot, 0.0), 64.0) * 0.85;
    float horizonGlow = pow(max(1.0 - elev, 0.0001), 5.0) * (0.28 + 0.35 * max(sunDot, 0.0));
    sky += uSunColor * (mie * (1.0 - uEclipse * 0.72) + horizonGlow * 0.22);
    return sky;
  }

  vec4 renderGasGiant(vec3 rd, vec3 pDir, vec3 sDir) {
    // Ray-sphere intersection against giant placed at dist = 3.2, radius = 0.64 (angular ~23 deg)
    vec3 center = pDir * 3.1;
    float radius = 0.60;
    vec3 oc = -center;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float disc = b * b - c;

    // Planetary ring plane tilted relative to sky
    vec3 ringNormal = normalize(vec3(0.28, 0.91, -0.30));
    float denom = dot(rd, ringNormal);
    float tRing = -1.0;
    vec3 ringHit = vec3(0.0);
    if (abs(denom) > 0.0001) {
      tRing = dot(center, ringNormal) / denom;
      if (tRing > 0.0) {
        ringHit = rd * tRing - center;
      }
    }

    float rLen = length(ringHit);
    float innerR = radius * 1.24;
    float outerR = radius * 2.28;
    bool hitRing = (tRing > 0.0 && rLen > innerR && rLen < outerR);
    bool hitPlanet = false;
    float tPlanet = 1e6;
    if (disc > 0.0) {
      float sq = sqrt(disc);
      float tp = -b - sq;
      if (tp > 0.0) {
        hitPlanet = true;
        tPlanet = tp;
      }
    }

    vec3 outCol = vec3(0.0);
    float outAlpha = 0.0;

    // Draw back ring first if behind planet
    if (hitRing && (!hitPlanet || tRing > tPlanet)) {
      float rf = (rLen - innerR) / (outerR - innerR);
      float bands = 0.55 + 0.45 * sin(rf * 44.0) * cos(rf * 19.0);
      float gap = smoothstep(0.02, 0.07, abs(rf - 0.56));
      float fadeEdge = smoothstep(0.0, 0.08, rf) * smoothstep(1.0, 0.88, rf);
      // Analytic planet shadow cast across the rings
      vec3 toSun = normalize(sDir);
      vec3 ocRing = ringHit;
      float sb = dot(ocRing, toSun);
      float sc = dot(ocRing, ocRing) - radius * radius * 0.96;
      float sDisc = sb * sb - sc;
      float shadow = (sb < 0.0 && sDisc > 0.0) ? 0.14 : 1.0;
      vec3 ringBase = mix(vec3(0.76, 0.84, 0.88), vec3(0.92, 0.78, 0.62), rf);
      outCol = ringBase * bands * shadow * mix(1.0, 0.72, uEclipse);
      outAlpha = fadeEdge * gap * (0.48 + 0.25 * uEclipse) * smoothstep(0.01, 0.14, rd.y);
    }

    if (hitPlanet) {
      vec3 hitP = rd * tPlanet;
      vec3 n = normalize(hitP - center);
      float lat = n.y * 0.5 + 0.5;
      float turb = fbm2(vec2(atan(n.z, n.x) * 2.5 + uTime * 0.002, lat * 12.0));
      vec3 bandA = vec3(0.14, 0.34, 0.46);
      vec3 bandB = vec3(0.45, 0.68, 0.72);
      vec3 bandC = vec3(0.78, 0.64, 0.52);
      vec3 albedo = mix(bandA, bandB, smoothstep(0.25, 0.75, sin(lat * 20.0 + turb * 3.0) * 0.5 + 0.5));
      albedo = mix(albedo, bandC, smoothstep(0.62, 0.92, turb) * 0.55);

      float ndl = max(dot(n, sDir), 0.0);
      float rim = pow(max(1.0 - max(dot(n, -rd), 0.0), 0.0001), 3.2);
      vec3 planetCol = albedo * (0.045 + ndl * 1.12 * uSunColor);
      // Atmospheric limb scattering & eclipse corona ring
      vec3 limbColor = mix(uHorizon * 1.2, vec3(1.0, 0.52, 0.24), uEclipse);
      planetCol += limbColor * rim * (0.48 + uEclipse * 1.85);
      float horizonFade = smoothstep(0.0, 0.08, rd.y);
      outCol = mix(outCol, planetCol, horizonFade);
      outAlpha = max(outAlpha, horizonFade * 0.98);
    }

    // Front ring half
    if (hitRing && hitPlanet && tRing < tPlanet) {
      float rf = (rLen - innerR) / (outerR - innerR);
      float bands = 0.55 + 0.45 * sin(rf * 44.0) * cos(rf * 19.0);
      float gap = smoothstep(0.02, 0.07, abs(rf - 0.56));
      float fadeEdge = smoothstep(0.0, 0.08, rf) * smoothstep(1.0, 0.88, rf);
      vec3 ringBase = mix(vec3(0.82, 0.89, 0.92), vec3(0.96, 0.80, 0.64), rf);
      float rAlpha = fadeEdge * gap * 0.66 * smoothstep(0.01, 0.14, rd.y);
      outCol = mix(outCol, ringBase * bands * (0.35 + 0.7 * max(dot(ringNormal, sDir), 0.2)), rAlpha);
      outAlpha = max(outAlpha, rAlpha);
    }

    return vec4(outCol, outAlpha);
  }

  vec4 renderIceMoon(vec3 rd, vec3 sDir) {
    vec3 mDir = normalize(vec3(0.58, 0.36, -0.73));
    vec3 center = mDir * 3.8;
    float radius = 0.16;
    vec3 oc = -center;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float disc = b * b - c;
    if (disc <= 0.0) return vec4(0.0);
    float t = -b - sqrt(disc);
    if (t <= 0.0) return vec4(0.0);
    vec3 n = normalize(rd * t - center);
    float ndl = max(dot(n, sDir), 0.0);
    float cr = fbm2(vec2(n.x * 7.0, n.y * 7.0));
    vec3 col = mix(vec3(0.45, 0.58, 0.68), vec3(0.85, 0.92, 0.96), cr) * (0.05 + ndl * 1.1);
    float alpha = smoothstep(0.02, 0.1, rd.y) * 0.92;
    return vec4(col, alpha);
  }

  void main() {
    vec3 rd = normalize(vWorldDir);
    vec3 sDir = normalize(uSunDir);
    vec3 pDir = normalize(uPlanetDir);
    float sunDot = dot(rd, sDir);

    // Underwater / below-horizon pelagic abyss gradient
    if (rd.y < -0.02) {
      float depthMix = clamp(-rd.y * 2.4, 0.0, 1.0);
      vec3 subCol = mix(uHorizon * 0.25, uOceanDeep * 0.62, depthMix);
      gl_FragColor = vec4(subCol, 1.0);
      return;
    }

    vec3 col = renderAtmosphere(rd, sunDot);

    // Starfield fading in for Eclipse / Ion Gale
    if (uStars > 0.02) {
      vec2 starUv = rd.xz / (rd.y + 0.18) * 115.0;
      float st = hash12(floor(starUv));
      if (st > 0.9962) {
        vec2 fp = fract(starUv) - 0.5;
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.8 + st * 900.0);
        float sCore = smoothstep(0.32, 0.02, length(fp));
        col += vec3(0.84, 0.94, 1.0) * sCore * twinkle * uStars * smoothstep(0.02, 0.28, rd.y);
      }
    }

    // Crisp sun disc & eclipse diamond ring
    float sunDisc = smoothstep(0.9988, 0.99945, sunDot);
    float corona = pow(max(sunDot, 0.0), 140.0) * 1.8 + pow(max(sunDot, 0.0), 28.0) * 0.45;
    col += uSunColor * sunDisc * (3.6 * (1.0 - uEclipse * 0.85));
    col += mix(uSunColor, vec3(1.0, 0.56, 0.22), uEclipse) * corona * (0.65 + uEclipse * 1.25);

    // Analytically ray-traced ringed gas giant & moon
    vec4 giant = renderGasGiant(rd, pDir, sDir);
    col = mix(col, giant.rgb, giant.a);
    vec4 moon = renderIceMoon(rd, sDir);
    if (giant.a < 0.25) {
      col = mix(col, moon.rgb, moon.a);
    }

    // Flowing Alien Aurora Ribbons
    if (uAurora > 0.03 && rd.y > 0.04) {
      float auTime = uTime * 0.09;
      vec2 aUv = rd.xz / (rd.y + 0.24);
      float ribbon = sin(aUv.x * 1.7 + sin(aUv.y * 1.4 + auTime) * 1.9 + auTime * 0.8);
      float curtain = pow(max(1.0 - abs(ribbon), 0.0), 7.0);
      float mask = fbm2(aUv * 0.85 + vec2(auTime * 0.3, -auTime * 0.2));
      float hFade = smoothstep(0.05, 0.26, rd.y) * smoothstep(0.92, 0.34, rd.y);
      vec3 auCol = mix(uBiolumeColor, vec3(0.28, 0.96, 0.68), smoothstep(0.2, 0.65, rd.y));
      col += auCol * curtain * mask * hFade * uAurora * 0.78;
    }

    // Ray-marched volumetric clouds (bounded loop up to 28 steps)
    if (rd.y > 0.02 && uCloudSteps > 0) {
      float invY = 1.0 / max(rd.y, 0.045);
      float tMin = 240.0 * invY;
      float tMax = min(600.0 * invY, 2900.0);
      float dt = (tMax - tMin) / float(uCloudSteps);
      float jitter = hash12(gl_FragCoord.xy + fract(uTime) * 17.0);
      float t = tMin + dt * jitter;

      float transmittance = 1.0;
      vec3 cloudAccum = vec3(0.0);
      float phase = mix(hgPhase(sunDot, 0.62), hgPhase(sunDot, -0.22), 0.35);

      for (int i = 0; i < 28; i++) {
        if (i >= uCloudSteps || transmittance < 0.04) break;
        vec3 p = rd * t;
        float dens = sampleCloud(p);
        if (dens > 0.008) {
          // 3-step Beer-Lambert shadow march toward sun
          float lightDens = 0.0;
          lightDens += sampleCloud(p + sDir * 48.0);
          lightDens += sampleCloud(p + sDir * 108.0);
          float beer = exp(-lightDens * 1.9);
          vec3 directLight = uCloudColor * uSunColor * (0.28 + beer * 1.15) * (0.85 + phase * 1.85);
          vec3 ambient = mix(uCloudShadow, uHorizon * 0.65, smoothstep(260.0, 560.0, p.y));
          vec3 sampleCol = ambient + directLight;

          // Internal 3D storm lightning scattering inside volumetric clouds
          if (uLightningFlash > 0.01) {
            float lDist = length((p + vec3(0.0, 0.0, 0.0)) - (uLightningPos * 0.25));
            float lGlow = uLightningFlash * (1.0 / (1.0 + lDist * lDist * 0.000018));
            sampleCol += vec3(0.75, 0.90, 1.0) * lGlow * 2.1;
          }

          float stepTrans = exp(-dens * dt * 0.0115);
          cloudAccum += transmittance * (1.0 - stepTrans) * sampleCol;
          transmittance *= stepTrans;
        }
        t += dt;
      }

      float cloudFade = smoothstep(0.02, 0.14, rd.y);
      col = mix(col, col * transmittance + cloudAccum, cloudFade);
    }

    // Horizon atmospheric haze soften
    float hBand = exp(-max(rd.y, 0.0) * 14.0);
    col = mix(col, mix(uHorizon, col, 0.35), hBand * 0.55);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSkyDome() {
  const geo = new THREE.SphereGeometry(4200, 40, 28);
  const uniforms = {
    uTime: { value: 0 },
    uWorldOffset: { value: new THREE.Vector2(0, 0) },
    uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
    uPlanetDir: { value: new THREE.Vector3(-0.4, 0.45, -0.78) },
    uZenith: { value: new THREE.Color('#145a8a') },
    uHorizon: { value: new THREE.Color('#7fd4d8') },
    uSunColor: { value: new THREE.Color('#fff1ce') },
    uCloudColor: { value: new THREE.Color('#f9f4e6') },
    uCloudShadow: { value: new THREE.Color('#3f6b84') },
    uCloudCoverage: { value: 0.48 },
    uCloudDensity: { value: 0.72 },
    uEclipse: { value: 0.0 },
    uAurora: { value: 0.05 },
    uStars: { value: 0.06 },
    uLightningFlash: { value: 0.0 },
    uLightningPos: { value: new THREE.Vector3(320, 260, -480) },
    uWindDir: { value: new THREE.Vector2(1, 0) },
    uWindSpeed: { value: 12.0 },
    uCloudSteps: { value: 18 },
    uOceanDeep: { value: new THREE.Color('#04293d') },
    uBiolumeColor: { value: new THREE.Color('#2cf5e8') },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: skyVertexShader,
    fragmentShader: skyFragmentShader,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'PelagiaSkyDome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, uniforms };
}
