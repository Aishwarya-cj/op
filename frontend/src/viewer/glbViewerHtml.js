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
    background: radial-gradient(circle at 50% 38%, #FFFFFF 0%, #EEF2F7 65%, #E1E7F0 100%);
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
  if (!isWebGL2) {
    gl.getExtension('OES_element_index_uint');
  }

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
  function m4LookAtInto(out, ex, ey, ez, tx, ty, tz) {
    let zx = ex - tx, zy = ey - ty, zz = ez - tz;
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    // up = (0, 1, 0)
    let xx = zz, xy = 0, xz = -zx;
    len = Math.hypot(xx, xz) || 1;
    xx /= len; xz /= len;
    const yx = zy * xz;
    const yy = zz * xx - zx * xz;
    const yz = -zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx*ex + xy*ey + xz*ez);
    out[13] = -(yx*ex + yy*ey + yz*ez);
    out[14] = -(zx*ex + zy*ey + zz*ez);
    out[15] = 1;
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

  // --- Studio Showroom Shaders ---
  const VS = \`
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec2 aUv;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform mat4 uModel;
    uniform mat3 uNormalMat;
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    void main() {
      vec4 world = uModel * vec4(aPos, 1.0);
      vWorldPos = world.xyz;
      vNormal = normalize(uNormalMat * aNorm);
      vUv = aUv;
      gl_Position = uProj * uView * world;
    }
  \`;
  const FS = \`
    precision highp float;
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    uniform vec4 uBaseColor;
    uniform sampler2D uTex;
    uniform float uHasTex;
    uniform float uRoughness;
    uniform float uAlphaCutoff;
    uniform vec3 uEyePos;

    vec3 srgbToLinear(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(2.2));
    }
    vec3 linearToSrgb(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
    }
    vec3 acesToneMap(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    void main() {
      vec4 base = uBaseColor;
      if (uHasTex > 0.5) {
        vec4 texel = texture2D(uTex, vUv);
        base.rgb *= srgbToLinear(texel.rgb);
        base.a *= texel.a;
      }
      if (uAlphaCutoff > 0.0 && base.a < uAlphaCutoff) discard;
      if (base.a < 0.01) discard;

      vec3 N = normalize(vNormal);
      if (!gl_FrontFacing) N = -N;
      vec3 V = normalize(uEyePos - vWorldPos);

      float hemi = 0.5 + 0.5 * N.y;
      vec3 skyColor = vec3(0.82, 0.85, 0.90);
      vec3 groundColor = vec3(0.42, 0.44, 0.48);
      vec3 ambient = mix(groundColor, skyColor, hemi) * 0.72;

      vec3 keyDir = normalize(vec3(0.55, 0.85, 0.70));
      float keyDiff = max(dot(N, keyDir), 0.0);

      vec3 fillDir = normalize(vec3(-0.75, 0.45, 0.50));
      float fillDiff = max(dot(N, fillDir), 0.0);

      vec3 rimDir = normalize(vec3(-0.20, 0.65, -0.85));
      float rimDiff = max(dot(N, rimDir), 0.0);

      float camFill = max(dot(N, V), 0.0);

      float rough = clamp(uRoughness, 0.15, 0.95);
      float shininess = mix(96.0, 12.0, rough);
      float specStrength = mix(0.28, 0.06, rough);
      vec3 Hkey = normalize(keyDir + V);
      vec3 Hfill = normalize(fillDir + V);
      float spec = (pow(max(dot(N, Hkey), 0.0), shininess) * 0.85
                  + pow(max(dot(N, Hfill), 0.0), shininess * 0.7) * 0.35) * specStrength;

      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0) * (1.0 - rough) * 0.10;

      vec3 diffuseLight = ambient
        + vec3(1.00, 0.99, 0.97) * (keyDiff * 0.85)
        + vec3(0.88, 0.92, 1.00) * (fillDiff * 0.42)
        + vec3(0.92, 0.95, 1.00) * (rimDiff * 0.36)
        + vec3(0.95, 0.96, 0.98) * (camFill * 0.22);

      vec3 linearColor = base.rgb * diffuseLight + vec3(spec + fresnel);
      vec3 mapped = acesToneMap(linearColor * 1.05);
      gl_FragColor = vec4(linearToSrgb(mapped), base.a);
    }
  \`;

  // Soft studio contact shadow disc shader
  const SHADOW_VS = \`
    attribute vec2 aQuad;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform vec3 uCenter;
    uniform vec2 uScale;
    varying vec2 vLocal;
    void main() {
      vLocal = aQuad;
      vec3 pos = vec3(uCenter.x + aQuad.x * uScale.x, uCenter.y, uCenter.z + aQuad.y * uScale.y);
      gl_Position = uProj * uView * vec4(pos, 1.0);
    }
  \`;
  const SHADOW_FS = \`
    precision mediump float;
    varying vec2 vLocal;
    void main() {
      float r = length(vLocal);
      float alpha = smoothstep(1.0, 0.05, r);
      alpha = alpha * alpha * 0.18;
      gl_FragColor = vec4(0.08, 0.12, 0.18, alpha);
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

  let prog, shadowProg;
  try {
    prog = createProgram(VS, FS);
    shadowProg = createProgram(SHADOW_VS, SHADOW_FS);
  } catch (e) {
    post({ type: 'error', message: e.message });
    return;
  }

  const loc = {
    aPos: gl.getAttribLocation(prog, 'aPos'),
    aNorm: gl.getAttribLocation(prog, 'aNorm'),
    aUv: gl.getAttribLocation(prog, 'aUv'),
    uProj: gl.getUniformLocation(prog, 'uProj'),
    uView: gl.getUniformLocation(prog, 'uView'),
    uModel: gl.getUniformLocation(prog, 'uModel'),
    uNormalMat: gl.getUniformLocation(prog, 'uNormalMat'),
    uBaseColor: gl.getUniformLocation(prog, 'uBaseColor'),
    uTex: gl.getUniformLocation(prog, 'uTex'),
    uHasTex: gl.getUniformLocation(prog, 'uHasTex'),
    uRoughness: gl.getUniformLocation(prog, 'uRoughness'),
    uAlphaCutoff: gl.getUniformLocation(prog, 'uAlphaCutoff'),
    uEyePos: gl.getUniformLocation(prog, 'uEyePos'),
  };
  const shadowLoc = {
    aQuad: gl.getAttribLocation(shadowProg, 'aQuad'),
    uProj: gl.getUniformLocation(shadowProg, 'uProj'),
    uView: gl.getUniformLocation(shadowProg, 'uView'),
    uCenter: gl.getUniformLocation(shadowProg, 'uCenter'),
    uScale: gl.getUniformLocation(shadowProg, 'uScale'),
  };

  const shadowQuadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

  const whiteTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, whiteTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255,255,255,255]));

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
  }

  async function parseAndAddGlb(bytes, bounds) {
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
          const roughness = pbr.roughnessFactor != null ? pbr.roughnessFactor : 0.65;
          const alphaMode = (mat && mat.alphaMode) || 'OPAQUE';
          const alphaCutoff = alphaMode === 'MASK' ? (mat.alphaCutoff != null ? mat.alphaCutoff : 0.5) : 0.0;

          let tex = null;
          let uvSet = 0;
          if (pbr.baseColorTexture && pbr.baseColorTexture.index != null) {
            tex = glTextures[pbr.baseColorTexture.index] || null;
            uvSet = pbr.baseColorTexture.texCoord || 0;
          }

          const positions = readAccessorFloat(gltf, bin, prim.attributes.POSITION);
          const vertCount = positions.length / 3;
          let normals;
          if (prim.attributes.NORMAL != null) {
            normals = readAccessorFloat(gltf, bin, prim.attributes.NORMAL);
          } else {
            normals = new Float32Array(vertCount * 3);
            for (let i = 0; i < vertCount; i++) normals[i*3 + 1] = 1;
          }

          const uvAttrName = 'TEXCOORD_' + uvSet;
          const uvAccessor = prim.attributes[uvAttrName] != null
            ? prim.attributes[uvAttrName]
            : prim.attributes.TEXCOORD_0;
          const uvs = uvAccessor != null
            ? readAccessorFloat(gltf, bin, uvAccessor)
            : new Float32Array(vertCount * 2);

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

          const uvBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
          gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
          glResources.buffers.push(posBuf, normBuf, uvBuf);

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
            gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
            gl.enableVertexAttribArray(loc.aUv);
            gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, 0, 0);
            if (idxBuf) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
            gl.bindVertexArray(null);
            glResources.vaos.push(vao);
          }

          const drawable = {
            vao, posBuf, normBuf, uvBuf, idxBuf, idxType, drawCount,
            worldMat, normalMat,
            baseColor: new Float32Array(baseColor),
            roughness,
            alphaMode,
            alphaCutoff,
            tex,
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
  let defaultYaw = 0.42;
  let defaultPitch = 0.20;
  let defaultDist = 2.2;
  let modelRadius = 0.8;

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

  function frameBounds(bounds) {
    if (!isFinite(bounds.min[0])) return;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const dx = bounds.max[0] - bounds.min[0];
    const dy = bounds.max[1] - bounds.min[1];
    const dz = bounds.max[2] - bounds.min[2];
    modelRadius = Math.max(Math.hypot(dx, dy, dz) * 0.5, 0.25);
    baseTarget = [cx, cy, cz];
    defaultDist = (modelRadius / Math.sin(Math.PI / 8)) * 1.18;

    shadowCenter[0] = cx;
    shadowCenter[1] = bounds.min[1] - 0.004;
    shadowCenter[2] = cz;
    shadowScale[0] = Math.max(dx * 0.72, 0.35);
    shadowScale[1] = Math.max(dz * 0.78, 0.35);

    // Snap immediately on initial model load, then damp all interactions
    targetYaw = yaw = defaultYaw;
    targetPitch = pitch = defaultPitch;
    targetDist = dist = defaultDist;
    targetPanX = panX = 0;
    targetPanY = panY = 0;
    velYaw = 0;
    velPitch = 0;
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

      const dYaw = -dx * 0.0075;
      const dPitch = dy * 0.0068;
      targetYaw += dYaw;
      targetPitch = Math.max(-1.15, Math.min(1.22, targetPitch + dPitch));

      // Low-pass filtered velocity for smooth flick momentum
      const instYaw = dYaw / dt;
      const instPitch = dPitch / dt;
      velYaw = velYaw * 0.55 + Math.max(-8, Math.min(8, instYaw)) * 0.45;
      velPitch = velPitch * 0.55 + Math.max(-5, Math.min(5, instPitch)) * 0.45;
      needsRender = true;
    } else if (e.touches.length === 2) {
      touchMoved = true;
      const t0 = e.touches[0], t1 = e.touches[1];
      const d = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      const midX = (t0.clientX + t1.clientX) * 0.5;
      const midY = (t0.clientY + t1.clientY) * 0.5;

      if (activeTouchMode === 'pinch' && lastPinchDist > 4 && d > 4) {
        const scale = lastPinchDist / d;
        targetDist = Math.max(defaultDist * 0.35, Math.min(defaultDist * 3.0, targetDist * scale));

        const panFactor = (targetDist / Math.max(300, canvas.clientHeight)) * 0.75;
        const maxPan = modelRadius * 0.55;
        targetPanX = Math.max(-maxPan, Math.min(maxPan, targetPanX - (midX - lastMidX) * panFactor));
        targetPanY = Math.max(-maxPan, Math.min(maxPan, targetPanY + (midY - lastMidY) * panFactor));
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
    const dYaw = -dx * 0.0075;
    const dPitch = dy * 0.0068;
    targetYaw += dYaw;
    targetPitch = Math.max(-1.15, Math.min(1.22, targetPitch + dPitch));
    velYaw = velYaw * 0.5 + (dYaw / dt) * 0.5;
    velPitch = velPitch * 0.5 + (dPitch / dt) * 0.5;
    needsRender = true;
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    targetDist = Math.max(defaultDist * 0.35, Math.min(defaultDist * 3.0, targetDist * (1 + e.deltaY * 0.0012)));
    needsRender = true;
  }, { passive: false });

  function drawItem(d) {
    if (d.doubleSided) gl.disable(gl.CULL_FACE);
    else gl.enable(gl.CULL_FACE);

    gl.uniformMatrix4fv(loc.uModel, false, d.worldMat);
    gl.uniformMatrix3fv(loc.uNormalMat, false, d.normalMat);
    gl.uniform4fv(loc.uBaseColor, d.baseColor);
    gl.uniform1f(loc.uHasTex, d.tex ? 1.0 : 0.0);
    gl.uniform1f(loc.uRoughness, d.roughness);
    gl.uniform1f(loc.uAlphaCutoff, d.alphaCutoff);
    gl.bindTexture(gl.TEXTURE_2D, d.tex || whiteTex);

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

      gl.bindBuffer(gl.ARRAY_BUFFER, d.uvBuf);
      gl.enableVertexAttribArray(loc.aUv);
      gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, 0, 0);

      if (d.idxBuf) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.idxBuf);
        gl.drawElements(gl.TRIANGLES, d.drawCount, d.idxType, 0);
      } else {
        gl.drawArrays(gl.TRIANGLES, 0, d.drawCount);
      }
    }
  }

  let lastFrameTime = performance.now();

  function render(now) {
    const dt = Math.max(0.001, Math.min(0.05, (now - lastFrameTime) * 0.001));
    lastFrameTime = now;

    resize();

    // Apply smooth momentum after finger lift
    if (!isInteracting && (Math.abs(velYaw) > 0.005 || Math.abs(velPitch) > 0.005)) {
      targetYaw += velYaw * dt;
      targetPitch = Math.max(-1.15, Math.min(1.22, targetPitch + velPitch * dt));
      const friction = Math.exp(-5.2 * dt);
      velYaw *= friction;
      velPitch *= friction;
      if (Math.abs(velYaw) <= 0.005) velYaw = 0;
      if (Math.abs(velPitch) <= 0.005) velPitch = 0;
      needsRender = true;
    }

    // Frame-rate-independent exponential damping
    const damp = 1.0 - Math.exp(-16.0 * dt);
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

        // Pass 0: Soft grounded contact shadow
        gl.useProgram(shadowProg);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.uniformMatrix4fv(shadowLoc.uProj, false, projMat);
        gl.uniformMatrix4fv(shadowLoc.uView, false, viewMat);
        gl.uniform3fv(shadowLoc.uCenter, shadowCenter);
        gl.uniform2fv(shadowLoc.uScale, shadowScale);
        gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadBuf);
        gl.enableVertexAttribArray(shadowLoc.aQuad);
        gl.vertexAttribPointer(shadowLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 1: Opaque & MASK geometry
        gl.useProgram(prog);
        gl.uniformMatrix4fv(loc.uProj, false, projMat);
        gl.uniformMatrix4fv(loc.uView, false, viewMat);
        gl.uniform3fv(loc.uEyePos, eyeVec);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1i(loc.uTex, 0);

        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        for (let i = 0; i < opaqueDrawables.length; i++) drawItem(opaqueDrawables[i]);

        // Pass 2: BLEND decals (logos, control panel labels)
        if (blendDrawables.length > 0) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(-1.0, -1.0);
          for (let i = 0; i < blendDrawables.length; i++) drawItem(blendDrawables[i]);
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
  window.finishBatch = async function() {
    try {
      disposeScene();
      const bounds = {
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
      };
      for (const item of committedModels) {
        const bytes = base64ToUint8Array(item.b64);
        await parseAndAddGlb(bytes, bounds);
      }
      committedModels = [];
      frameBounds(bounds);
      let dimensionsMm = null;
      if (isFinite(bounds.min[0]) && isFinite(bounds.max[0])) {
        const w = Math.round((bounds.max[0] - bounds.min[0]) * 1000);
        const h = Math.round((bounds.max[1] - bounds.min[1]) * 1000);
        const d = Math.round((bounds.max[2] - bounds.min[2]) * 1000);
        if (w > 50 && h > 50 && d > 50) {
          dimensionsMm = { width: w, height: h, depth: d };
        }
      }
      post({ type: 'loaded', drawableCount: opaqueDrawables.length + blendDrawables.length, dimensionsMm });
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
