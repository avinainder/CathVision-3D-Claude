// WebGL2 virtual-fluoro renderer. Dependency-free ES module.
//
//  • Mesh path (no CT): every triangle is projected through the cone beam and
//    writes ±(distance from source) into a float target with additive blending
//    (back faces +, front faces −), giving the per-ray path length through the
//    lumen. Then I = exp(−[(μ_iodine − μ_water)·thickness + body]) where body is
//    the analytic chest phantom.
//  • CT path (DRR): ray-march source→detector pixel through the CT in a 3-D
//    texture (HU → μ linear, contrast blood clamped to soft tissue, calcium and
//    bone kept), plus an optional lumen mask where μ is replaced by the iodine
//    level; synthetic body outside the CT field of view.
//  • Post: unsharp mask on the line integral, log window (vessels dark),
//    quantum noise.

import { carmBasis } from './geometry.js';
import { chestPhantom, PHANTOM_GLSL, setPhantomUniforms } from './phantom.js';
import { worldToTexMat4, toHalfFloat, fitVolume } from './volume.js';
import { meshBounds } from './mesh.js';
import { resolveParams } from './render-params.js';
import { prepareVolumeScene } from './cpuRender.js';

const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const MESH_VS = `#version 300 es
in vec3 aPos;
uniform vec3 uSrc, uU, uV, uD;
uniform vec2 uScale; // 2·SID / detector size
out vec3 vWorld;
void main() {
  vec3 r = aPos - uSrc;
  vWorld = aPos;
  gl_Position = vec4(dot(r, uU) * uScale.x, dot(r, uV) * uScale.y, 0.0, dot(r, uD));
}`;

