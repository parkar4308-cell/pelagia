import * as THREE from 'three';

const quadVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const brightFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tInput;
  uniform float uThreshold;
  void main() {
    vec3 col = texture2D(tInput, vUv).rgb;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = clamp((lum - uThreshold) / max(0.35, lum), 0.0, 1.0);
    gl_FragColor = vec4(col * soft, 1.0);
  }
`;

const blurFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tInput;
  uniform vec2 uDirection;
  void main() {
    vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
    sum += texture2D(tInput, vUv + uDirection * 1.384615).rgb * 0.316216;
    sum += texture2D(tInput, vUv - uDirection * 1.384615).rgb * 0.316216;
    sum += texture2D(tInput, vUv + uDirection * 3.230769).rgb * 0.070270;
    sum += texture2D(tInput, vUv - uDirection * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const compositeFrag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float uTime;
  uniform float uExposure;
  uniform float uBloomStrength;
  uniform float uSpeedFactor;
  uniform float uCavitation;
  uniform float uWetness;
  uniform float uRain;
  uniform float uUnderwaterDepth;
  uniform vec3 uDeepTint;
  uniform vec3 uCausticColor;
  uniform float uVignette;
  uniform float uGrain;
  uniform int uFilterMode;
  uniform vec2 uSunScreenPos;
  uniform float uSunVisible;
  uniform float uGodRayStrength;
  uniform float uDamageFlash;
  uniform float uShieldFlash;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec2 uv = vUv;
    vec2 centered = uv - 0.5;
    float dist = length(centered);

    // Subtle droplet/rain lens distortion during squalls and breaches
    float dropMask = clamp(uWetness + uRain * 0.55, 0.0, 1.0);
    if (dropMask > 0.02 && uUnderwaterDepth < 0.1) {
      vec2 grid = uv * vec2(18.0, 10.0) + vec2(0.0, uTime * (1.2 + uRain * 1.4));
      vec2 cell = floor(grid);
      vec2 f = fract(grid) - 0.5;
      float rnd = hash12(cell);
      if (rnd > 0.72) {
        vec2 offs = vec2(sin(rnd * 25.0), cos(rnd * 17.0)) * 0.18;
        float drop = smoothstep(0.28, 0.02, length(f - offs));
        uv += (f - offs) * drop * 0.018 * dropMask;
      }
    }

    // Underwater gentle refraction ripple
    if (uUnderwaterDepth > 0.01) {
      float uFade = clamp(uUnderwaterDepth, 0.0, 1.0);
      uv.x += sin(uv.y * 22.0 + uTime * 2.4) * 0.0025 * uFade;
      uv.y += cos(uv.x * 18.0 + uTime * 2.0) * 0.0020 * uFade;
    }

    // Supercavitation & high-speed radial chromatic fringe
    float chroma = (uSpeedFactor * 0.0025 + uCavitation * 0.0068) * smoothstep(0.15, 0.72, dist);
    vec2 caDir = centered * chroma;
    vec3 col;
    if (chroma > 0.0002) {
      col.r = texture2D(tScene, uv + caDir).r;
      col.g = texture2D(tScene, uv).g;
      col.b = texture2D(tScene, uv - caDir).b;
    } else {
      col = texture2D(tScene, uv).rgb;
    }

    vec3 bloom = texture2D(tBloom, uv).rgb;
    col += bloom * uBloomStrength;

    // 10-step radial crepuscular god-rays sampling tBloom toward sun position
    if (uSunVisible > 0.01 && uGodRayStrength > 0.01) {
      vec2 sunDelta = (uSunScreenPos - uv) * (0.72 / 10.0);
      vec2 rayUv = uv;
      float illuminationDecay = 1.0;
      vec3 godRays = vec3(0.0);
      for (int i = 0; i < 10; i++) {
        rayUv += sunDelta;
        vec2 clampedUv = clamp(rayUv, vec2(0.001), vec2(0.999));
        vec3 samp = texture2D(tBloom, clampedUv).rgb;
        godRays += samp * illuminationDecay * 0.145;
        illuminationDecay *= 0.84;
      }
      float sunProx = 1.0 - smoothstep(0.0, 1.35, length(uv - uSunScreenPos));
      vec3 rayTint = mix(vec3(0.50, 0.92, 0.96), vec3(1.0, 0.88, 0.62), smoothstep(0.05, 0.75, uSunScreenPos.y));
      float uwRayScale = mix(1.0, 0.65, clamp(uUnderwaterDepth, 0.0, 1.0));
      col += godRays * rayTint * (0.55 + 0.45 * sunProx) * uSunVisible * uGodRayStrength * uwRayScale;
    }

    // Subnautica-enriched sapphire-emerald depth absorption & dual-layered caustics
    if (uUnderwaterDepth > 0.01) {
      float uw = clamp(uUnderwaterDepth, 0.0, 1.0);
      // Preserve vivid bioluminescent highlights against deep-sea absorption
      float srcLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float bioPreserve = 1.0 - smoothstep(0.65, 1.65, srcLum) * 0.72;
      vec3 abyssGrad = mix(
        uDeepTint * vec3(0.58, 0.76, 1.12),
        mix(uDeepTint, vec3(0.003, 0.052, 0.068), 0.45),
        smoothstep(0.0, 0.95, uv.y)
      );
      float depthTint = clamp(0.14 + uw * 0.50, 0.0, 0.64) * bioPreserve;
      col = mix(col, abyssGrad, depthTint);

      float c1 = sin((uv.x * 14.0 + uTime * 0.85) + sin(uv.y * 11.0 - uTime * 0.62));
      float c2 = cos((uv.y * 16.0 - uTime * 0.74) + cos(uv.x * 13.0 + uTime * 0.92));
      float caustA = pow(max(c1 * c2, 0.0001), 3.0);

      float d1 = sin((uv.x * 23.0 - uv.y * 9.0 - uTime * 1.15) + cos(uv.y * 17.0 + uTime * 0.80));
      float d2 = sin((uv.y * 21.0 + uv.x * 11.0 + uTime * 0.95) - sin(uv.x * 15.0 - uTime * 0.70));
      float caustB = pow(max(d1 * d2, 0.0001), 4.0);

      float caustics = caustA * 0.72 + caustB * 0.55;
      float topFalloff = 1.0 - smoothstep(0.0, 0.95, 1.0 - uv.y) * 0.58;
      col += mix(uCausticColor, vec3(0.32, 0.98, 0.86), 0.35) * caustics * 0.16 * topFalloff * uw;
    }

    // Supercavitation subtle cyan kinetic vignette
    if (uCavitation > 0.01) {
      float ring = smoothstep(0.32, 0.76, dist);
      col += vec3(0.18, 0.78, 0.86) * ring * uCavitation * 0.24;
    }

    // Exposure + ACES Filmic Tone Mapping
    col *= uExposure;
    col = acesFilm(col);

    // Photo Mode studio color grading filters
    if (uFilterMode == 1) {
      // Pandora Vivid
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(lum), col, 1.38);
      col.b = min(1.0, col.b * 1.08);
      col.g = min(1.0, col.g * 1.05);
    } else if (uFilterMode == 2) {
      // Golden Cinema
      col.r = pow(max(col.r, 0.0001), 0.94) * 1.07;
      col.g *= 1.0;
      col.b *= 0.86;
    } else if (uFilterMode == 3) {
      // Biolume Dream
      col = mix(col, vec3(col.r * 0.78, col.g * 1.12, col.b * 1.24), 0.65);
    } else if (uFilterMode == 4) {
      // Obsidian Storm
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(lum), col, 0.52);
      col = pow(max(col, 0.0001), vec3(1.16)) * vec3(0.88, 0.98, 1.08);
    }

    // Vignette
    float vig = 1.0 - smoothstep(0.36, 0.92, dist) * uVignette;
    col *= vig;

    // Combat damage crimson edge pulse
    if (uDamageFlash > 0.01) {
      float dmgPulse = 0.82 + 0.18 * sin(uTime * 18.0);
      float edge = smoothstep(0.26, 0.86, dist);
      col = mix(col, vec3(0.95, 0.11, 0.14), clamp(edge * uDamageFlash * dmgPulse * 0.72, 0.0, 0.78));
    }

    // Luminous golden-cyan acoustic shield ripple edge barrier
    if (uShieldFlash > 0.01) {
      float edge = smoothstep(0.28, 0.84, dist);
      float angle = atan(centered.y, centered.x);
      float ripple = 0.65 + 0.35 * sin(dist * 46.0 - uTime * 14.0 + cos(angle * 8.0) * 1.4);
      vec3 shieldCol = mix(vec3(0.24, 0.96, 0.92), vec3(0.98, 0.84, 0.42), 0.5 + 0.5 * sin(angle * 4.0 + uTime * 3.0));
      col += shieldCol * edge * ripple * clamp(uShieldFlash, 0.0, 1.2) * 0.62;
    }

    // Subtle film grain
    if (uGrain > 0.001) {
      float g = (hash12(vUv * 920.0 + fract(uTime) * 43.0) - 0.5) * uGrain;
      col += g;
    }

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

/**
 * Custom HDR multi-pass WebGL post-processing pipeline with HalfFloat fallback,
 * separable bloom, ACES filmic tone mapping, water droplet distortion,
 * supercavitation fringe, underwater caustic veil, and Photo Mode filters.
 */
export class PostProcessPipeline {
  constructor(renderer, width, height) {
    this.renderer = renderer;
    this.width = Math.max(2, width);
    this.height = Math.max(2, height);
    this.enabled = true;

    const isWebGL2 = renderer.capabilities.isWebGL2;
    const rtType = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const rtOpts = {
      type: rtType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false,
    };

    try {
      this.sceneTarget = new THREE.WebGLRenderTarget(this.width, this.height, rtOpts);
      const bw = Math.max(2, Math.floor(this.width * 0.5));
      const bh = Math.max(2, Math.floor(this.height * 0.5));
      this.bloomA = new THREE.WebGLRenderTarget(bw, bh, { ...rtOpts, depthBuffer: false });
      this.bloomB = new THREE.WebGLRenderTarget(bw, bh, { ...rtOpts, depthBuffer: false });
    } catch {
      this.sceneTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.bloomA = new THREE.WebGLRenderTarget(Math.floor(this.width * 0.5), Math.floor(this.height * 0.5));
      this.bloomB = new THREE.WebGLRenderTarget(Math.floor(this.width * 0.5), Math.floor(this.height * 0.5));
    }

    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.PlaneGeometry(2, 2);

    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: brightFrag,
      uniforms: {
        tInput: { value: null },
        uThreshold: { value: 0.92 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: blurFrag,
      uniforms: {
        tInput: { value: null },
        uDirection: { value: new THREE.Vector2(1 / this.width, 0) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: compositeFrag,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
        tBloom: { value: this.bloomA.texture },
        uTime: { value: 0 },
        uExposure: { value: 1.02 },
        uBloomStrength: { value: 0.65 },
        uSpeedFactor: { value: 0 },
        uCavitation: { value: 0 },
        uWetness: { value: 0 },
        uRain: { value: 0 },
        uUnderwaterDepth: { value: 0 },
        uDeepTint: { value: new THREE.Color('#042638') },
        uCausticColor: { value: new THREE.Color('#2de4d0') },
        uVignette: { value: 0.28 },
        uGrain: { value: 0.025 },
        uFilterMode: { value: 0 },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.75) },
        uSunVisible: { value: 1.0 },
        uGodRayStrength: { value: 0.36 },
        uDamageFlash: { value: 0.0 },
        uShieldFlash: { value: 0.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quadScene = new THREE.Scene();
    this.quadMesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
    this.quadScene.add(this.quadMesh);
  }

  resize(width, height, qualityScale = 1.0) {
    this.width = Math.max(2, Math.floor(width * qualityScale));
    this.height = Math.max(2, Math.floor(height * qualityScale));
    this.sceneTarget.setSize(this.width, this.height);
    const bw = Math.max(2, Math.floor(this.width * 0.5));
    const bh = Math.max(2, Math.floor(this.height * 0.5));
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
  }

  render(scene, camera) {
    const r = this.renderer;
    r.setRenderTarget(this.sceneTarget);
    r.render(scene, camera);

    // Bright extract
    this.brightMat.uniforms.tInput.value = this.sceneTarget.texture;
    this.quadMesh.material = this.brightMat;
    r.setRenderTarget(this.bloomA);
    r.render(this.quadScene, this.orthoCam);

    // Separable Gaussian blur H & V
    const bw = this.bloomA.width;
    const bh = this.bloomA.height;
    this.quadMesh.material = this.blurMat;

    this.blurMat.uniforms.tInput.value = this.bloomA.texture;
    this.blurMat.uniforms.uDirection.value.set(1.8 / bw, 0);
    r.setRenderTarget(this.bloomB);
    r.render(this.quadScene, this.orthoCam);

    this.blurMat.uniforms.tInput.value = this.bloomB.texture;
    this.blurMat.uniforms.uDirection.value.set(0, 1.8 / bh);
    r.setRenderTarget(this.bloomA);
    r.render(this.quadScene, this.orthoCam);

    // Second pass wider soft bloom halo
    this.blurMat.uniforms.tInput.value = this.bloomA.texture;
    this.blurMat.uniforms.uDirection.value.set(3.2 / bw, 0);
    r.setRenderTarget(this.bloomB);
    r.render(this.quadScene, this.orthoCam);

    this.blurMat.uniforms.tInput.value = this.bloomB.texture;
    this.blurMat.uniforms.uDirection.value.set(0, 3.2 / bh);
    r.setRenderTarget(this.bloomA);
    r.render(this.quadScene, this.orthoCam);

    // Final ACES composite to screen
    this.compositeMat.uniforms.tScene.value = this.sceneTarget.texture;
    this.compositeMat.uniforms.tBloom.value = this.bloomA.texture;
    this.quadMesh.material = this.compositeMat;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.orthoCam);
  }

  capturePNG(scene, camera) {
    this.render(scene, camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}
