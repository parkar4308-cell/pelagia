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

    // Underwater caustic & Beer-Lambert depth veil
    if (uUnderwaterDepth > 0.01) {
      float uw = clamp(uUnderwaterDepth, 0.0, 1.0);
      float depthTint = clamp(0.16 + uw * 0.52, 0.0, 0.68);
      col = mix(col, uDeepTint, depthTint);
      float c1 = sin((uv.x * 14.0 + uTime * 0.8) + sin(uv.y * 11.0 - uTime * 0.6));
      float c2 = cos((uv.y * 16.0 - uTime * 0.7) + cos(uv.x * 13.0 + uTime * 0.9));
      float caustics = pow(max(c1 * c2, 0.0), 3.0);
      col += uCausticColor * caustics * 0.14 * (1.0 - uv.y * 0.3) * uw;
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