// (u, v) projected from the source side is mirrored relative to GL's
// right-handed eye space, so outward-wound faces that face the SOURCE (entering)
// rasterise as back faces: gl_FrontFacing == false → contribute −distance.
const MESH_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
uniform vec3 uSrc;
uniform float uSOD;
out vec4 o;
void main() {
  float dist = length(vWorld - uSrc) - uSOD; // offset keeps half floats precise
  o = vec4(gl_FrontFacing ? dist : -dist, 0.0, 0.0, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform vec3 uSrc, uDetC, uU, uV;
uniform vec2 uDet, uRes;
uniform float uMuWater, uIodine;
uniform bool uHasThick;
uniform sampler2D uThick;
uniform bool uHasVol, uHasMask;
uniform sampler3D uVol;
uniform sampler3D uMask;
uniform mat4 uW2T, uMW2T;
uniform float uStep, uMStep, uClampLo, uClampHi, uSoftHU, uPadHU;
out vec4 o;
${PHANTOM_GLSL}
vec2 boxT(mat4 M, vec3 src, vec3 dir) {
  vec3 ot = (M * vec4(src, 1.0)).xyz;
  vec3 dt = mat3(M) * dir;
  vec3 inv = 1.0 / dt;
  vec3 ta = (vec3(0.0) - ot) * inv, tb = (vec3(1.0) - ot) * inv;
  vec3 tmin = min(ta, tb), tmax = max(ta, tb);
  return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}
float huToMu(float hu) {
  if (hu > uClampLo && hu < uClampHi) hu = uSoftHU;
  return max(0.0, uMuWater * (1.0 + hu / 1000.0));
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 P = uDetC + (uv.x - 0.5) * uDet.x * uU + (uv.y - 0.5) * uDet.y * uV;
  vec3 r = P - uSrc;
  float tmax = length(r);
  vec3 dir = r / tmax;
  float L = 0.0;
  vec2 ex = vec2(1.0, 0.0);
  if (uHasVol) {
    vec2 bt = boxT(uW2T, uSrc, dir);
    if (bt.y > bt.x) {
      ex = bt;
      vec3 ot = (uW2T * vec4(uSrc, 1.0)).xyz;
      vec3 dt = mat3(uW2T) * dir;
      float t = bt.x + 0.5 * uStep;
      for (int i = 0; i < 8192; i++) {
        if (t >= bt.y) break;
        float hu = texture(uVol, ot + dt * t).r;
        L += (hu < uPadHU ? phantomMuAt(uSrc + dir * t) : huToMu(hu)) * uStep;
        t += uStep;
      }
    }
    if (uHasMask) {
      vec2 mt = boxT(uMW2T, uSrc, dir);
      if (mt.y > mt.x) {
        vec3 mo = (uMW2T * vec4(uSrc, 1.0)).xyz;
        vec3 md = mat3(uMW2T) * dir;
        vec3 ot = (uW2T * vec4(uSrc, 1.0)).xyz;
        vec3 dt = mat3(uW2T) * dir;
        float t = mt.x + 0.5 * uMStep;
        for (int i = 0; i < 8192; i++) {
          if (t >= mt.y) break;
          float f = texture(uMask, mo + md * t).r;
          if (f > 0.0) {
            float hu = texture(uVol, ot + dt * t).r;
            float muCT = hu < uPadHU ? 0.0 : huToMu(hu);
            L += f * (uIodine - muCT) * uMStep;
          }
          t += uMStep;
        }
      }
    }
  }
  L += phantomIntegral(uSrc, dir, tmax, ex);
  if (uHasThick) L += (uIodine - uMuWater) * abs(texelFetch(uThick, ivec2(gl_FragCoord.xy), 0).r);
  o = vec4(L, 0.0, 0.0, 1.0);
}`;

const POST_FS = `#version 300 es
precision highp float;
uniform sampler2D uL;
uniform vec2 uRes;
uniform float uLo, uHi, uGamma, uSharpen, uNoise, uSeed;
out vec4 o;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed * 0.618) * 43758.5453) * 2.0 - 1.0; }
float at(ivec2 p) { return texelFetch(uL, clamp(p, ivec2(0), ivec2(uRes) - 1), 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float c = at(p);
  float blur = (at(p + ivec2(-1, 0)) + at(p + ivec2(1, 0)) + at(p + ivec2(0, -1)) + at(p + ivec2(0, 1))
              + at(p + ivec2(-1, -1)) + at(p + ivec2(1, 1)) + at(p + ivec2(-1, 1)) + at(p + ivec2(1, -1))) / 8.0;
  float Ls = c + uSharpen * (c - blur);
  float g = pow(clamp(1.0 - (Ls - uLo) / (uHi - uLo), 0.0, 1.0), uGamma);
  float n = (h(gl_FragCoord.xy) + h(gl_FragCoord.xy + 17.0)) * 0.5;
  g += uNoise * sqrt(max(g, 0.02)) * n * 1.7;
  o = vec4(vec3(clamp(g, 0.0, 1.0)), 1.0);
}`;

function compile(gl, vs, fs) {
  const mk = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('fluoro shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('fluoro link: ' + gl.getProgramInfoLog(p));
  return p;
}

/** True if this browser can run the GPU path. */
export function supportsWebGL2Fluoro() {
  try {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4) : document.createElement('canvas');
    const gl = c.getContext('webgl2');
    return !!(gl && gl.getExtension('EXT_color_buffer_float'));
  } catch { return false; }
}

/**
 * @param {HTMLCanvasElement} canvas output canvas; its width/height set the image size
 * @param {object} [opts] { maxVoxels }
 */
export function createGLRenderer(canvas, opts = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!gl) throw new Error('WebGL2 not available');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float not available');
  const floatBlend = !opts.halfFloat && !!gl.getExtension('EXT_float_blend');
  const meshProg = compile(gl, MESH_VS, MESH_FS);
  const lineProg = compile(gl, FULLSCREEN_VS, LINE_FS);
  const postProg = compile(gl, FULLSCREEN_VS, POST_FS);
  const vao = gl.createVertexArray();
  const meshVao = gl.createVertexArray();
  const meshBuf = gl.createBuffer();
  let meshCount = 0, heartCenter = [0, 0, 0];
  let volTex = null, maskTex = null, volScene = null;
  const dummy3D = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, dummy3D);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
  const dummy2D = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, dummy2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));

  let targets = null;
  function ensureTargets(w, h) {
    if (targets && targets.w === w && targets.h === h) return targets;
    if (targets) for (const t of [targets.thick, targets.line]) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    const mk = (internal, format, type) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('float framebuffer incomplete');
      return { tex, fb };
    };
    targets = {
      w, h,
      thick: floatBlend ? mk(gl.R32F, gl.RED, gl.FLOAT) : mk(gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT),
      line: mk(gl.R32F, gl.RED, gl.FLOAT),
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return targets;
  }

  function upload3D(data, dims, internal, format, type, linear = true) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, internal, dims[0], dims[1], dims[2], 0, format, type, data);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, f);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
    return tex;
  }

  const api = {
    kind: 'webgl2',
    floatBlend,
    /** Triangle soup in LPS mm (mesh-only angiogram). */
    setMesh(tris, o = {}) {
      gl.bindVertexArray(meshVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuf);
      gl.bufferData(gl.ARRAY_BUFFER, tris, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(meshProg, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      meshCount = tris.length / 3;
      heartCenter = o.heartCenter || meshBounds(tris).center;
    },
    clearMesh() { meshCount = 0; },
    /** CT volume (HU). Large volumes are downsampled to ≤ opts.maxVoxels. */
    setVolume(vol, mask) {
      api.clearVolume();
      const v = fitVolume(vol, opts.maxVoxels || 48e6);
      volScene = prepareVolumeScene(v, mask || null);
      volTex = upload3D(toHalfFloat(v.data), v.dims, gl.R16F, gl.RED, gl.HALF_FLOAT);
      if (mask) maskTex = upload3D(mask.data, mask.dims, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
      return v;
    },
    setMask(mask) {
      if (!volScene) throw new Error('setMask: load a volume first');
      if (maskTex) gl.deleteTexture(maskTex);
      maskTex = mask ? upload3D(mask.data, mask.dims, gl.R8, gl.RED, gl.UNSIGNED_BYTE) : null;
      volScene = prepareVolumeScene(volScene.vol, mask || null);
    },
    clearVolume() {
      if (volTex) gl.deleteTexture(volTex);
      if (maskTex) gl.deleteTexture(maskTex);
      volTex = maskTex = volScene = null;
    },
    get hasVolume() { return !!volScene; },
    get hasMesh() { return meshCount > 0; },
    render(params = {}) {
      const p = resolveParams({ ...params, width: canvas.width, height: canvas.height });
      const b = carmBasis(p);
      const W = canvas.width, H = canvas.height;
      const T = ensureTargets(W, H);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.viewport(0, 0, W, H);
      const useVol = !!volScene;
      const useMesh = !useVol && meshCount > 0;

      // 1) mesh thickness
      if (useMesh) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.thick.fb);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(meshProg);
        const u = (n) => gl.getUniformLocation(meshProg, n);
        gl.uniform3fv(u('uSrc'), b.source);
        gl.uniform3fv(u('uU'), b.u);
        gl.uniform3fv(u('uV'), b.v);
        gl.uniform3fv(u('uD'), b.d);
        gl.uniform2f(u('uScale'), (2 * b.sid) / b.detW, (2 * b.sid) / b.detH);
        gl.uniform1f(u('uSOD'), b.sod);
        gl.bindVertexArray(meshVao);
        gl.drawArrays(gl.TRIANGLES, 0, meshCount);
        gl.disable(gl.BLEND);
      }

      // 2) line integral
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.line.fb);
      gl.useProgram(lineProg);
      const u = (n) => gl.getUniformLocation(lineProg, n);
      gl.uniform3fv(u('uSrc'), b.source);
      gl.uniform3fv(u('uDetC'), b.detectorCenter);
      gl.uniform3fv(u('uU'), b.u);
      gl.uniform3fv(u('uV'), b.v);
      gl.uniform2f(u('uDet'), b.detW, b.detH);
      gl.uniform2f(u('uRes'), W, H);
      gl.uniform1f(u('uMuWater'), p.muWater);
      gl.uniform1f(u('uIodine'), p.iodineMu);
      gl.uniform1i(u('uHasThick'), useMesh ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, useMesh ? T.thick.tex : dummy2D);
      gl.uniform1i(u('uThick'), 0);
      gl.uniform1i(u('uHasVol'), useVol ? 1 : 0);
      gl.uniform1i(u('uHasMask'), useVol && maskTex ? 1 : 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, useVol ? volTex : dummy3D);
      gl.uniform1i(u('uVol'), 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_3D, useVol && maskTex ? maskTex : dummy3D);
      gl.uniform1i(u('uMask'), 2);
      gl.uniformMatrix4fv(u('uW2T'), false, useVol ? worldToTexMat4(volScene.vol) : new Float32Array(16));
      gl.uniformMatrix4fv(u('uMW2T'), false, useVol && volScene.mask ? worldToTexMat4(volScene.mask) : new Float32Array(16));
      gl.uniform1f(u('uStep'), p.stepMM || (volScene ? volScene.step : 1));
      gl.uniform1f(u('uMStep'), p.maskStepMM || (volScene && volScene.mask ? volScene.maskStep : 1));
      gl.uniform1f(u('uClampLo'), p.clampLo);
      gl.uniform1f(u('uClampHi'), p.clampHi);
      gl.uniform1f(u('uSoftHU'), p.softTissueHU);
      gl.uniform1f(u('uPadHU'), p.paddingHU);
      const ph = !p.body ? null : useVol ? volScene.phantom : chestPhantom(useMesh ? heartCenter : p.iso);
      setPhantomUniforms(gl, lineProg, ph);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 3) post → canvas
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(postProg);
      const q = (n) => gl.getUniformLocation(postProg, n);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, T.line.tex);
      gl.uniform1i(q('uL'), 0);
      gl.uniform2f(q('uRes'), W, H);
      gl.uniform1f(q('uLo'), p.windowLo);
      gl.uniform1f(q('uHi'), p.windowHi);
      gl.uniform1f(q('uGamma'), p.gamma);
      gl.uniform1f(q('uSharpen'), p.sharpen);
      gl.uniform1f(q('uNoise'), p.noise);
      gl.uniform1f(q('uSeed'), p.seed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      return Promise.resolve(b);
    },
    /** Read back float targets (rows top→bottom) — for tests and analysis. */
    readTarget(which = 'line') {
      const T = targets;
      if (!T) return null;
      const t = which === 'thick' ? T.thick : T.line;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      const W = T.w, H = T.h;
      let raw;
      if (which === 'thick' && !floatBlend) {
        raw = new Float32Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, raw);
      } else {
        raw = new Float32Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, raw);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const out = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[x + (H - 1 - y) * W] = raw[(x + y * W) * 4];
      if (which === 'thick') for (let i = 0; i < out.length; i++) out[i] = Math.abs(out[i]);
      return out;
    },
    dispose() {
      api.clearVolume();
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    },
  };
  return api;
}
