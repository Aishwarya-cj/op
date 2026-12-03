// Self-contained, 100% offline WebGL2 glTF 2.0 (.glb) multi-part assembly viewer.
// Loads binary GLB models passed from React Native in chunks (base64), preserves
// each GLB's embedded node transforms in one shared real-world coordinate space,
// and supports 1-finger orbit rotation, 2-finger pinch zoom, and view reset.

export const GLB_VIEWER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: #F1F4F8; touch-action: none; }
  canvas { display: block; width: 100%; height: 100%; }
</style>
</head>
<body>
<canvas id="c"></canvas>
<script>
(function() {
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false })
          || canvas.getContext('webgl', { antialias: true, alpha: false });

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

  // --- Minimal Mat4 math (column-major) ---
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
  function m4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f/aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far+near)*nf, -1,
      0, 0, 2*far*near*nf, 0
    ]);
  }
  function m4LookAt(eye, target, up) {
    let zx = eye[0]-target[0], zy = eye[1]-target[1], zz = eye[2]-target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1]*zz - up[2]*zy;
    let xy = up[2]*zx - up[0]*zz;
    let xz = up[0]*zy - up[1]*zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy*xz - zz*xy;
    const yy = zz*xx - zx*xz;
    const yz = zx*xy - zy*xx;
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx*eye[0]+xy*eye[1]+xz*eye[2]),
      -(yx*eye[0]+yy*eye[1]+yz*eye[2]),
      -(zx*eye[0]+zy*eye[1]+zz*eye[2]),
      1
    ]);
  }
  function transformPoint(m, x, y, z) {
    return [
      m[0]*x + m[4]*y + m[8]*z + m[12],
      m[1]*x + m[5]*y + m[9]*z + m[13],
      m[2]*x + m[6]*y + m[10]*z + m[14],
    ];
  }
  function m3NormalFromM4(m) {
    // Upper-left 3x3 inverse transpose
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

  // --- Shaders ---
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
    uniform vec3 uEyePos;
    void main() {
      vec4 base = uBaseColor;
      if (uHasTex > 0.5) {
        vec4 texel = texture2D(uTex, vUv);
        base *= texel;
      }
      vec3 N = normalize(vNormal);
      if (!gl_FrontFacing) N = -N;
      vec3 V = normalize(uEyePos - vWorldPos);

      // Studio 3-point + hemisphere lighting
      vec3 keyDir = normalize(vec3(0.6, 1.0, 0.7));
      vec3 fillDir = normalize(vec3(-0.7, 0.4, -0.5));
      vec3 rimDir = normalize(vec3(0.0, 0.6, -1.0));

      float hemi = 0.5 + 0.5 * N.y;
      vec3 ambient = mix(vec3(0.32, 0.34, 0.38), vec3(0.55, 0.58, 0.62), hemi);

      float keyDiff = max(dot(N, keyDir), 0.0);
      float fillDiff = max(dot(N, fillDir), 0.0);
      float rimDiff = max(dot(N, rimDir), 0.0);

      vec3 H = normalize(keyDir + V);
      float spec = pow(max(dot(N, H), 0.0), 36.0) * 0.18;

      vec3 lighting = ambient + vec3(0.72) * keyDiff + vec3(0.28) * fillDiff + vec3(0.18) * rimDiff;
      vec3 color = base.rgb * lighting + vec3(spec);
      gl_FragColor = vec4(color, base.a);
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
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    post({ type: 'error', message: gl.getProgramInfoLog(prog) || 'Program link error' });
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
    uEyePos: gl.getUniformLocation(prog, 'uEyePos'),
  };

  // 1x1 white fallback texture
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

  function createTextureFromImageBytes(bytes, mimeType) {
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
        if (isWebGL2 || (isPow2(img.width) && isPow2(img.height))) {
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        } else {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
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

  let drawables = [];
  let glResources = { buffers: [], textures: [] };

  function disposeScene() {
    for (const b of glResources.buffers) gl.deleteBuffer(b);
    for (const t of glResources.textures) gl.deleteTexture(t);
    glResources = { buffers: [], textures: [] };
    drawables = [];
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

    // Decode embedded images into WebGL textures
    const imageTextures = [];
    if (Array.isArray(gltf.images)) {
      for (const imgDef of gltf.images) {
        if (imgDef.bufferView != null) {
          const bv = gltf.bufferViews[imgDef.bufferView];
          const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
          const tex = await createTextureFromImageBytes(slice, imgDef.mimeType);
          if (tex) glResources.textures.push(tex);
          imageTextures.push(tex);
        } else {
          imageTextures.push(null);
        }
      }
    }

    const nodes = gltf.nodes || [];
    const meshes = gltf.meshes || [];
    const materials = gltf.materials || [];
    const textures = gltf.textures || [];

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
          const positions = readAccessorFloat(gltf, bin, prim.attributes.POSITION);
          const vertCount = positions.length / 3;
          let normals;
          if (prim.attributes.NORMAL != null) {
            normals = readAccessorFloat(gltf, bin, prim.attributes.NORMAL);
          } else {
            normals = new Float32Array(vertCount * 3);
            for (let i = 0; i < vertCount; i++) normals[i*3 + 1] = 1;
          }
          let uvs;
          if (prim.attributes.TEXCOORD_0 != null) {
            uvs = readAccessorFloat(gltf, bin, prim.attributes.TEXCOORD_0);
          } else {
            uvs = new Float32Array(vertCount * 2);
          }

          // Expand combined world-space bounds using vertex positions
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

          const mat = prim.material != null ? materials[prim.material] : null;
          const pbr = (mat && mat.pbrMetallicRoughness) || {};
          const baseColor = pbr.baseColorFactor || [0.85, 0.86, 0.88, 1.0];
          let tex = null;
          if (pbr.baseColorTexture && textures[pbr.baseColorTexture.index]) {
            const srcIdx = textures[pbr.baseColorTexture.index].source;
            if (srcIdx != null) tex = imageTextures[srcIdx] || null;
          }

          drawables.push({
            posBuf, normBuf, uvBuf, idxBuf, idxType, drawCount,
            worldMat, normalMat,
            baseColor: new Float32Array(baseColor),
            tex,
            doubleSided: Boolean(mat && mat.doubleSided),
          });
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

  // --- Camera & Orbit Controls ---
  let target = [0, 0.5, 0];
  let defaultYaw = 0.55;
  let defaultPitch = 0.28;
  let defaultDist = 2.2;
  let yaw = defaultYaw;
  let pitch = defaultPitch;
  let dist = defaultDist;
  let needsRender = true;

  function frameBounds(bounds) {
    if (!isFinite(bounds.min[0])) return;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const dx = bounds.max[0] - bounds.min[0];
    const dy = bounds.max[1] - bounds.min[1];
    const dz = bounds.max[2] - bounds.min[2];
    const radius = Math.max(Math.hypot(dx, dy, dz) * 0.5, 0.25);
    target = [cx, cy, cz];
    defaultDist = (radius / Math.sin(Math.PI / 8)) * 1.15;
    yaw = defaultYaw;
    pitch = defaultPitch;
    dist = defaultDist;
    needsRender = true;
  }

  window.resetCamera = function() {
    yaw = defaultYaw;
    pitch = defaultPitch;
    dist = defaultDist;
    needsRender = true;
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      needsRender = true;
    }
  }
  window.addEventListener('resize', resize);

  // Touch controls (1-finger orbit, 2-finger pinch zoom, double-tap reset)
  let activeTouchMode = null;
  let lastX = 0, lastY = 0, lastPinchDist = 0, lastTapTime = 0;

  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapTime < 280) {
        window.resetCamera();
        lastTapTime = 0;
        return;
      }
      lastTapTime = now;
      activeTouchMode = 'orbit';
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
    } else if (e.touches.length === 2) {
      activeTouchMode = 'pinch';
      lastPinchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (activeTouchMode === 'orbit' && e.touches.length === 1) {
      const dx = e.touches[0].clientX - lastX;
      const dy = e.touches[0].clientY - lastY;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
      yaw -= dx * 0.008;
      pitch = Math.max(-1.25, Math.min(1.25, pitch + dy * 0.008));
      needsRender = true;
    } else if (e.touches.length === 2) {
      const d = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      if (lastPinchDist > 0 && d > 0) {
        dist = Math.max(defaultDist * 0.35, Math.min(defaultDist * 3.5, dist * (lastPinchDist / d)));
        needsRender = true;
      }
      lastPinchDist = d;
      activeTouchMode = 'pinch';
    }
  }, { passive: false });

  canvas.addEventListener('touchend', () => { activeTouchMode = null; });

  // Mouse fallback
  let mouseDown = false;
  canvas.addEventListener('mousedown', (e) => { mouseDown = true; lastX = e.clientX; lastY = e.clientY; });
  window.addEventListener('mouseup', () => { mouseDown = false; });
  window.addEventListener('mousemove', (e) => {
    if (!mouseDown) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    yaw -= dx * 0.008;
    pitch = Math.max(-1.25, Math.min(1.25, pitch + dy * 0.008));
    needsRender = true;
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    dist = Math.max(defaultDist * 0.35, Math.min(defaultDist * 3.5, dist * (1 + e.deltaY * 0.001)));
    needsRender = true;
  }, { passive: false });

  function render() {
    resize();
    if (needsRender) {
      needsRender = false;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.945, 0.957, 0.973, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);

      if (drawables.length > 0) {
        gl.useProgram(prog);
        const aspect = canvas.width / Math.max(1, canvas.height);
        const proj = m4Perspective(Math.PI / 4, aspect, Math.max(0.02, defaultDist * 0.01), defaultDist * 20);
        const cosP = Math.cos(pitch);
        const eye = [
          target[0] + dist * cosP * Math.sin(yaw),
          target[1] + dist * Math.sin(pitch),
          target[2] + dist * cosP * Math.cos(yaw),
        ];
        const view = m4LookAt(eye, target, [0, 1, 0]);

        gl.uniformMatrix4fv(loc.uProj, false, proj);
        gl.uniformMatrix4fv(loc.uView, false, view);
        gl.uniform3fv(loc.uEyePos, eye);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1i(loc.uTex, 0);

        for (const d of drawables) {
          if (d.doubleSided) gl.disable(gl.CULL_FACE);
          else gl.enable(gl.CULL_FACE);

          gl.uniformMatrix4fv(loc.uModel, false, d.worldMat);
          gl.uniformMatrix3fv(loc.uNormalMat, false, d.normalMat);
          gl.uniform4fv(loc.uBaseColor, d.baseColor);
          gl.uniform1f(loc.uHasTex, d.tex ? 1.0 : 0.0);
          gl.bindTexture(gl.TEXTURE_2D, d.tex || whiteTex);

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
      post({ type: 'loaded', drawableCount: drawables.length });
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
