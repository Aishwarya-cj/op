// Self-contained, 100% offline WebGL2 glTF 2.0 (.glb) multi-part assembly viewer.
// Features:
// - Smooth frame-rate-independent damped orbit, touch momentum/inertia,
//   2-finger pinch-zoom + gentle pan, and animated reset on double-tap/button.
// - Pre-built VAOs (WebGL2) & zero per-frame typed-array allocations for 60fps.
// - Full TEXCOORD_0 & TEXCOORD_1 support, two-pass alphaMode BLEND decals,
//   sRGB-correct studio showroom lighting, and subtle grounded contact shadow.

export const GLB_VIEWER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: radial-gradient(circle at 50% 42%, #F7F8FA 0%, #ECEEF2 58%, #DFE3E8 100%);
    touch-action: none;
  }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; }
</style>
</head>
<body>
<canvas id="c"></canvas>
<script>
(function() {
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  }) || canvas.getContext('webgl', {
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });

  function post(msg) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(msg));
      }
    } catch (e) {}
  }

  if (!gl) {
    post({ type: 'error', message: 'WebGL is not available on this device.' });
    return;
  }

  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  let hasDerivatives = isWebGL2;
  if (!isWebGL2) {
    gl.getExtension('OES_element_index_uint');
    hasDerivatives = Boolean(gl.getExtension('OES_standard_derivatives'));
  }
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic')
    || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic')
    || gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
  const maxAniso = anisoExt ? Math.min(4, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1) : 1;

  // --- Minimal Mat4 math (column-major, allocation-free hot paths) ---
  function m4Identity() {
    return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  }
  function m4Multiply(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const b0 = b[c*4], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
      o[c*4]   = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
      o[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
      o[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
      o[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
    }
    return o;
  }
  function m4FromTRS(t, r, s) {
    const x = r[0], y = r[1], z = r[2], w = r[3];
    const x2 = x+x, y2 = y+y, z2 = z+z;
    const xx = x*x2, xy = x*y2, xz = x*z2;
    const yy = y*y2, yz = y*z2, zz = z*z2;
    const wx = w*x2, wy = w*y2, wz = w*z2;
    const sx = s[0], sy = s[1], sz = s[2];
    return new Float32Array([
      (1-(yy+zz))*sx, (xy+wz)*sx,     (xz-wy)*sx,     0,
      (xy-wz)*sy,     (1-(xx+zz))*sy, (yz+wx)*sy,     0,
      (xz+wy)*sz,     (yz-wx)*sz,     (1-(xx+yy))*sz, 0,
      t[0],           t[1],           t[2],           1
    ]);
  }
  function m4PerspectiveInto(out, fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1.0 / (near - far);
    out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
    out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
  }
  function m4OrthoInto(out, l, r, b, t, n, f) {
    const lr = 1 / (l - r), bt = 1 / (b - t), nf = 1 / (n - f);
    out[0] = -2 * lr; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = -2 * bt; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = 2 * nf; out[11] = 0;
    out[12] = (l + r) * lr; out[13] = (t + b) * bt; out[14] = (f + n) * nf; out[15] = 1;
  }
  function m4LookAtGeneralInto(out, ex, ey, ez, tx, ty, tz, ux, uy, uz) {
    let zx = ex - tx, zy = ey - ty, zz = ez - tz;
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = uy * zz - uz * zy;
    let xy = uz * zx - ux * zz;
    let xz = ux * zy - uy * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx*ex + xy*ey + xz*ez);
    out[13] = -(yx*ex + yy*ey + yz*ez);
    out[14] = -(zx*ex + zy*ey + zz*ez);
    out[15] = 1;
  }
  function m4LookAtInto(out, ex, ey, ez, tx, ty, tz) {
    m4LookAtGeneralInto(out, ex, ey, ez, tx, ty, tz, 0, 1, 0);
  }
  function transformPoint(m, x, y, z) {
    return [
      m[0]*x + m[4]*y + m[8]*z + m[12],
      m[1]*x + m[5]*y + m[9]*z + m[13],
      m[2]*x + m[6]*y + m[10]*z + m[14],
    ];
  }
  function m3NormalFromM4(m) {
    const a00=m[0],a01=m[1],a02=m[2], a10=m[4],a11=m[5],a12=m[6], a20=m[8],a21=m[9],a22=m[10];
    const b01 = a22*a11 - a12*a21;
    const b11 = -a22*a10 + a12*a20;
    const b21 = a21*a10 - a11*a20;
    let det = a00*b01 + a01*b11 + a02*b21;
    if (!det) return new Float32Array([1,0,0, 0,1,0, 0,0,1]);
    det = 1.0 / det;
    return new Float32Array([
      b01*det, (-a22*a01 + a02*a21)*det, (a12*a01 - a02*a11)*det,
      b11*det, (a22*a00 - a02*a20)*det,  (-a12*a00 + a02*a10)*det,
      b21*det, (-a21*a00 + a01*a20)*det, (a11*a00 - a01*a10)*det
    ]);
  }

  // --- Studio Showroom PBR Shaders (Cook-Torrance GGX + Fresnel-Schlick + Offline Studio IBL) ---
  const VS = (isWebGL2 ? '#version 300 es\\n' : '') + \`
    \${isWebGL2 ? 'in' : 'attribute'} vec3 aPos;
    \${isWebGL2 ? 'in' : 'attribute'} vec3 aNorm;
    \${isWebGL2 ? 'in' : 'attribute'} vec2 aUv0;
    \${isWebGL2 ? 'in' : 'attribute'} vec2 aUv1;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform mat4 uModel;
    uniform mat3 uNormalMat;
    \${isWebGL2 ? 'out' : 'varying'} vec3 vNormal;
    \${isWebGL2 ? 'out' : 'varying'} vec3 vWorldPos;
    \${isWebGL2 ? 'out' : 'varying'} vec2 vUv0;
    \${isWebGL2 ? 'out' : 'varying'} vec2 vUv1;
    void main() {
      vec4 world = uModel * vec4(aPos, 1.0);
      vWorldPos = world.xyz;
      vNormal = normalize(uNormalMat * aNorm);
      vUv0 = aUv0;
      vUv1 = aUv1;
      gl_Position = uProj * uView * world;
    }
  \`;
  const FS = (isWebGL2
    ? '#version 300 es\\n'
    : (hasDerivatives ? '#extension GL_OES_standard_derivatives : enable\\n' : '')
  ) + \`
    precision highp float;
    \${isWebGL2 ? 'in' : 'varying'} vec3 vNormal;
    \${isWebGL2 ? 'in' : 'varying'} vec3 vWorldPos;
    \${isWebGL2 ? 'in' : 'varying'} vec2 vUv0;
    \${isWebGL2 ? 'in' : 'varying'} vec2 vUv1;
    \${isWebGL2 ? 'out vec4 fragColor;' : ''}
    \${isWebGL2 ? '#define texture2D texture' : ''}

    uniform vec4 uBaseColor;
    uniform float uMetallic;
    uniform float uRoughness;
    uniform float uAlphaCutoff;
    uniform vec3 uEmissiveFactor;
    uniform float uNormalScale;
    uniform float uOccStrength;
    uniform float uSpecularFactor;
    uniform vec3 uSpecularColor;
    uniform vec3 uEyePos;

    uniform sampler2D uBaseTex;
    uniform float uHasBaseTex;
    uniform float uBaseTexCoord;

    uniform sampler2D uMRTex;
    uniform float uHasMRTex;
    uniform float uMRTexCoord;

    uniform sampler2D uNormalTex;
    uniform float uHasNormalTex;
    uniform float uNormalTexCoord;

    uniform sampler2D uOccTex;
    uniform float uHasOccTex;
    uniform float uOccTexCoord;

    uniform sampler2D uEmissiveTex;
    uniform float uHasEmissiveTex;
    uniform float uEmissiveTexCoord;

    uniform sampler2D uEnvTex;

    const float PI = 3.14159265359;

    vec2 selectUv(float idx) {
      return idx > 0.5 ? vUv1 : vUv0;
    }

    vec3 srgbToLinear(vec3 c) {
      vec3 lo = c / 12.92;
      vec3 hi = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
      return mix(lo, hi, step(vec3(0.04045), c));
    }

    vec3 linearToSrgb(vec3 c) {
      c = clamp(c, 0.0, 1.0);
      vec3 lo = c * 12.92;
      vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    // Khronos PBR Neutral tone mapper: preserves brand reds, whites, and greys accurately
    vec3 pbrNeutralToneMap(vec3 color) {
      const float startCompression = 0.8 - 0.04;
      const float desaturation = 0.15;
      float x = min(color.r, min(color.g, color.b));
      float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
      color -= offset;
      float peak = max(color.r, max(color.g, color.b));
      if (peak < startCompression) return color;
      const float d = 1.0 - startCompression;
      float newPeak = 1.0 - d * d / (peak + d - startCompression);
      color *= newPeak / peak;
      float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
      return mix(color, vec3(newPeak), g);
    }

    // Cotangent frame normal perturbation without requiring vertex TANGENT attributes
    vec3 perturbNormal(vec3 N, vec3 V, vec2 uv, vec3 mapN, float scale) {
      \${hasDerivatives ? \`
      vec3 posDx = dFdx(vWorldPos);
      vec3 posDy = dFdy(vWorldPos);
      vec2 uvDx = dFdx(uv);
      vec2 uvDy = dFdy(uv);
      vec3 r1 = cross(posDy, N);
      vec3 r2 = cross(N, posDx);
      float det = dot(posDx, r1);
      if (abs(det) < 1e-8) return N;
      float signDet = det < 0.0 ? -1.0 : 1.0;
      vec3 Traw = (r1 * uvDx.x + r2 * uvDy.x) * signDet;
      vec3 Braw = (r1 * uvDx.y + r2 * uvDy.y) * signDet;
      float lenT = length(Traw);
      float lenB = length(Braw);
      if (lenT < 1e-6 || lenB < 1e-6) return N;
      vec3 T = Traw / lenT;
      vec3 B = Braw / lenB;
      vec3 n = mapN * 2.0 - 1.0;
      n.xy *= scale;
      vec3 outN = T * n.x + B * n.y + N * n.z;
      float lenOut = length(outN);
      return lenOut > 1e-6 ? outN / lenOut : N;
      \` : 'return N;'}
    }

    float distributionGGX(float NdotH, float roughness) {
      float a = roughness * roughness;
      float a2 = a * a;
      float denom = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
      return a2 / max(PI * denom * denom, 1e-6);
    }

    float geometrySchlickGGX(float NdotV, float roughness) {
      float r = roughness + 1.0;
      float k = (r * r) / 8.0;
      return NdotV / max(NdotV * (1.0 - k) + k, 1e-5);
    }

    float geometrySmith(float NdotV, float NdotL, float roughness) {
      return geometrySchlickGGX(NdotV, roughness) * geometrySchlickGGX(NdotL, roughness);
    }

    vec3 fresnelSchlick(float cosTheta, vec3 F0) {
      return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
    }

    vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
      return F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
    }

    // Smooth analytical offline studio environment (seam-free, roughness-blurred, linear space)
    vec3 sampleStudioEnv(vec3 dir, float roughness) {
      float y = clamp(dir.y, -1.0, 1.0);
      float hemi = 0.5 + 0.5 * y;
      vec3 floorCol = vec3(0.40, 0.42, 0.46);
      vec3 horizonCol = vec3(0.64, 0.67, 0.72);
      vec3 skyCol = vec3(0.84, 0.87, 0.92);
      vec3 env = y < 0.0
        ? mix(horizonCol, floorCol, clamp(-y, 0.0, 1.0))
        : mix(horizonCol, skyCol, pow(y, 0.7));

      // Soft studio softboxes attenuated by roughness so matte plastic stays clean
      float sharpness = mix(28.0, 2.0, clamp(roughness, 0.0, 1.0));
      float strength = mix(0.42, 0.08, clamp(roughness, 0.0, 1.0));
      vec3 topBox = normalize(vec3(-0.22, 0.94, 0.25));
      vec3 sideBox = normalize(vec3(0.76, 0.42, 0.48));
      vec3 backBox = normalize(vec3(0.18, 0.58, -0.79));
      env += vec3(1.00, 0.99, 0.97) * pow(max(dot(dir, topBox), 0.0), sharpness) * strength;
      env += vec3(0.88, 0.93, 1.00) * pow(max(dot(dir, sideBox), 0.0), sharpness * 0.8) * (strength * 0.55);
      env += vec3(0.92, 0.95, 1.00) * pow(max(dot(dir, backBox), 0.0), sharpness * 0.9) * (strength * 0.48);
      return env;
    }

    // Analytical BRDF LUT approximation (Karis 2014) for split-sum IBL
    vec2 envBRDFApprox(float roughness, float NdotV) {
      const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
      const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
      vec4 r = roughness * c0 + c1;
      float a004 = min(r.x * r.x, exp2(-9.28 * NdotV)) * r.x + r.y;
      return vec2(-1.04, 1.04) * a004 + r.zw;
    }

    vec3 evalDirectLight(vec3 N, vec3 V, vec3 L, vec3 lightColor, vec3 albedo, float metallic, float roughness, vec3 F0) {
      float NdotL = max(dot(N, L), 0.0);
      if (NdotL <= 0.0) return vec3(0.0);
      float NdotV = max(dot(N, V), 1e-4);
      vec3 H = normalize(V + L);
      float NdotH = max(dot(N, H), 0.0);
      float HdotV = max(dot(H, V), 0.0);

      float D = distributionGGX(NdotH, roughness);
      float G = geometrySmith(NdotV, NdotL, roughness);
      vec3 F = fresnelSchlick(HdotV, F0);

      vec3 spec = (D * G * F) / max(4.0 * NdotV * NdotL, 1e-4);
      vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
      vec3 diff = kD * albedo / PI;

      return (diff + spec) * lightColor * NdotL;
    }

    void main() {
      vec4 base = uBaseColor;
      if (uHasBaseTex > 0.5) {
        vec4 texel = texture2D(uBaseTex, selectUv(uBaseTexCoord));
        base.rgb *= srgbToLinear(texel.rgb);
        base.a *= texel.a;
      }
      if (uAlphaCutoff > 0.0 && base.a < uAlphaCutoff) discard;
      if (base.a < 0.01) discard;

      float metallic = clamp(uMetallic, 0.0, 1.0);
      float roughness = clamp(uRoughness, 0.045, 1.0);
      if (uHasMRTex > 0.5) {
        vec4 mrSample = texture2D(uMRTex, selectUv(uMRTexCoord));
        roughness = clamp(roughness * mrSample.g, 0.045, 1.0);
        metallic = clamp(metallic * mrSample.b, 0.0, 1.0);
      }

      vec3 N = normalize(vNormal);
      if (!gl_FrontFacing) N = -N;
      if (uHasNormalTex > 0.5) {
        vec2 nUv = selectUv(uNormalTexCoord);
        vec3 mapN = texture2D(uNormalTex, nUv).rgb;
        N = perturbNormal(N, normalize(uEyePos - vWorldPos), nUv, mapN, uNormalScale);
      }

      float ao = 1.0;
      if (uHasOccTex > 0.5) {
        float occ = texture2D(uOccTex, selectUv(uOccTexCoord)).r;
        ao = mix(1.0, occ, clamp(uOccStrength, 0.0, 1.0));
      }

      vec3 emissive = uEmissiveFactor;
      if (uHasEmissiveTex > 0.5) {
        emissive *= srgbToLinear(texture2D(uEmissiveTex, selectUv(uEmissiveTexCoord)).rgb);
      }

      vec3 V = normalize(uEyePos - vWorldPos);
      float NdotV = max(dot(N, V), 1e-4);

      vec3 dielectricF0 = vec3(0.04) * clamp(uSpecularFactor, 0.0, 1.0);
      vec3 F0 = mix(dielectricF0, base.rgb, metallic);

      // Soft, balanced 3-point product-photography lighting (front-left key, opposite fill, rear rim)
      vec3 keyDir    = normalize(vec3(-0.58, 0.80, 0.65));
      vec3 fillDir   = normalize(vec3(0.76, 0.42, 0.50));
      vec3 rimDir    = normalize(vec3(0.18, 0.62, -0.84));
      vec3 bounceDir = normalize(vec3(0.0, -1.0, 0.25));

      vec3 direct = vec3(0.0);
      direct += evalDirectLight(N, V, keyDir,    vec3(1.26, 1.24, 1.21), base.rgb, metallic, roughness, F0);
      direct += evalDirectLight(N, V, fillDir,   vec3(0.64, 0.68, 0.75), base.rgb, metallic, roughness, F0);
      direct += evalDirectLight(N, V, rimDir,    vec3(0.62, 0.65, 0.70), base.rgb, metallic, roughness, F0);
      direct += evalDirectLight(N, V, bounceDir, vec3(0.30, 0.32, 0.36), base.rgb, metallic, roughness, F0);

      // Smooth linear-space studio IBL (preserves darks, greys, and controlled metallic reflections)
      vec3 F_ibl = fresnelSchlickRoughness(NdotV, F0, roughness);
      vec3 kD_ibl = (vec3(1.0) - F_ibl) * (1.0 - metallic);

      vec3 irradiance = sampleStudioEnv(N, 1.0);
      vec3 diffuseIBL = kD_ibl * base.rgb * irradiance * 0.72;

      vec3 R = reflect(-V, N);
      vec3 prefiltered = sampleStudioEnv(R, roughness);
      vec2 brdf = envBRDFApprox(roughness, NdotV);
      vec3 specularIBL = prefiltered * (F_ibl * brdf.x + brdf.y) * mix(0.85, 0.35, (1.0 - metallic) * roughness);

      vec3 ambient = (diffuseIBL + specularIBL) * ao;
      vec3 linearColor = ambient + direct + emissive;

      vec3 mapped = pbrNeutralToneMap(linearColor);
      \${isWebGL2 ? 'fragColor' : 'gl_FragColor'} = vec4(linearToSrgb(mapped), base.a);
    }
  \`;

  // Shadow-caster depth/contact baker shaders
  const CASTER_VS = \`
    attribute vec3 aPos;
    uniform mat4 uLightVP;
    uniform mat4 uModel;
    varying float vWorldY;
    void main() {
      vec4 world = uModel * vec4(aPos, 1.0);
      vWorldY = world.y;
      gl_Position = uLightVP * world;
    }
  \`;
  const CASTER_FS = \`
    precision mediump float;
    uniform float uFloorY;
    uniform float uContactRange;
    uniform float uMode;
    varying float vWorldY;
    void main() {
      if (uMode > 0.5) {
        float h = max(0.0, vWorldY - uFloorY);
        float c = clamp(1.0 - h / max(uContactRange, 0.01), 0.0, 1.0);
        c = c * c;
        gl_FragColor = vec4(c, c, c, 1.0);
      } else {
        gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      }
    }
  \`;

  // Studio ground plane + soft cast & foot-contact shadow shader
  const SHADOW_VS = \`
    attribute vec2 aQuad;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform mat4 uCastVP;
    uniform mat4 uContactVP;
    uniform vec3 uCenter;
    uniform vec2 uScale;
    varying vec2 vLocal;
    varying vec2 vCastUv;
    varying vec2 vContactUv;
    void main() {
      vLocal = aQuad;
      vec3 pos = vec3(uCenter.x + aQuad.x * uScale.x, uCenter.y, uCenter.z + aQuad.y * uScale.y);
      vec4 cPos = uCastVP * vec4(pos, 1.0);
      vCastUv = cPos.xy * 0.5 + 0.5;
      vec4 kPos = uContactVP * vec4(pos, 1.0);
      vContactUv = kPos.xy * 0.5 + 0.5;
      gl_Position = uProj * uView * vec4(pos, 1.0);
    }
  \`;
  const SHADOW_FS = \`
    precision mediump float;
    uniform sampler2D uCastTex;
    uniform sampler2D uContactTex;
    uniform float uHasShadowMap;
    varying vec2 vLocal;
    varying vec2 vCastUv;
    varying vec2 vContactUv;

    float sampleSoft(sampler2D tex, vec2 uv, float radius) {
      if (uv.x < 0.02 || uv.x > 0.98 || uv.y < 0.02 || uv.y > 0.98) return 0.0;
      float sum = texture2D(tex, uv).r * 0.20;
      sum += texture2D(tex, uv + vec2( radius,  0.0)).r * 0.12;
      sum += texture2D(tex, uv + vec2(-radius,  0.0)).r * 0.12;
      sum += texture2D(tex, uv + vec2( 0.0,  radius)).r * 0.12;
      sum += texture2D(tex, uv + vec2( 0.0, -radius)).r * 0.12;
      float d = radius * 0.707;
      sum += texture2D(tex, uv + vec2( d,  d)).r * 0.08;
      sum += texture2D(tex, uv + vec2(-d,  d)).r * 0.08;
      sum += texture2D(tex, uv + vec2( d, -d)).r * 0.08;
      sum += texture2D(tex, uv + vec2(-d, -d)).r * 0.08;
      return sum;
    }

    void main() {
      float r = length(vLocal);
      float floorMask = smoothstep(1.0, 0.28, r);
      if (floorMask <= 0.001) discard;

      // Subtle light-grey studio floor tone fading seamlessly into the cyclorama
      vec3 floorColor = mix(vec3(0.92, 0.93, 0.95), vec3(0.86, 0.88, 0.90), smoothstep(0.0, 0.85, r));
      float floorAlpha = floorMask * 0.55;

      float shadow = 0.0;
      if (uHasShadowMap > 0.5) {
        float castS = sampleSoft(uCastTex, vCastUv, 0.024);
        float contactS = sampleSoft(uContactTex, vContactUv, 0.011);
        float radialBase = smoothstep(0.65, 0.0, r) * 0.08;
        shadow = clamp(castS * 0.16 + contactS * 0.34 + radialBase, 0.0, 0.44) * floorMask;
      } else {
        shadow = smoothstep(0.85, 0.05, r) * 0.20;
      }

      vec3 shadowTint = vec3(0.10, 0.12, 0.16);
      vec3 outRgb = mix(floorColor, shadowTint, shadow / max(floorAlpha + shadow * (1.0 - floorAlpha), 0.001));
      float outAlpha = clamp(floorAlpha + shadow * (1.0 - floorAlpha), 0.0, 1.0);
      gl_FragColor = vec4(outRgb, outAlpha);
    }
  \`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
    }
    return s;
  }
  function createProgram(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) || 'Program link error');
    }
    return p;
  }

  let prog, shadowProg, casterProg;
  try {
    prog = createProgram(VS, FS);
    shadowProg = createProgram(SHADOW_VS, SHADOW_FS);
    casterProg = createProgram(CASTER_VS, CASTER_FS);
  } catch (e) {
    post({ type: 'error', message: e.message });
    return;
  }

  const loc = {
    aPos: gl.getAttribLocation(prog, 'aPos'),
    aNorm: gl.getAttribLocation(prog, 'aNorm'),
    aUv0: gl.getAttribLocation(prog, 'aUv0'),
    aUv1: gl.getAttribLocation(prog, 'aUv1'),
    uProj: gl.getUniformLocation(prog, 'uProj'),
    uView: gl.getUniformLocation(prog, 'uView'),
    uModel: gl.getUniformLocation(prog, 'uModel'),
    uNormalMat: gl.getUniformLocation(prog, 'uNormalMat'),
    uBaseColor: gl.getUniformLocation(prog, 'uBaseColor'),
    uMetallic: gl.getUniformLocation(prog, 'uMetallic'),
    uRoughness: gl.getUniformLocation(prog, 'uRoughness'),
    uAlphaCutoff: gl.getUniformLocation(prog, 'uAlphaCutoff'),
    uEmissiveFactor: gl.getUniformLocation(prog, 'uEmissiveFactor'),
    uNormalScale: gl.getUniformLocation(prog, 'uNormalScale'),
    uOccStrength: gl.getUniformLocation(prog, 'uOccStrength'),
    uSpecularFactor: gl.getUniformLocation(prog, 'uSpecularFactor'),
    uSpecularColor: gl.getUniformLocation(prog, 'uSpecularColor'),
    uEyePos: gl.getUniformLocation(prog, 'uEyePos'),
    uBaseTex: gl.getUniformLocation(prog, 'uBaseTex'),
    uHasBaseTex: gl.getUniformLocation(prog, 'uHasBaseTex'),
    uBaseTexCoord: gl.getUniformLocation(prog, 'uBaseTexCoord'),
    uMRTex: gl.getUniformLocation(prog, 'uMRTex'),
    uHasMRTex: gl.getUniformLocation(prog, 'uHasMRTex'),
    uMRTexCoord: gl.getUniformLocation(prog, 'uMRTexCoord'),
    uNormalTex: gl.getUniformLocation(prog, 'uNormalTex'),
    uHasNormalTex: gl.getUniformLocation(prog, 'uHasNormalTex'),
    uNormalTexCoord: gl.getUniformLocation(prog, 'uNormalTexCoord'),
    uOccTex: gl.getUniformLocation(prog, 'uOccTex'),
    uHasOccTex: gl.getUniformLocation(prog, 'uHasOccTex'),
    uOccTexCoord: gl.getUniformLocation(prog, 'uOccTexCoord'),
    uEmissiveTex: gl.getUniformLocation(prog, 'uEmissiveTex'),
    uHasEmissiveTex: gl.getUniformLocation(prog, 'uHasEmissiveTex'),
    uEmissiveTexCoord: gl.getUniformLocation(prog, 'uEmissiveTexCoord'),
    uEnvTex: gl.getUniformLocation(prog, 'uEnvTex'),
  };
  const shadowLoc = {
    aQuad: gl.getAttribLocation(shadowProg, 'aQuad'),
    uProj: gl.getUniformLocation(shadowProg, 'uProj'),
    uView: gl.getUniformLocation(shadowProg, 'uView'),
    uCastVP: gl.getUniformLocation(shadowProg, 'uCastVP'),
    uContactVP: gl.getUniformLocation(shadowProg, 'uContactVP'),
    uCenter: gl.getUniformLocation(shadowProg, 'uCenter'),
    uScale: gl.getUniformLocation(shadowProg, 'uScale'),
    uCastTex: gl.getUniformLocation(shadowProg, 'uCastTex'),
    uContactTex: gl.getUniformLocation(shadowProg, 'uContactTex'),
    uHasShadowMap: gl.getUniformLocation(shadowProg, 'uHasShadowMap'),
  };
  const casterLoc = {
    aPos: gl.getAttribLocation(casterProg, 'aPos'),
    uLightVP: gl.getUniformLocation(casterProg, 'uLightVP'),
    uModel: gl.getUniformLocation(casterProg, 'uModel'),
    uFloorY: gl.getUniformLocation(casterProg, 'uFloorY'),
    uContactRange: gl.getUniformLocation(casterProg, 'uContactRange'),
    uMode: gl.getUniformLocation(casterProg, 'uMode'),
  };

  function createShadowTarget(size) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return ok ? { fbo, tex, size } : null;
  }

  const castTarget = createShadowTarget(512);
  const contactTarget = createShadowTarget(256);
  let hasShadowMap = false;
  const castVP = m4Identity();
  const contactVP = m4Identity();

  const shadowQuadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

  const whiteTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, whiteTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]));

  // Procedural offline studio showroom environment texture (128x64 equirectangular + mipmaps)
  function createStudioEnvTexture() {
    const w = 128, h = 64;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h;
      const theta = v * Math.PI;
      const sinT = Math.sin(theta);
      const dy = Math.cos(theta);
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w;
        const phi = (u - 0.5) * 2.0 * Math.PI;
        const dx = sinT * Math.cos(phi);
        const dz = sinT * Math.sin(phi);

        // Base studio gradient (floor -> horizon -> ceiling)
        let r, g, b;
        if (dy < 0.0) {
          const f = Math.min(1, -dy * 1.4);
          r = 0.24 - 0.09 * f;
          g = 0.26 - 0.10 * f;
          b = 0.30 - 0.11 * f;
        } else {
          const s = Math.pow(dy, 0.65);
          r = 0.36 + 0.32 * s;
          g = 0.39 + 0.34 * s;
          b = 0.44 + 0.36 * s;
        }

        // Overhead softbox strip
        if (dy > 0.72 && Math.abs(dx) < 0.55) {
          const box = Math.min(1, (dy - 0.72) / 0.18);
          r += 0.55 * box;
          g += 0.54 * box;
          b += 0.52 * box;
        }
        // Key studio softbox (front-right-top)
        const keyDot = Math.max(0, dx * 0.55 + dy * 0.68 + dz * 0.48);
        if (keyDot > 0.84) {
          const k = Math.pow((keyDot - 0.84) / 0.16, 1.4);
          r += 0.75 * k;
          g += 0.73 * k;
          b += 0.68 * k;
        }
        // Cool fill panel (front-left)
        const fillDot = Math.max(0, dx * -0.78 + dy * 0.35 + dz * 0.52);
        if (fillDot > 0.82) {
          const fl = Math.pow((fillDot - 0.82) / 0.18, 1.5);
          r += 0.36 * fl;
          g += 0.42 * fl;
          b += 0.52 * fl;
        }
        // Crisp rear rim strip
        const rimDot = Math.max(0, dx * -0.20 + dy * 0.58 + dz * -0.79);
        if (rimDot > 0.86) {
          const rm = Math.pow((rimDot - 0.86) / 0.14, 1.4);
          r += 0.48 * rm;
          g += 0.50 * rm;
          b += 0.56 * rm;
        }

        const idx = (y * w + x) * 4;
        data[idx]     = Math.min(255, Math.max(0, Math.round(r * 255)));
        data[idx + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
        data[idx + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
        data[idx + 3] = 255;
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }
  const studioEnvTex = createStudioEnvTexture();

  // --- GLB binary parsing ---
  const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

  function base64ToUint8Array(b64) {
    const binStr = atob(b64);
    const len = binStr.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = binStr.charCodeAt(i);
    return out;
  }

  function readAccessorFloat(gltf, bin, accessorIndex) {
    const acc = gltf.accessors[accessorIndex];
    const bv = gltf.bufferViews[acc.bufferView];
    const numComp = TYPE_COUNT[acc.type];
    const compSize = COMP_SIZE[acc.componentType];
    const stride = bv.byteStride || (numComp * compSize);
    const baseOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const out = new Float32Array(acc.count * numComp);

    for (let i = 0; i < acc.count; i++) {
      const row = baseOffset + i * stride;
      for (let c = 0; c < numComp; c++) {
        const off = row + c * compSize;
        let v = 0;
        if (acc.componentType === 5126) v = dv.getFloat32(off, true);
        else if (acc.componentType === 5123) v = acc.normalized ? dv.getUint16(off, true) / 65535 : dv.getUint16(off, true);
        else if (acc.componentType === 5121) v = acc.normalized ? dv.getUint8(off) / 255 : dv.getUint8(off);
        else if (acc.componentType === 5122) v = acc.normalized ? Math.max(dv.getInt16(off, true) / 32767, -1) : dv.getInt16(off, true);
        else if (acc.componentType === 5120) v = acc.normalized ? Math.max(dv.getInt8(off) / 127, -1) : dv.getInt8(off);
        out[i * numComp + c] = v;
      }
    }
    return out;
  }

  function readIndices(gltf, bin, accessorIndex) {
    const acc = gltf.accessors[accessorIndex];
    const bv = gltf.bufferViews[acc.bufferView];
    const baseOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const compSize = COMP_SIZE[acc.componentType];
    const stride = bv.byteStride || compSize;
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

    if (acc.componentType === 5121) {
      const arr = new Uint16Array(acc.count);
      for (let i = 0; i < acc.count; i++) arr[i] = dv.getUint8(baseOffset + i * stride);
      return { data: arr, glType: gl.UNSIGNED_SHORT, count: acc.count };
    }
    if (acc.componentType === 5123) {
      const arr = new Uint16Array(acc.count);
      for (let i = 0; i < acc.count; i++) arr[i] = dv.getUint16(baseOffset + i * stride, true);
      return { data: arr, glType: gl.UNSIGNED_SHORT, count: acc.count };
    }
    const arr = new Uint32Array(acc.count);
    for (let i = 0; i < acc.count; i++) arr[i] = dv.getUint32(baseOffset + i * stride, true);
    return { data: arr, glType: gl.UNSIGNED_INT, count: acc.count };
  }

  function createTextureFromImageBytes(bytes, mimeType, sampler) {
    return new Promise((resolve) => {
      const blob = new Blob([bytes], { type: mimeType || 'image/png' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        const isPow2 = (v) => (v & (v - 1)) === 0;
        const canRepeat = isWebGL2 || (isPow2(img.width) && isPow2(img.height));
        const wrapS = (sampler && sampler.wrapS) || gl.REPEAT;
        const wrapT = (sampler && sampler.wrapT) || gl.REPEAT;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, canRepeat ? wrapS : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, canRepeat ? wrapT : gl.CLAMP_TO_EDGE);
        if (canRepeat) {
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          if (anisoExt && maxAniso > 1) {
            gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
          }
        } else {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        URL.revokeObjectURL(url);
        resolve(tex);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  let opaqueDrawables = [];
  let blendDrawables = [];
  let glResources = { buffers: [], textures: [], vaos: [] };
  let modelBoundsMap = new Map();
  let hasFramedOnce = false;
  let shadowCenter = new Float32Array([0, 0, 0]);
  let shadowScale = new Float32Array([0.8, 0.8]);

  function disposeScene() {
    if (isWebGL2) {
      for (const v of glResources.vaos) gl.deleteVertexArray(v);
    }
    for (const b of glResources.buffers) gl.deleteBuffer(b);
    for (const t of glResources.textures) gl.deleteTexture(t);
    glResources = { buffers: [], textures: [], vaos: [] };
    opaqueDrawables = [];
    blendDrawables = [];
    modelBoundsMap.clear();
    hasFramedOnce = false;
  }

  async function parseAndAddGlb(bytes, bounds, modelId) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546C67) {
      throw new Error('Invalid GLB file header.');
    }
    let offset = 12;
    let gltf = null;
    let bin = null;
    while (offset + 8 <= bytes.byteLength) {
      const chunkLen = dv.getUint32(offset, true);
      const chunkType = dv.getUint32(offset + 4, true);
      offset += 8;
      if (chunkType === 0x4E4F534A) {
        const text = new TextDecoder('utf-8').decode(bytes.subarray(offset, offset + chunkLen));
        gltf = JSON.parse(text);
      } else if (chunkType === 0x004E4942) {
        bin = bytes.subarray(offset, offset + chunkLen);
      }
      offset += chunkLen;
    }
    if (!gltf || !bin) throw new Error('GLB is missing JSON or binary chunk.');

    const samplers = gltf.samplers || [];
    const textures = gltf.textures || [];
    const images = gltf.images || [];

    const glTextures = [];
    for (const texDef of textures) {
      const imgDef = texDef.source != null ? images[texDef.source] : null;
      const sampler = texDef.sampler != null ? samplers[texDef.sampler] : null;
      if (imgDef && imgDef.bufferView != null) {
        const bv = gltf.bufferViews[imgDef.bufferView];
        const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
        const tex = await createTextureFromImageBytes(slice, imgDef.mimeType, sampler);
        if (tex) glResources.textures.push(tex);
        glTextures.push(tex);
      } else {
        glTextures.push(null);
      }
    }

    const nodes = gltf.nodes || [];
    const meshes = gltf.meshes || [];
    const materials = gltf.materials || [];

    function visitNode(nodeIndex, parentMat) {
      const node = nodes[nodeIndex];
      if (!node) return;
      let localMat;
      if (node.matrix && node.matrix.length === 16) {
        localMat = new Float32Array(node.matrix);
      } else {
        const t = node.translation || [0, 0, 0];
        const r = node.rotation || [0, 0, 0, 1];
        const s = node.scale || [1, 1, 1];
        localMat = m4FromTRS(t, r, s);
      }
      const worldMat = m4Multiply(parentMat, localMat);

      if (node.mesh != null && meshes[node.mesh]) {
        const mesh = meshes[node.mesh];
        const normalMat = m3NormalFromM4(worldMat);

        for (const prim of (mesh.primitives || [])) {
          if (prim.attributes.POSITION == null) continue;

          const mat = prim.material != null ? materials[prim.material] : null;
          const pbr = (mat && mat.pbrMetallicRoughness) || {};
          const baseColor = pbr.baseColorFactor || [1.0, 1.0, 1.0, 1.0];
          const hasMRTex = Boolean(pbr.metallicRoughnessTexture && pbr.metallicRoughnessTexture.index != null);
          const metallic = pbr.metallicFactor != null ? pbr.metallicFactor : (hasMRTex ? 1.0 : 0.0);
          const roughness = pbr.roughnessFactor != null ? pbr.roughnessFactor : (hasMRTex ? 1.0 : 0.85);
          const alphaMode = (mat && mat.alphaMode) || 'OPAQUE';
          const alphaCutoff = alphaMode === 'MASK' ? (mat.alphaCutoff != null ? mat.alphaCutoff : 0.5) : 0.0;
          const emissiveFactor = (mat && mat.emissiveFactor) || [0.0, 0.0, 0.0];
          const specExt = (mat && mat.extensions && mat.extensions.KHR_materials_specular) || null;
          const specularFactor = specExt && specExt.specularFactor != null ? specExt.specularFactor : 1.0;
          const specularColor = (specExt && specExt.specularColorFactor) || [1.0, 1.0, 1.0];

          const pickTex = (info) => {
            if (!info || info.index == null) return { tex: null, uvSet: 0 };
            return { tex: glTextures[info.index] || null, uvSet: info.texCoord || 0 };
          };
          const baseTexInfo = pickTex(pbr.baseColorTexture);
          const mrTexInfo = pickTex(pbr.metallicRoughnessTexture);
          const normalTexInfo = pickTex(mat && mat.normalTexture);
          const normalScale = (mat && mat.normalTexture && mat.normalTexture.scale != null) ? mat.normalTexture.scale : 1.0;
          const occTexInfo = pickTex(mat && mat.occlusionTexture);
          const occStrength = (mat && mat.occlusionTexture && mat.occlusionTexture.strength != null) ? mat.occlusionTexture.strength : 1.0;
          const emissiveTexInfo = pickTex(mat && mat.emissiveTexture);

          const positions = readAccessorFloat(gltf, bin, prim.attributes.POSITION);
          const vertCount = positions.length / 3;
          let normals;
          if (prim.attributes.NORMAL != null) {
            normals = readAccessorFloat(gltf, bin, prim.attributes.NORMAL);
          } else {
            normals = new Float32Array(vertCount * 3);
            for (let i = 0; i < vertCount; i++) normals[i*3 + 1] = 1;
          }

          const uv0 = prim.attributes.TEXCOORD_0 != null
            ? readAccessorFloat(gltf, bin, prim.attributes.TEXCOORD_0)
            : new Float32Array(vertCount * 2);
          const uv1 = prim.attributes.TEXCOORD_1 != null
            ? readAccessorFloat(gltf, bin, prim.attributes.TEXCOORD_1)
            : uv0;

          for (let i = 0; i < positions.length; i += 3) {
            const p = transformPoint(worldMat, positions[i], positions[i+1], positions[i+2]);
            if (p[0] < bounds.min[0]) bounds.min[0] = p[0];
            if (p[1] < bounds.min[1]) bounds.min[1] = p[1];
            if (p[2] < bounds.min[2]) bounds.min[2] = p[2];
            if (p[0] > bounds.max[0]) bounds.max[0] = p[0];
            if (p[1] > bounds.max[1]) bounds.max[1] = p[1];
            if (p[2] > bounds.max[2]) bounds.max[2] = p[2];
          }

          const posBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
          gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

          const normBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
          gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);

          const uv0Buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, uv0Buf);
          gl.bufferData(gl.ARRAY_BUFFER, uv0, gl.STATIC_DRAW);

          let uv1Buf = uv0Buf;
          if (uv1 !== uv0) {
            uv1Buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, uv1Buf);
            gl.bufferData(gl.ARRAY_BUFFER, uv1, gl.STATIC_DRAW);
            glResources.buffers.push(uv1Buf);
          }
          glResources.buffers.push(posBuf, normBuf, uv0Buf);

          let idxBuf = null;
          let idxType = null;
          let drawCount = vertCount;
          if (prim.indices != null) {
            const idx = readIndices(gltf, bin, prim.indices);
            idxBuf = gl.createBuffer();
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx.data, gl.STATIC_DRAW);
            glResources.buffers.push(idxBuf);
            idxType = idx.glType;
            drawCount = idx.count;
          }

          // Pre-build VAO in WebGL2 so draw calls do 1 bind instead of 6+
          let vao = null;
          if (isWebGL2) {
            vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
            gl.enableVertexAttribArray(loc.aPos);
            gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
            gl.enableVertexAttribArray(loc.aNorm);
            gl.vertexAttribPointer(loc.aNorm, 3, gl.FLOAT, false, 0, 0);
            if (loc.aUv0 >= 0) {
              gl.bindBuffer(gl.ARRAY_BUFFER, uv0Buf);
              gl.enableVertexAttribArray(loc.aUv0);
              gl.vertexAttribPointer(loc.aUv0, 2, gl.FLOAT, false, 0, 0);
            }
            if (loc.aUv1 >= 0) {
              gl.bindBuffer(gl.ARRAY_BUFFER, uv1Buf);
              gl.enableVertexAttribArray(loc.aUv1);
              gl.vertexAttribPointer(loc.aUv1, 2, gl.FLOAT, false, 0, 0);
            }
            if (idxBuf) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
            gl.bindVertexArray(null);
            glResources.vaos.push(vao);
          }

          const drawable = {
            modelId: modelId || 'base',
            visible: true,
            vao, posBuf, normBuf, uv0Buf, uv1Buf, idxBuf, idxType, drawCount,
            worldMat, normalMat,
            baseColor: new Float32Array(baseColor),
            metallic,
            roughness,
            alphaMode,
            alphaCutoff,
            emissiveFactor: new Float32Array(emissiveFactor),
            normalScale,
            occStrength,
            specularFactor,
            specularColor: new Float32Array(specularColor),
            baseTex: baseTexInfo.tex,
            baseTexCoord: baseTexInfo.uvSet,
            mrTex: mrTexInfo.tex,
            mrTexCoord: mrTexInfo.uvSet,
            normalTex: normalTexInfo.tex,
            normalTexCoord: normalTexInfo.uvSet,
            occTex: occTexInfo.tex,
            occTexCoord: occTexInfo.uvSet,
            emissiveTex: emissiveTexInfo.tex,
            emissiveTexCoord: emissiveTexInfo.uvSet,
            doubleSided: Boolean(mat && mat.doubleSided),
          };
          if (alphaMode === 'BLEND') blendDrawables.push(drawable);
          else opaqueDrawables.push(drawable);
        }
      }

      if (Array.isArray(node.children)) {
        for (const childIdx of node.children) visitNode(childIdx, worldMat);
      }
    }

    const sceneDef = (gltf.scenes && gltf.scenes[gltf.scene || 0]) || null;
    const roots = (sceneDef && sceneDef.nodes) || [];
    const rootIdentity = m4Identity();
    for (const rootIdx of roots) visitNode(rootIdx, rootIdentity);
  }

  // --- Smooth Damped Camera + Momentum / Inertia + 2-Finger Pinch & Pan ---
  let baseTarget = [0, 0.5, 0];
  let defaultYaw = 0.48;
  let defaultPitch = 0.24;
  let defaultDist = 2.2;
  let modelRadius = 0.8;
  const ENABLE_DAMPING = true;
  const DAMPING_FACTOR = 0.08;
  const ROTATE_SPEED = 0.7;
  const ZOOM_SPEED = 0.8;
  const ENABLE_PAN = false;
  const MIN_PITCH = 0.02;
  const MAX_PITCH = 1.22;
  function clampPitch(p) {
    return Math.max(MIN_PITCH, Math.min(MAX_PITCH, p));
  }

  // Target values (driven immediately by touch/mouse)
  let targetYaw = defaultYaw;
  let targetPitch = defaultPitch;
  let targetDist = defaultDist;
  let targetPanX = 0;
  let targetPanY = 0;

  // Rendered values (smoothly damped toward target values)
  let yaw = defaultYaw;
  let pitch = defaultPitch;
  let dist = defaultDist;
  let panX = 0;
  let panY = 0;

  // Angular inertia velocities (radians/sec)
  let velYaw = 0;
  let velPitch = 0;
  let isInteracting = false;
  let needsRender = true;

  // Reusable per-frame typed arrays (zero GC churn)
  const projMat = new Float32Array(16);
  const viewMat = new Float32Array(16);
  const eyeVec = new Float32Array(3);

  function frameBounds(bounds, snapCamera = true) {
    if (!isFinite(bounds.min[0])) return;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const dx = bounds.max[0] - bounds.min[0];
    const dy = bounds.max[1] - bounds.min[1];
    const dz = bounds.max[2] - bounds.min[2];
    modelRadius = Math.max(Math.hypot(dx, dy, dz) * 0.5, 0.25);
    baseTarget = [cx, cy, cz];
    defaultDist = (modelRadius / Math.sin(Math.PI / 8)) * 1.22;

    shadowCenter[0] = cx;
    shadowCenter[1] = bounds.min[1] - 0.002;
    shadowCenter[2] = cz;
    const floorRadius = Math.max(dx, dz, 0.5) * 1.85;
    shadowScale[0] = floorRadius;
    shadowScale[1] = floorRadius;

    if (snapCamera) {
      // Snap immediately on initial model load, then damp all interactions
      targetYaw = yaw = defaultYaw;
      targetPitch = pitch = defaultPitch;
      targetDist = dist = defaultDist;
      targetPanX = panX = 0;
      targetPanY = panY = 0;
      velYaw = 0;
      velPitch = 0;
    } else {
      targetDist = Math.max(defaultDist * 0.38, Math.min(defaultDist * 2.8, targetDist));
    }
    needsRender = true;
  }

  window.resetCamera = function() {
    targetYaw = defaultYaw;
    targetPitch = defaultPitch;
    targetDist = defaultDist;
    targetPanX = 0;
    targetPanY = 0;
    velYaw = 0;
    velPitch = 0;
    needsRender = true;
  };

  function resize() {
    // Cap DPR at 1.75 for crisp edges AND locked 60fps on high-DPI Android screens
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      needsRender = true;
    }
  }
  window.addEventListener('resize', resize);

  // Touch controls:
  // - 1-finger drag: smooth orbit with momentum on release
  // - 2-finger pinch + drag: smooth zoom + gentle bounded pan
  // - double-tap: smooth animated reset
  let activeTouchMode = null;
  let lastX = 0, lastY = 0, lastMoveTime = 0;
  let lastPinchDist = 0, lastMidX = 0, lastMidY = 0;
  let lastTapTime = 0, touchMoved = false;

  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    velYaw = 0;
    velPitch = 0;
    isInteracting = true;
    touchMoved = false;

    if (e.touches.length === 1) {
      const now = performance.now();
      activeTouchMode = 'orbit';
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
      lastMoveTime = now;
    } else if (e.touches.length === 2) {
      activeTouchMode = 'pinch';
      const t0 = e.touches[0], t1 = e.touches[1];
      lastPinchDist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      lastMidX = (t0.clientX + t1.clientX) * 0.5;
      lastMidY = (t0.clientY + t1.clientY) * 0.5;
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const now = performance.now();
    if (activeTouchMode === 'orbit' && e.touches.length === 1) {
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      const dx = x - lastX;
      const dy = y - lastY;
      const dt = Math.max(0.004, Math.min(0.05, (now - lastMoveTime) * 0.001));
      lastX = x;
      lastY = y;
      lastMoveTime = now;

      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) touchMoved = true;

      const dYaw = -dx * 0.0072 * ROTATE_SPEED;
      const dPitch = dy * 0.0065 * ROTATE_SPEED;
      targetYaw += dYaw;
      targetPitch = clampPitch(targetPitch + dPitch);

      // Low-pass filtered velocity for smooth flick momentum
      const instYaw = dYaw / dt;
      const instPitch = dPitch / dt;
      velYaw = velYaw * 0.55 + Math.max(-6, Math.min(6, instYaw)) * 0.45;
      velPitch = velPitch * 0.55 + Math.max(-4, Math.min(4, instPitch)) * 0.45;
      needsRender = true;
    } else if (e.touches.length === 2) {
      touchMoved = true;
      const t0 = e.touches[0], t1 = e.touches[1];
      const d = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      const midX = (t0.clientX + t1.clientX) * 0.5;
      const midY = (t0.clientY + t1.clientY) * 0.5;

      if (activeTouchMode === 'pinch' && lastPinchDist > 4 && d > 4) {
        const scale = 1.0 + ((lastPinchDist / d) - 1.0) * ZOOM_SPEED;
        targetDist = Math.max(defaultDist * 0.38, Math.min(defaultDist * 2.8, targetDist * scale));

        if (ENABLE_PAN) {
          const panFactor = (targetDist / Math.max(300, canvas.clientHeight)) * 0.75;
          const maxPan = modelRadius * 0.55;
          const minPanY = -modelRadius * 0.35;
          targetPanX = Math.max(-maxPan, Math.min(maxPan, targetPanX - (midX - lastMidX) * panFactor));
          targetPanY = Math.max(minPanY, Math.min(maxPan, targetPanY + (midY - lastMidY) * panFactor));
        }
        needsRender = true;
      }
      lastPinchDist = d;
      lastMidX = midX;
      lastMidY = midY;
      activeTouchMode = 'pinch';
    }
  }, { passive: false });

  canvas.addEventListener('touchend', (e) => {
    if (e.touches.length === 0) {
      const now = performance.now();
      if (!touchMoved && activeTouchMode === 'orbit') {
        if (now - lastTapTime < 280) {
          window.resetCamera();
          lastTapTime = 0;
        } else {
          lastTapTime = now;
        }
      }
      // If user paused before lifting finger, clear momentum
      if (now - lastMoveTime > 70) {
        velYaw = 0;
        velPitch = 0;
      }
      isInteracting = false;
      activeTouchMode = null;
    } else if (e.touches.length === 1) {
      activeTouchMode = 'orbit';
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
      lastMoveTime = performance.now();
      velYaw = 0;
      velPitch = 0;
    }
  });

  // Mouse fallback (emulator / desktop)
  let mouseDown = false;
  canvas.addEventListener('mousedown', (e) => {
    mouseDown = true;
    isInteracting = true;
    velYaw = 0; velPitch = 0;
    lastX = e.clientX; lastY = e.clientY;
    lastMoveTime = performance.now();
  });
  window.addEventListener('mouseup', () => {
    if (!mouseDown) return;
    if (performance.now() - lastMoveTime > 80) {
      velYaw = 0;
      velPitch = 0;
    }
    mouseDown = false;
    isInteracting = false;
  });
  window.addEventListener('mousemove', (e) => {
    if (!mouseDown) return;
    const now = performance.now();
    const dt = Math.max(0.004, Math.min(0.05, (now - lastMoveTime) * 0.001));
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    lastMoveTime = now;
    const dYaw = -dx * 0.0072 * ROTATE_SPEED;
    const dPitch = dy * 0.0065 * ROTATE_SPEED;
    targetYaw += dYaw;
    targetPitch = clampPitch(targetPitch + dPitch);
    const instYaw = Math.max(-6, Math.min(6, dYaw / dt));
    const instPitch = Math.max(-4, Math.min(4, dPitch / dt));
    velYaw = velYaw * 0.55 + instYaw * 0.45;
    velPitch = velPitch * 0.55 + instPitch * 0.45;
    needsRender = true;
  });
  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const unit = e.deltaMode === 1 ? 32 : (e.deltaMode === 2 ? 240 : 1);
    const rawDy = (e.deltaY || 0) * unit;
    if (!rawDy) return;
    const dy = Math.max(-240, Math.min(240, rawDy));
    const zoomFactor = Math.exp(dy * 0.0016 * ZOOM_SPEED);
    targetDist = Math.max(defaultDist * 0.38, Math.min(defaultDist * 2.8, targetDist * zoomFactor));
    velYaw = 0;
    velPitch = 0;
    needsRender = true;
  }, { passive: false, capture: true });

  function bindTexUnit(unit, tex, texLoc, hasLoc, coordLoc, uvSet) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex || whiteTex);
    gl.uniform1i(texLoc, unit);
    gl.uniform1f(hasLoc, tex ? 1.0 : 0.0);
    gl.uniform1f(coordLoc, uvSet || 0);
  }

  function drawItem(d) {
    if (d.doubleSided) gl.disable(gl.CULL_FACE);
    else gl.enable(gl.CULL_FACE);

    gl.uniformMatrix4fv(loc.uModel, false, d.worldMat);
    gl.uniformMatrix3fv(loc.uNormalMat, false, d.normalMat);
    gl.uniform4fv(loc.uBaseColor, d.baseColor);
    gl.uniform1f(loc.uMetallic, d.metallic);
    gl.uniform1f(loc.uRoughness, d.roughness);
    gl.uniform1f(loc.uAlphaCutoff, d.alphaCutoff);
    gl.uniform3fv(loc.uEmissiveFactor, d.emissiveFactor);
    gl.uniform1f(loc.uNormalScale, d.normalScale);
    gl.uniform1f(loc.uOccStrength, d.occStrength);
    gl.uniform1f(loc.uSpecularFactor, d.specularFactor);
    gl.uniform3fv(loc.uSpecularColor, d.specularColor);

    bindTexUnit(0, d.baseTex, loc.uBaseTex, loc.uHasBaseTex, loc.uBaseTexCoord, d.baseTexCoord);
    bindTexUnit(1, d.mrTex, loc.uMRTex, loc.uHasMRTex, loc.uMRTexCoord, d.mrTexCoord);
    bindTexUnit(2, d.normalTex, loc.uNormalTex, loc.uHasNormalTex, loc.uNormalTexCoord, d.normalTexCoord);
    bindTexUnit(3, d.occTex, loc.uOccTex, loc.uHasOccTex, loc.uOccTexCoord, d.occTexCoord);
    bindTexUnit(4, d.emissiveTex, loc.uEmissiveTex, loc.uHasEmissiveTex, loc.uEmissiveTexCoord, d.emissiveTexCoord);

    if (d.vao) {
      gl.bindVertexArray(d.vao);
      if (d.idxBuf) gl.drawElements(gl.TRIANGLES, d.drawCount, d.idxType, 0);
      else gl.drawArrays(gl.TRIANGLES, 0, d.drawCount);
      gl.bindVertexArray(null);
    } else {
      gl.bindBuffer(gl.ARRAY_BUFFER, d.posBuf);
      gl.enableVertexAttribArray(loc.aPos);
      gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, d.normBuf);
      gl.enableVertexAttribArray(loc.aNorm);
      gl.vertexAttribPointer(loc.aNorm, 3, gl.FLOAT, false, 0, 0);

      if (loc.aUv0 >= 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, d.uv0Buf);
        gl.enableVertexAttribArray(loc.aUv0);
        gl.vertexAttribPointer(loc.aUv0, 2, gl.FLOAT, false, 0, 0);
      }
      if (loc.aUv1 >= 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, d.uv1Buf);
        gl.enableVertexAttribArray(loc.aUv1);
        gl.vertexAttribPointer(loc.aUv1, 2, gl.FLOAT, false, 0, 0);
      }

      if (d.idxBuf) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.idxBuf);
        gl.drawElements(gl.TRIANGLES, d.drawCount, d.idxType, 0);
      } else {
        gl.drawArrays(gl.TRIANGLES, 0, d.drawCount);
      }
    }
  }

  function renderShadowPass(target, vpMat, floorY, contactRange, mode) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.size, target.size);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    if (mode > 0.5) {
      const blendMax = isWebGL2 ? gl.MAX : (gl.getExtension('EXT_blend_minmax')?.MAX_EXT || gl.FUNC_ADD);
      gl.enable(gl.BLEND);
      gl.blendEquation(blendMax);
    } else {
      gl.disable(gl.BLEND);
    }
    gl.useProgram(casterProg);
    gl.uniformMatrix4fv(casterLoc.uLightVP, false, vpMat);
    gl.uniform1f(casterLoc.uFloorY, floorY);
    gl.uniform1f(casterLoc.uContactRange, contactRange);
    gl.uniform1f(casterLoc.uMode, mode);
    for (let i = 0; i < opaqueDrawables.length; i++) {
      const d = opaqueDrawables[i];
      if (!d.visible) continue;
      gl.uniformMatrix4fv(casterLoc.uModel, false, d.worldMat);
      gl.bindBuffer(gl.ARRAY_BUFFER, d.posBuf);
      gl.enableVertexAttribArray(casterLoc.aPos);
      gl.vertexAttribPointer(casterLoc.aPos, 3, gl.FLOAT, false, 0, 0);
      if (d.idxBuf) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.idxBuf);
        gl.drawElements(gl.TRIANGLES, d.drawCount, d.idxType, 0);
      } else {
        gl.drawArrays(gl.TRIANGLES, 0, d.drawCount);
      }
    }
    if (mode > 0.5) {
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function bakeShadowMap(bounds) {
    if (!castTarget || !contactTarget || !isFinite(bounds.min[0]) || opaqueDrawables.length === 0) {
      hasShadowMap = false;
      return;
    }
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const dy = Math.max(bounds.max[1] - bounds.min[1], 0.2);

    const orthoProj = new Float32Array(16);
    const lightView = new Float32Array(16);

    // 1. Directional cast shadow from front-left key light onto studio ground
    const castHalf = modelRadius * 1.45;
    const lx = -0.58, ly = 0.80, lz = 0.65;
    const lLen = Math.hypot(lx, ly, lz);
    const lDist = modelRadius * 3.0;
    m4OrthoInto(orthoProj, -castHalf, castHalf, -castHalf, castHalf, 0.05, lDist * 2.5);
    m4LookAtGeneralInto(
      lightView,
      cx + (lx / lLen) * lDist, cy + (ly / lLen) * lDist, cz + (lz / lLen) * lDist,
      cx, cy, cz,
      0, 1, 0
    );
    const cVP = m4Multiply(orthoProj, lightView);
    castVP.set(cVP);
    renderShadowPass(castTarget, castVP, bounds.min[1], dy * 0.25, 0.0);

    // 2. Top-down height-weighted contact shadow for feet, casters & base plinth
    const contactHalf = modelRadius * 1.25;
    m4OrthoInto(orthoProj, -contactHalf, contactHalf, -contactHalf, contactHalf, 0.05, dy * 3.0 + 1.0);
    m4LookAtGeneralInto(
      lightView,
      cx, bounds.max[1] + 0.5, cz,
      cx, bounds.min[1], cz,
      0, 0, -1
    );
    const kVP = m4Multiply(orthoProj, lightView);
    contactVP.set(kVP);
    renderShadowPass(contactTarget, contactVP, bounds.min[1], Math.max(dy * 0.22, 0.06), 1.0);
    hasShadowMap = true;
  }

  let lastFrameTime = performance.now();

  function render(now) {
    const dt = Math.max(0.001, Math.min(0.05, (now - lastFrameTime) * 0.001));
    lastFrameTime = now;

    resize();

    // Apply smooth momentum after finger/mouse release
    if (!isInteracting && (Math.abs(velYaw) > 0.005 || Math.abs(velPitch) > 0.005)) {
      targetYaw += velYaw * dt;
      targetPitch = clampPitch(targetPitch + velPitch * dt);
      const friction = Math.exp(-3.4 * dt);
      velYaw *= friction;
      velPitch *= friction;
      if (Math.abs(velYaw) <= 0.005) velYaw = 0;
      if (Math.abs(velPitch) <= 0.005) velPitch = 0;
      needsRender = true;
    }

    // Frame-rate-independent exponential damping (dampingFactor = 0.08 at 60fps)
    const damp = ENABLE_DAMPING ? (1.0 - Math.pow(1.0 - DAMPING_FACTOR, dt * 60.0)) : 1.0;
    const dyaw = targetYaw - yaw;
    const dpitch = targetPitch - pitch;
    const ddist = targetDist - dist;
    const dpx = targetPanX - panX;
    const dpy = targetPanY - panY;

    if (
      Math.abs(dyaw) > 1e-4 || Math.abs(dpitch) > 1e-4 ||
      Math.abs(ddist) > 1e-4 || Math.abs(dpx) > 1e-4 || Math.abs(dpy) > 1e-4
    ) {
      yaw += dyaw * damp;
      pitch += dpitch * damp;
      dist += ddist * damp;
      panX += dpx * damp;
      panY += dpy * damp;
      needsRender = true;
    } else if (dyaw !== 0 || dpitch !== 0 || ddist !== 0 || dpx !== 0 || dpy !== 0) {
      yaw = targetYaw;
      pitch = targetPitch;
      dist = targetDist;
      panX = targetPanX;
      panY = targetPanY;
      needsRender = true;
    }

    if (needsRender) {
      needsRender = false;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);

      if (opaqueDrawables.length > 0 || blendDrawables.length > 0) {
        const aspect = canvas.width / Math.max(1, canvas.height);
        m4PerspectiveInto(projMat, Math.PI / 4, aspect, Math.max(0.02, defaultDist * 0.01), defaultDist * 20);

        // Compute camera-right vector for screen-aligned 2-finger pan
        const rightX = Math.cos(yaw);
        const rightZ = -Math.sin(yaw);
        const tx = baseTarget[0] + rightX * panX;
        const ty = baseTarget[1] + panY;
        const tz = baseTarget[2] + rightZ * panX;

        const cosP = Math.cos(pitch);
        const ex = tx + dist * cosP * Math.sin(yaw);
        const ey = ty + dist * Math.sin(pitch);
        const ez = tz + dist * cosP * Math.cos(yaw);
        eyeVec[0] = ex; eyeVec[1] = ey; eyeVec[2] = ez;
        m4LookAtInto(viewMat, ex, ey, ez, tx, ty, tz);

        // Pass 0: Studio ground plane + soft cast & foot-contact shadows
        gl.useProgram(shadowProg);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.uniformMatrix4fv(shadowLoc.uProj, false, projMat);
        gl.uniformMatrix4fv(shadowLoc.uView, false, viewMat);
        gl.uniformMatrix4fv(shadowLoc.uCastVP, false, castVP);
        gl.uniformMatrix4fv(shadowLoc.uContactVP, false, contactVP);
        gl.uniform3fv(shadowLoc.uCenter, shadowCenter);
        gl.uniform2fv(shadowLoc.uScale, shadowScale);
        gl.uniform1f(shadowLoc.uHasShadowMap, hasShadowMap ? 1.0 : 0.0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, castTarget ? castTarget.tex : whiteTex);
        gl.uniform1i(shadowLoc.uCastTex, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, contactTarget ? contactTarget.tex : whiteTex);
        gl.uniform1i(shadowLoc.uContactTex, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadBuf);
        gl.enableVertexAttribArray(shadowLoc.aQuad);
        gl.vertexAttribPointer(shadowLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 1: Opaque & MASK geometry
        gl.useProgram(prog);
        gl.uniformMatrix4fv(loc.uProj, false, projMat);
        gl.uniformMatrix4fv(loc.uView, false, viewMat);
        gl.uniform3fv(loc.uEyePos, eyeVec);
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_2D, studioEnvTex);
        gl.uniform1i(loc.uEnvTex, 5);

        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        for (let i = 0; i < opaqueDrawables.length; i++) {
          if (opaqueDrawables[i].visible) drawItem(opaqueDrawables[i]);
        }

        // Pass 2: BLEND decals (logos, control panel labels)
        if (blendDrawables.length > 0) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(-1.0, -1.0);
          for (let i = 0; i < blendDrawables.length; i++) {
            if (blendDrawables[i].visible) drawItem(blendDrawables[i]);
          }
          gl.disable(gl.POLYGON_OFFSET_FILL);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
        }
      }
    }
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);

  // --- Chunked batch transfer bridge ---
  let pendingChunks = new Map();
  let committedModels = [];

  window.clearModels = function() {
    pendingChunks.clear();
    committedModels = [];
    disposeScene();
    needsRender = true;
  };
  window.beginModel = function(id) {
    pendingChunks.set(id, []);
  };
  window.appendModelChunk = function(id, chunk) {
    const list = pendingChunks.get(id);
    if (list) list.push(chunk);
  };
  window.commitModel = function(id) {
    const list = pendingChunks.get(id);
    if (!list) return;
    committedModels.push({ id, b64: list.join('') });
    pendingChunks.delete(id);
  };
  function computeCombinedBounds(activeSet) {
    const bounds = {
      min: [Infinity, Infinity, Infinity],
      max: [-Infinity, -Infinity, -Infinity],
    };
    for (const [id, mb] of modelBoundsMap.entries()) {
      if (activeSet && !activeSet.has(id)) continue;
      if (!isFinite(mb.min[0])) continue;
      for (let i = 0; i < 3; i++) {
        if (mb.min[i] < bounds.min[i]) bounds.min[i] = mb.min[i];
        if (mb.max[i] > bounds.max[i]) bounds.max[i] = mb.max[i];
      }
    }
    return bounds;
  }

  function finalizeAssembly(bounds, activeCount) {
    frameBounds(bounds, !hasFramedOnce);
    hasFramedOnce = true;
    bakeShadowMap(bounds);
    let dimensionsMm = null;
    if (isFinite(bounds.min[0]) && isFinite(bounds.max[0])) {
      const w = Math.round((bounds.max[0] - bounds.min[0]) * 1000);
      const h = Math.round((bounds.max[1] - bounds.min[1]) * 1000);
      const d = Math.round((bounds.max[2] - bounds.min[2]) * 1000);
      if (w > 50 && h > 50 && d > 50) {
        dimensionsMm = { width: w, height: h, depth: d };
      }
    }
    post({ type: 'loaded', drawableCount: activeCount, dimensionsMm });
  }

  window.applyAssembly = async function(activeIds) {
    try {
      const items = committedModels;
      committedModels = [];
      for (const item of items) {
        if (modelBoundsMap.has(item.id)) continue;
        const mb = {
          min: [Infinity, Infinity, Infinity],
          max: [-Infinity, -Infinity, -Infinity],
        };
        const bytes = base64ToUint8Array(item.b64);
        await parseAndAddGlb(bytes, mb, item.id);
        modelBoundsMap.set(item.id, mb);
      }
      const activeSet = new Set(Array.isArray(activeIds) ? activeIds : []);
      let activeCount = 0;
      for (let i = 0; i < opaqueDrawables.length; i++) {
        const vis = activeSet.has(opaqueDrawables[i].modelId);
        opaqueDrawables[i].visible = vis;
        if (vis) activeCount++;
      }
      for (let i = 0; i < blendDrawables.length; i++) {
        const vis = activeSet.has(blendDrawables[i].modelId);
        blendDrawables[i].visible = vis;
        if (vis) activeCount++;
      }
      const bounds = computeCombinedBounds(activeSet);
      finalizeAssembly(bounds, activeCount);
    } catch (e) {
      committedModels = [];
      post({ type: 'error', message: (e && e.message) ? e.message : 'Failed to parse 3D model.' });
    }
  };

  window.finishBatch = async function() {
    try {
      disposeScene();
      const items = committedModels;
      committedModels = [];
      for (const item of items) {
        const mb = {
          min: [Infinity, Infinity, Infinity],
          max: [-Infinity, -Infinity, -Infinity],
        };
        const bytes = base64ToUint8Array(item.b64);
        await parseAndAddGlb(bytes, mb, item.id);
        modelBoundsMap.set(item.id, mb);
      }
      const bounds = computeCombinedBounds(null);
      finalizeAssembly(bounds, opaqueDrawables.length + blendDrawables.length);
    } catch (e) {
      committedModels = [];
      post({ type: 'error', message: (e && e.message) ? e.message : 'Failed to parse 3D model.' });
    }
  };

  post({ type: 'ready' });
})();
</script>
</body>
</html>`;
