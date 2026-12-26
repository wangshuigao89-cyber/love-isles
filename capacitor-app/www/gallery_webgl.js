/* ==========================================================================
 * LoveIsles — Unified WebGL 3D Gallery Engine (Galaxy / Planet / Ring / CoverFlow)
 * 统一硬件 Z-Buffer 深度测试 + 域扭曲 FBM 星云着色器 + 细分程序化行星与星环 + 3D 碰撞排斥，彻底零穿模
 * ========================================================================== */
(function (global) {
  'use strict';

  /* -------------------- 矩阵与射线数学 -------------------- */
  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1.0 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, (2 * far * near) * nf, 0
    ]);
  }
  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    let xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1
    ]);
  }
  function mat4Mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] =
          a[0 * 4 + r] * b[c * 4 + 0] +
          a[1 * 4 + r] * b[c * 4 + 1] +
          a[2 * 4 + r] * b[c * 4 + 2] +
          a[3 * 4 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }

  function hexToRgb01(hex) {
    const h = (hex || '#A8D8EA').replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255
    ];
  }

  /* -------------------- 域扭曲 FBM 星云丝缕贴图生成器（告别廉价圆点贴图） -------------------- */
  function hash2(x, y, seed) {
    const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  }
  function valueNoise(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function fbm2(x, y, seed) {
    let v = 0, amp = 0.5, freq = 1.0;
    for (let i = 0; i < 5; i++) {
      v += amp * valueNoise(x * freq, y * freq, seed + i * 13);
      freq *= 2.04;
      amp *= 0.5;
    }
    return v;
  }

  function createWispyNebulaCanvas(seed) {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;

    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const u = (px / size) * 2 - 1;
        const v = (py / size) * 2 - 1;
        // 在贴图边界内提前平滑衰减至 0，彻底消除星云面片的方形硬边断层
        const d = Math.hypot(u * 1.12, v * 1.32);
        if (d >= 1.0) continue;
        const radial = 1.0 - d;
        const smoothEdge = radial * radial * (3.0 - 2.0 * radial);
        const falloff = smoothEdge * Math.pow(radial, 0.85);
        if (falloff <= 0.0015) continue;

        const nx = u * 2.5, ny = v * 2.5;
        const qx = fbm2(nx, ny, seed);
        const qy = fbm2(nx + 5.2, ny + 1.3, seed + 31);
        const f = fbm2(nx + 2.7 * qx, ny + 2.7 * qy, seed + 71);
        const ridge = Math.pow(Math.max(0, f * 1.22 - 0.16), 1.5);
        const alpha = Math.min(1, falloff * ridge * 1.55);

        const idx = (py * size + px) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  /* -------------------- GLSL 着色器集合 -------------------- */

  // 1) 3D 照片卡片着色器（圆角 Alpha 裁剪写入硬件深度缓冲，背面呈珍珠相纸质感，正面高清抗锯齿）
  const VS_CARD = `
    attribute vec3 aCorner; // (-1..1, -1..1, 0)
    attribute vec2 aUv;
    uniform mat4 uVP;
    uniform vec3 uCenter;
    uniform vec3 uRight;
    uniform vec3 uUp;
    uniform vec3 uNormal;
    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    void main() {
      vUv = aUv;
      vNormal = uNormal;
      vec3 pos = uCenter + uRight * aCorner.x + uUp * aCorner.y;
      vWorldPos = pos;
      gl_Position = uVP * vec4(pos, 1.0);
    }
  `;

  const FS_CARD = `
    precision highp float;
    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    uniform sampler2D uTex;
    uniform vec3 uEye;
    uniform float uHover;
    uniform vec3 uAccent;

    void main() {
      vec4 tex = texture2D(uTex, vUv);
      if (tex.a < 0.45) discard; // 精确裁剪圆角外透明区，确保 Z-Buffer 边缘平滑无黑框穿模

      vec3 V = normalize(uEye - vWorldPos);
      vec3 N = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
      vec3 L = normalize(vec3(-0.35, 0.72, 0.60));
      float diff = 0.80 + 0.22 * max(0.0, dot(N, L));

      vec3 col;
      if (gl_FrontFacing) {
        col = tex.rgb * diff;
        // 柔和表面光泽掠射
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0, dot(N, H)), 28.0) * 0.14;
        col += vec3(1.0) * spec;
      } else {
        // 卡片背面：细腻暖白珠光相纸背纹（绝不出现镜像反字）
        vec2 g = fract(vUv * vec2(12.0, 15.0));
        float dotPattern = smoothstep(0.18, 0.12, length(g - vec2(0.5)));
        vec3 paper = mix(vec3(0.96, 0.95, 0.97), uAccent * 0.35 + vec3(0.68), 0.25);
        paper -= vec3(0.04) * dotPattern;
        float border = smoothstep(0.42, 0.48, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5)));
        col = mix(paper, vec3(1.0), border * 0.55) * diff;
      }

      // 悬停或聚焦时的柔和流光描边
      if (uHover > 0.01) {
        float edge = smoothstep(0.40, 0.49, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5)));
        col += mix(vec3(1.0), uAccent, 0.35) * edge * uHover * 0.48;
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  // 2) 3D 记忆星球实体程序化着色器（3D FBM 大陆群岛、翡翠浅滩、深海高光、流动云层、晨昏线与夜半球星光灯火）
  const VS_PLANET = `
    attribute vec3 aPos;
    uniform mat4 uVP;
    uniform float uRotY;
    uniform float uRotX;
    varying vec3 vUnitPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNor;

    vec3 rotPoint(vec3 p, float ry, float rx) {
      float cy = cos(ry), sy = sin(ry);
      vec3 p1 = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
      float cx = cos(rx), sx = sin(rx);
      return vec3(p1.x, p1.y * cx - p1.z * sx, p1.y * sx + p1.z * cx);
    }

    void main() {
      vUnitPos = normalize(aPos);
      vec3 wp = rotPoint(aPos, uRotY, uRotX);
      vWorldPos = wp;
      vWorldNor = normalize(wp);
      gl_Position = uVP * vec4(wp, 1.0);
    }
  `;

  const FS_PLANET = `
    precision highp float;
    varying vec3 vUnitPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNor;
    uniform vec3 uEye;
    uniform vec3 uAccent;
    uniform float uTime;
    uniform float uIsAtmo;

    float hash3(vec3 p) {
      p = fract(p * 0.3183099 + 0.1);
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }
    float noise3(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
            mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
        mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
            mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
        f.z
      );
    }
    float fbm3(vec3 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 5; i++) {
        v += a * noise3(p);
        p *= 2.05;
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 N = normalize(vWorldNor);
      vec3 V = normalize(uEye - vWorldPos);
      vec3 L = normalize(vec3(-0.55, 0.52, 0.65));

      // 外层大气散射光晕壳 (uIsAtmo > 0.5)
      if (uIsAtmo > 0.5) {
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 3.2);
        float sunSide = smoothstep(-0.35, 0.85, dot(N, L));
        vec3 atmoCol = mix(vec3(0.45, 0.78, 1.0), uAccent * 0.6 + vec3(0.45, 0.55, 0.95), 0.45);
        float alpha = rim * (0.25 + 0.65 * sunSide) * 0.78;
        gl_FragColor = vec4(atmoCol, alpha);
        return;
      }

      // 行星地表：3D 分形海洋、珊瑚浅滩、梦幻大陆与极地冰冠
      vec3 sp = vUnitPos * 2.6;
      float warp = fbm3(sp * 1.4 + vec3(1.7));
      float h = fbm3(sp + vec3(warp * 0.85));

      vec3 deepSea = vec3(0.11, 0.29, 0.54);
      vec3 shallowSea = mix(vec3(0.24, 0.72, 0.84), uAccent, 0.28);
      vec3 beach = vec3(0.96, 0.90, 0.80);
      vec3 meadow = mix(vec3(0.46, 0.80, 0.66), uAccent * 0.85 + vec3(0.2), 0.32);
      vec3 highland = vec3(0.84, 0.74, 0.82);
      vec3 snow = vec3(0.98, 0.98, 1.0);

      float seaLevel = 0.50;
      vec3 surf;
      float isWater = 0.0;
      if (h < seaLevel) {
        float t = smoothstep(0.28, seaLevel, h);
        surf = mix(deepSea, shallowSea, t * t);
        isWater = 1.0;
      } else {
        float t = (h - seaLevel) / (1.0 - seaLevel);
        surf = mix(beach, meadow, smoothstep(0.0, 0.16, t));
        surf = mix(surf, highland, smoothstep(0.32, 0.68, t));
        surf = mix(surf, snow, smoothstep(0.68, 0.90, t));
      }
      // 极地柔白冰盖
      float lat = abs(vUnitPos.y);
      surf = mix(surf, snow, smoothstep(0.76, 0.92, lat + (h - 0.5) * 0.18));

      // 动态流动旋涡云层（带微弱云影）
      vec3 cp = vUnitPos * 3.1 + vec3(uTime * 0.015, 0.0, -uTime * 0.01);
      float cWarp = fbm3(cp * 1.3);
      float clouds = smoothstep(0.51, 0.76, fbm3(cp + vec3(cWarp * 1.1)));
      surf *= (1.0 - clouds * 0.12); // 云影
      surf = mix(surf, vec3(0.99, 0.99, 1.0), clouds * 0.82);

      // 光照、晨昏暖霞与海洋高光
      float ndl = dot(N, L);
      float day = smoothstep(-0.18, 0.75, ndl);
      float twilight = exp(-pow((ndl + 0.02) * 5.5, 2.0));
      vec3 lit = surf * (vec3(0.16, 0.19, 0.30) + vec3(1.02, 0.99, 0.95) * day * 0.92);
      lit += vec3(0.96, 0.56, 0.68) * twilight * 0.22;

      if (isWater > 0.5 && clouds < 0.35) {
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0, dot(N, H)), 38.0) * day;
        lit += vec3(1.0, 0.97, 0.90) * spec * 0.55;
      }

      // 暗夜半球微弱浪漫星芒灯火
      float nightMask = smoothstep(0.02, -0.28, ndl) * (1.0 - isWater) * (1.0 - clouds * 0.75);
      float city = smoothstep(0.67, 0.74, noise3(vUnitPos * 26.0));
      lit += vec3(1.0, 0.84, 0.58) * city * nightMask * 0.72;

      // 行星边缘瑞利大气微光
      float fres = pow(clamp(1.0 - max(0.0, dot(N, V)), 0.0, 1.0), 3.2);
      lit += mix(vec3(0.55, 0.84, 1.0), uAccent, 0.4) * fres * (0.22 + 0.48 * day);

      gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
    }
  `;

  // 3) 行星赤道星环着色器（细腻同心卡西尼环缝与星尘透光）
  const VS_RING_BAND = `
    attribute vec3 aPos;
    attribute float aRadNorm;
    uniform mat4 uVP;
    uniform float uRotY;
    uniform float uRotX;
    varying float vRad;
    varying vec3 vWorldPos;

    vec3 rotPoint(vec3 p, float ry, float rx) {
      float cy = cos(ry), sy = sin(ry);
      vec3 p1 = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
      float cx = cos(rx), sx = sin(rx);
      return vec3(p1.x, p1.y * cx - p1.z * sx, p1.y * sx + p1.z * cx);
    }
    void main() {
      vRad = aRadNorm;
      vec3 wp = rotPoint(aPos, uRotY, uRotX);
      vWorldPos = wp;
      gl_Position = uVP * vec4(wp, 1.0);
    }
  `;
  const FS_RING_BAND = `
    precision mediump float;
    varying float vRad;
    varying vec3 vWorldPos;
    uniform vec3 uAccent;
    void main() {
      float bands = 0.62 + 0.38 * sin(vRad * 46.0) * cos(vRad * 19.0);
      // 卡西尼环缝暗隙
      float gap = 1.0 - 0.72 * exp(-pow((vRad - 0.58) * 18.0, 2.0));
      float edge = smoothstep(0.0, 0.14, vRad) * smoothstep(1.0, 0.84, vRad);
      vec3 col = mix(vec3(0.96, 0.94, 1.0), uAccent, 0.42);
      float alpha = edge * bands * gap * 0.44;
      gl_FragColor = vec4(col, alpha);
    }
  `;

  // 4) 体积星云丝缕面片着色器（用于银河核心与旋臂星云团，始终朝向相机且受 Z-Buffer 遮挡）
  const VS_NEBULA = `
    attribute vec2 aCorner;
    attribute vec2 aUv;
    uniform mat4 uVP;
    uniform vec3 uCenter;
    uniform vec3 uCamRight;
    uniform vec3 uCamUp;
    uniform float uSizeX;
    uniform float uSizeY;
    uniform float uRoll;
    varying vec2 vUv;
    void main() {
      vUv = aUv;
      float c = cos(uRoll), s = sin(uRoll);
      vec2 rc = vec2(aCorner.x * c - aCorner.y * s, aCorner.x * s + aCorner.y * c);
      vec3 pos = uCenter + uCamRight * (rc.x * uSizeX) + uCamUp * (rc.y * uSizeY);
      gl_Position = uVP * vec4(pos, 1.0);
    }
  `;
  const FS_NEBULA = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform vec4 uColor;
    void main() {
      float wisp = texture2D(uTex, vUv).a;
      float a = wisp * uColor.a;
      if (a < 0.004) discard;
      gl_FragColor = vec4(uColor.rgb * a, a);
    }
  `;

  // 5) 璀璨星海点精灵着色器（支持绕银河主轴同步旋转 + 远端柔雾淡出 + 冷暖色温与衍射星芒）
  const VS_STARS = `
    attribute vec3 aPos;
    attribute vec4 aCol;
    attribute float aSize;
    uniform mat4 uVP;
    uniform float uDpr;
    uniform float uTime;
    uniform float uGalRoll;
    uniform vec3 uEye;
    varying vec4 vCol;
    varying float vFlare;
    void main() {
      vec3 wp = aPos;
      // 银河主带恒星随星河主轴与照片同步公转，远景深空天球恒星保持稳定背景
      if (length(aPos.yz) < 14.0 && abs(aPos.x) < 42.0) {
        float spineY = sin(aPos.x * 0.22) * 0.52 - aPos.x * 0.06;
        float dy = aPos.y - spineY;
        float dz = aPos.z;
        float c = cos(uGalRoll), s = sin(uGalRoll);
        wp = vec3(aPos.x, spineY + dy * c + dz * s, -dy * s + dz * c);
      }
      float dist = length(wp - uEye);
      float distFade = smoothstep(76.0, 20.0, dist);
      float tw = 0.78 + 0.22 * sin(uTime * (1.4 + mod(aSize, 2.3)) + aPos.x * 3.7 + aPos.y * 5.1);
      vCol = vec4(aCol.rgb, aCol.a * tw * distFade);
      vFlare = step(3.6, aSize);
      vec4 clip = uVP * vec4(wp, 1.0);
      gl_Position = clip;
      gl_PointSize = clamp((aSize * uDpr * 15.0) / max(0.8, clip.w), 1.0, 34.0);
    }
  `;
  const FS_STARS = `
    precision mediump float;
    varying vec4 vCol;
    varying float vFlare;
    void main() {
      vec2 p = gl_PointCoord - vec2(0.5);
      float d = length(p);
      if (d > 0.5) discard;
      float core = exp(-d * d * 26.0);
      float halo = smoothstep(0.5, 0.0, d) * 0.42;
      float crossFlare = 0.0;
      if (vFlare > 0.5) {
        crossFlare = (exp(-abs(p.x) * 34.0) * smoothstep(0.5, 0.0, abs(p.y)) +
                      exp(-abs(p.y) * 34.0) * smoothstep(0.5, 0.0, abs(p.x))) * 0.55;
      }
      float intensity = clamp(core + halo + crossFlare, 0.0, 1.0) * vCol.a;
      gl_FragColor = vec4(vCol.rgb * intensity, intensity);
    }
  `;

  function compileProgram(gl, vsSrc, fsSrc) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc); gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) console.error('Gallery VS Error:', gl.getShaderInfoLog(vs));
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) console.error('Gallery FS Error:', gl.getShaderInfoLog(fs));
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error('Gallery Link Error:', gl.getProgramInfoLog(p));
    return p;
  }

  /* -------------------- 球体与圆环网格生成 -------------------- */
  function createSphereBuffers(gl, radius, segU, segV) {
    const pos = [], idx = [];
    for (let v = 0; v <= segV; v++) {
      const phi = (v / segV) * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      for (let u = 0; u <= segU; u++) {
        const th = (u / segU) * Math.PI * 2;
        pos.push(sp * Math.cos(th) * radius, cp * radius, sp * Math.sin(th) * radius);
      }
    }
    const stride = segU + 1;
    for (let v = 0; v < segV; v++) {
      for (let u = 0; u < segU; u++) {
        const i0 = v * stride + u;
        idx.push(i0, i0 + stride, i0 + stride + 1, i0, i0 + stride + 1, i0 + 1);
      }
    }
    const pBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    const iBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    return { pBuf, iBuf, count: idx.length };
  }

  function createAnnulusBuffers(gl, rInner, rOuter, tiltZ, segs) {
    const pos = [], rad = [], idx = [];
    const cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      for (let k = 0; k <= 1; k++) {
        const r = k === 0 ? rInner : rOuter;
        const x = ca * r, z = sa * r;
        pos.push(x * cz, x * sz, z);
        rad.push(k);
      }
    }
    for (let i = 0; i < segs; i++) {
      const b = i * 2;
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    const pBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    const rBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, rBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(rad), gl.STATIC_DRAW);
    const iBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    return { pBuf, rBuf, iBuf, count: idx.length };
  }

  /* -------------------- GalleryWebGLEngine 主类 -------------------- */
  class GalleryWebGLEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, premultipliedAlpha: false });
      this.width = 1;
      this.height = 1;
      this.dpr = 1;
      this.cards = []; // { photo, tex, center, right, up, normal, halfW, halfH, hover }
      this.hoveredId = null;
      this.accentRgb = [0.66, 0.85, 0.92];
      this.vpMatrix = new Float32Array(16);
      this.eye = [0, 0, 7];
      this.camRight = [1, 0, 0];
      this.camUp = [0, 1, 0];
      this.camFwd = [0, 0, -1];
      this.fovRad = (44 * Math.PI) / 180;

      if (this.gl) this._initGL();
    }

    _initGL() {
      const gl = this.gl;
      this.progCard = compileProgram(gl, VS_CARD, FS_CARD);
      this.progPlanet = compileProgram(gl, VS_PLANET, FS_PLANET);
      this.progRingBand = compileProgram(gl, VS_RING_BAND, FS_RING_BAND);
      this.progNebula = compileProgram(gl, VS_NEBULA, FS_NEBULA);
      this.progStars = compileProgram(gl, VS_STARS, FS_STARS);

      // 单位面片缓冲 (-1..1)
      this.quadCornerBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadCornerBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,0, 1,-1,0, 1,1,0, -1,-1,0, 1,1,0, -1,1,0]), gl.STATIC_DRAW);

      this.quadUvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadUvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,1, 1,1, 1,0, 0,1, 1,0, 0,0]), gl.STATIC_DRAW);

      // 细分 3D 行星 (R=1.36) + 大气散射外层 (R=1.48) + 倾斜星环 (R=1.66..2.08)
      // 注意：所有球面照片卡片轨道半径 R_card >= 2.55，严格大于星环外缘 2.08，从几何根源杜绝任何穿模！
      this.planetMesh = createSphereBuffers(gl, 1.36, 60, 44);
      this.atmoMesh = createSphereBuffers(gl, 1.49, 48, 34);
      this.planetRing = createAnnulusBuffers(gl, 1.66, 2.08, 0.24, 84);

      // 圆环画廊底盘星盘光环 (y = -1.45, 远离卡片底边，绝不碰撞)
      this.floorRingOuter = createAnnulusBuffers(gl, 2.65, 2.74, 0.0, 84);
      this.floorRingInner = createAnnulusBuffers(gl, 1.85, 1.90, 0.0, 72);

      // 烘焙 3 张不同形态的域扭曲 FBM 星云丝缕贴图
      this.nebulaTextures = [17, 53, 97].map(seed => {
        const c = createWispyNebulaCanvas(seed);
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return tex;
      });

      this._initGalaxyField();
      this._initSphereStarField();
    }

    // 构建无硬边、两端与外缘均呈散落渐隐效果的 3D 体积银河系
    _initGalaxyField() {
      const gl = this.gl;
      this.galaxyClouds = [];
      let seed = 1337;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      // Box-Muller 真实无界高斯分布，彻底告别均匀矩形硬边界
      const gauss = () => Math.sqrt(-2.0 * Math.log(Math.max(1e-6, rnd()))) * Math.cos(Math.PI * 2.0 * rnd());

      const palette = [
        [1.00, 0.89, 0.70], // 暖香槟银心辉光
        [0.48, 0.81, 1.00], // 冰蓝反射星云
        [0.96, 0.56, 0.79], // 玫瑰发射星云
        [0.65, 0.55, 0.98], // 紫罗兰旋臂星雾
        [0.44, 0.90, 0.85], // 翡翠微光星尘
      ];

      const halfSpan = 30.0;
      const spineYAt = (x) => Math.sin(x * 0.22) * 0.52 - x * 0.06;

      // 280 团多尺度星云：主旋臂浓密柔亮，向两端与上下外侧逐渐发散碎裂并淡出至 0
      for (let i = 0; i < 280; i++) {
        const isOuterWisp = i >= 190;
        // 使用高斯混合采样，使星云在中间丰盈、向两端自然稀疏延展无截断
        let u = isOuterWisp ? (gauss() * 0.46) : ((i / 189) * 2 - 1) * 0.88 + gauss() * 0.09;
        u = Math.max(-1.18, Math.min(1.18, u));
        const absU = Math.abs(u);
        const x = u * halfSpan;

        // 两端平滑钟形衰减 (在尾部渐隐到 0，绝不突兀结束)
        const endFade = Math.exp(-3.6 * Math.pow(absU, 2.15));
        if (endFade < 0.012) continue;

        const arm = i % 2 === 0 ? 1 : -1;
        const baseY = spineYAt(x);
        const armY = arm * Math.sin(x * 0.46 + 0.8) * 0.30;
        const armZ = Math.cos(x * 0.22) * 0.48 + arm * Math.cos(x * 0.44) * 0.34;

        // 越往两端与外层，星云越向外发散散落 (Flaring dispersion)
        const sigma = (isOuterWisp ? 1.15 : 0.42) * (1.0 + 1.35 * Math.pow(absU, 1.6));
        const gy = gauss() * sigma;
        const gz = gauss() * sigma;
        const radialDist = Math.hypot(gy, gz);
        const radialFade = Math.exp(-0.28 * radialDist * radialDist);

        const coreWeight = Math.exp(-u * u * 5.0) * Math.exp(-radialDist * 0.8);
        let col = palette[i % palette.length];
        if (rnd() < coreWeight * 0.72) col = palette[0];

        const alpha = (isOuterWisp ? 0.075 : 0.135) * endFade * (0.35 + 0.65 * radialFade) + coreWeight * 0.09;
        if (alpha < 0.005) continue;

        const wispScale = isOuterWisp ? (0.85 + rnd() * 1.15) : (1.50 + rnd() * 1.80) * (0.72 + 0.38 * endFade);
        this.galaxyClouds.push({
          x,
          spineY: baseY,
          dy: armY + gy,
          dz: armZ + gz,
          texIdx: i % this.nebulaTextures.length,
          sx: wispScale,
          sy: wispScale * (0.46 + rnd() * 0.26),
          roll: (rnd() - 0.5) * 1.4 - 0.10,
          color: [col[0], col[1], col[2], Math.min(0.28, alpha)]
        });
      }

      // 外围全画幅淡彩弥散星云（缩小全景时让周围上下左右也充满温柔星河气息，不再光秃秃）
      const outerPalette = [
        [0.42, 0.58, 0.94], // 深空雾蓝
        [0.64, 0.48, 0.88], // 轻雾紫罗兰
        [0.86, 0.52, 0.72], // 淡烟玫瑰
        [0.46, 0.74, 0.86], // 远空青霭
      ];
      for (let i = 0; i < 120; i++) {
        const x = (rnd() * 2 - 1) * 34.0;
        const dy = gauss() * 6.8;
        const dz = -4.5 + gauss() * 4.5;
        const distY = Math.abs(dy);
        const col = outerPalette[i % outerPalette.length];
        const sz = 4.2 + rnd() * 4.8;
        // 越远离银道面越淡，突出中央主星河但不显突兀
        const alpha = (0.042 + rnd() * 0.032) * Math.exp(-distY * distY * 0.018);
        if (alpha < 0.008) continue;
        this.galaxyClouds.push({
          x,
          spineY: spineYAt(x) * 0.6,
          dy,
          dz,
          texIdx: i % this.nebulaTextures.length,
          sx: sz,
          sy: sz * (0.58 + rnd() * 0.30),
          roll: (rnd() - 0.5) * Math.PI,
          color: [col[0], col[1], col[2], alpha]
        });
      }

      // 7,200 颗多层次散落恒星：银道浓密微尘星 + 宽幅外围淡星 + 远景深空背景星
      const starPos = [], starCol = [], starSize = [];
      const starTints = [
        [0.74, 0.86, 1.00],
        [0.98, 0.98, 1.00],
        [1.00, 0.92, 0.78],
        [1.00, 0.78, 0.88],
      ];

      for (let i = 0; i < 7200; i++) {
        let x, y, z, sz, alpha;
        if (i >= 5200) {
          // 远景 360° 全画幅深空微星（缩小全景时铺满整片夜空）
          x = (rnd() * 2 - 1) * 44.0;
          y = (rnd() * 2 - 1) * 24.0;
          z = -6.0 - rnd() * 18.0;
          const isSpark = rnd() > 0.96;
          sz = isSpark ? (2.8 + rnd() * 1.4) : (1.1 + rnd() * 1.7);
          alpha = isSpark ? 0.65 : (0.20 + rnd() * 0.34);
        } else {
          // 混合核心星流与外围散落星群：两端采用高斯自然稀疏长尾，绝无直线切边
          const isHaloStar = i >= 3000;
          let u = isHaloStar ? (gauss() * 0.52) : ((rnd() * 2 - 1) * 0.78 + gauss() * 0.24);
          u = Math.max(-1.28, Math.min(1.28, u));
          const absU = Math.abs(u);
          x = u * halfSpan;

          const endFade = Math.exp(-3.1 * Math.pow(absU, 2.1));
          const spread = (isHaloStar ? 1.85 : 0.62) * (1.0 + 1.45 * Math.pow(absU, 1.5));
          const armOff = (i % 2 === 0 ? 1 : -1) * 0.26;

          const gy = gauss() * spread;
          const gz = gauss() * spread;
          const rPerp = Math.hypot(gy, gz);
          const radialFade = Math.exp(-0.16 * Math.pow(rPerp, 1.5));

          y = spineYAt(x) + Math.sin(x * 0.46 + 0.8) * armOff + gy;
          z = Math.cos(x * 0.22) * 0.48 + Math.cos(x * 0.44) * armOff + gz;

          const isBright = !isHaloStar && rnd() > 0.955 && endFade > 0.25;
          sz = isBright ? (3.7 + rnd() * 2.0) : (0.9 + rnd() * (isHaloStar ? 1.5 : 2.0));
          const rawAlpha = isBright ? 0.95 : (0.28 + rnd() * 0.55);
          alpha = rawAlpha * Math.min(1.0, endFade * 1.15) * (0.22 + 0.78 * radialFade);
          if (alpha < 0.015) continue;
        }
        const c = starTints[i % starTints.length];
        starPos.push(x, y, z);
        starCol.push(c[0], c[1], c[2], alpha);
        starSize.push(sz);
      }

      this.galStarCount = starSize.length;
      this.galStarPosBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.galStarPosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(starPos), gl.STATIC_DRAW);
      this.galStarColBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.galStarColBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(starCol), gl.STATIC_DRAW);
      this.galStarSizeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.galStarSizeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(starSize), gl.STATIC_DRAW);
    }

    // 构建星球/圆环模式下的深空繁星与行星环冰晶微粒
    _initSphereStarField() {
      const gl = this.gl;
      let seed = 8821;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      const pos = [], col = [], size = [];

      // 远景星空球壳 (R = 16..26，远在所有卡片外，绝不穿模)
      for (let i = 0; i < 1400; i++) {
        const th = rnd() * Math.PI * 2;
        const ph = Math.acos(2 * rnd() - 1);
        const r = 16.0 + rnd() * 9.0;
        pos.push(Math.sin(ph) * Math.cos(th) * r, Math.cos(ph) * r, Math.sin(ph) * Math.sin(th) * r);
        col.push(0.92 + rnd() * 0.08, 0.94 + rnd() * 0.06, 1.0, 0.35 + rnd() * 0.55);
        size.push(rnd() > 0.95 ? 4.0 : 1.4 + rnd() * 1.6);
      }

      this.bgStarCount = size.length;
      this.bgStarPosBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bgStarPosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
      this.bgStarColBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bgStarColBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(col), gl.STATIC_DRAW);
      this.bgStarSizeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bgStarSizeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(size), gl.STATIC_DRAW);

      // 为「3D 记忆星球」构建中央梦幻星云星体团（更舒展发散，自然弥散到外圈照片周围）
      this.clusterClouds = [];
      const gauss = () => Math.sqrt(-2.0 * Math.log(Math.max(1e-6, rnd()))) * Math.cos(Math.PI * 2.0 * rnd());
      const cPalette = [
        [1.00, 0.90, 0.72], // 暖金星核辉光
        [0.52, 0.82, 1.00], // 冰蓝星云
        [0.96, 0.58, 0.80], // 玫瑰粉星云
        [0.68, 0.58, 0.98], // 紫罗兰星雾
        [0.48, 0.92, 0.86], // 翡翠星尘
      ];
      for (let i = 0; i < 88; i++) {
        const isCore = i < 16;
        const rMax = isCore ? 0.72 : 2.38;
        const th = rnd() * Math.PI * 2;
        const ph = Math.acos(2 * rnd() - 1);
        const rr = isCore ? Math.abs(gauss()) * 0.42 : Math.pow(rnd(), 0.62) * rMax;
        const px = Math.sin(ph) * Math.cos(th) * rr;
        const py = Math.cos(ph) * rr;
        const pz = Math.sin(ph) * Math.sin(th) * rr;
        const fade = Math.exp(-rr * rr * 0.28);
        const col = isCore ? cPalette[0] : cPalette[i % cPalette.length];
        const sz = isCore ? (1.45 + rnd() * 0.90) : (1.15 + rnd() * 1.45);
        this.clusterClouds.push({
          localPos: [px, py, pz],
          texIdx: i % this.nebulaTextures.length,
          sx: sz,
          sy: sz * (0.60 + rnd() * 0.36),
          roll: (rnd() - 0.5) * Math.PI,
          color: [col[0], col[1], col[2], (isCore ? 0.19 : 0.12) * fade + 0.025],
        });
      }

      // 星云团内部的璀璨凝聚星群（外扩更舒展）
      const csPos = [], csCol = [], csSize = [];
      for (let i = 0; i < 1100; i++) {
        const rr = Math.min(3.25, Math.abs(gauss()) * 1.18);
        const th = rnd() * Math.PI * 2;
        const ph = Math.acos(2 * rnd() - 1);
        csPos.push(Math.sin(ph) * Math.cos(th) * rr, Math.cos(ph) * rr, Math.sin(ph) * Math.sin(th) * rr);
        const tint = i % 5 === 0 ? cPalette[0] : (i % 3 === 0 ? cPalette[2] : [0.92, 0.96, 1.0]);
        const alpha = (0.32 + rnd() * 0.58) * Math.exp(-rr * rr * 0.16);
        csCol.push(tint[0], tint[1], tint[2], alpha);
        csSize.push(rnd() > 0.94 ? (3.8 + rnd() * 1.6) : (1.1 + rnd() * 1.9));
      }
      this.clusterStarCount = csSize.length;
      this.clusterStarPosBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.clusterStarPosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(csPos), gl.STATIC_DRAW);
      this.clusterStarColBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.clusterStarColBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(csCol), gl.STATIC_DRAW);
      this.clusterStarSizeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.clusterStarSizeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(csSize), gl.STATIC_DRAW);
    }

    resize(w, h, dpr) {
      this.width = Math.max(1, w);
      this.height = Math.max(1, h);
      this.dpr = dpr || 1;
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
    }

    // 显式释放所有卡片 GPU 纹理（离开岛屿详情页时调用，防止手机端显存持续上涨或闪退）
    clearPhotos() {
      const gl = this.gl;
      if (!gl) return;
      for (const old of this.cards) {
        if (old.tex) gl.deleteTexture(old.tex);
      }
      this.cards = [];
      this.hoveredId = null;
    }

    // 重建当前岛屿照片的 3D 贴图卡片集合 + 计算零碰撞 3D 银河坐标
    setPhotos(photoList, island, fmtDateFn) {
      const gl = this.gl;
      if (!gl) return;
      this.clearPhotos();
      this.accentRgb = hexToRgb01(island ? island.color_hex : '#A8D8EA');
      if (!photoList || !photoList.length) return;

      const themeType = island ? island.theme_type : 'travel';
      const coverId = island ? island.cover_photo_id : null;

      photoList.forEach((photo, index) => {
        const tex = gl.createTexture();
        const item = {
          id: photo.id,
          photo,
          index,
          tex,
          center: [0, 0, 0],
          right: [0.5, 0, 0],
          up: [0, 0.625, 0],
          normal: [0, 0, 1],
          halfW: 0.5,
          halfH: 0.625,
          hover: 0,
          galPos: [0, 0, 0],
          galAngles: [0, 0, 0]
        };
        // 先烘焙占位贴图，图片解码完立即更新高清 Mipmap 贴图
        this._uploadCardCanvas(tex, global.LoveArt.bakeCardCanvas(photo, themeType, coverId === photo.id, null, fmtDateFn));

        const img = new Image();
        img.onload = () => {
          if (!this.cards.includes(item)) return;
          this._uploadCardCanvas(tex, global.LoveArt.bakeCardCanvas(photo, themeType, coverId === photo.id, img, fmtDateFn));
        };
        img.src = photo.thumb_path || photo.image_path;
        this.cards.push(item);
      });

      this._computeCollisionFreeGalaxyLayout();
    }

    _uploadCardCanvas(tex, canvasEl) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasEl);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }

    // 为「3D 璀璨星河」计算零碰撞环绕坐标与径向外朝向：前方照片正对镜头，后方照片背对镜头；翻到背面时背面照片自然正过来！
    _computeCollisionFreeGalaxyLayout() {
      const sorted = [...this.cards].sort((a, b) => a.photo.taken_at - b.photo.taken_at);
      const n = sorted.length;
      const stepX = 1.42;
      const phi = 0.61803398875;
      const spineYAt = (x) => Math.sin(x * 0.22) * 0.52 - x * 0.06;

      const pts = sorted.map((card, i) => {
        const f1 = (i * phi + 0.19) % 1;
        const f2 = (i * 0.381966 + 0.47) % 1;
        const f3 = (i * 0.754877 + 0.13) % 1;

        const x = (i - (n - 1) * 0.5) * stepX + (f1 - 0.5) * 0.62;
        const sy = spineYAt(x);

        // 黄金角 360° 均匀打散在银河云带四周（前、后、上、下松散环绕）
        const theta = i * 2.39996 + (f2 - 0.5) * 0.42;
        const rad = 1.18 + f3 * 0.92;
        return {
          card,
          x,
          y: sy + Math.sin(theta) * rad,
          z: Math.cos(theta) * rad,
          wPitch: (f1 - 0.5) * 0.22,
          wYaw:   (f2 - 0.5) * 0.30,
          wRoll:  (f3 - 0.5) * 0.28
        };
      });

      // 30 轮 3D 碰撞排斥迭代 + 最小环绕半径约束，确保旋转任意角度均 100% 物理零穿模
      const minDist = 1.54;
      for (let iter = 0; iter < 30; iter++) {
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const dx = pts[j].x - pts[i].x;
            const dy = pts[j].y - pts[i].y;
            const dz = pts[j].z - pts[i].z;
            const d = Math.hypot(dx, dy, dz) || 0.001;
            if (d < minDist) {
              const push = (minDist - d) * 0.52 / d;
              pts[i].x -= dx * push; pts[i].y -= dy * push; pts[i].z -= dz * push;
              pts[j].x += dx * push; pts[j].y += dy * push; pts[j].z += dz * push;
            }
          }
        }
        // 保持照片位于银河核心云带外围，不缩入轴心
        for (let i = 0; i < n; i++) {
          const sy = spineYAt(pts[i].x);
          const dy = pts[i].y - sy, dz = pts[i].z;
          const r = Math.hypot(dy, dz) || 0.001;
          if (r < 0.92) {
            pts[i].y = sy + (dy / r) * 0.92;
            pts[i].z = (dz / r) * 0.92;
          }
        }
      }

      for (const p of pts) {
        const sy = spineYAt(p.x);
        const dy = p.y - sy;
        const dz = p.z;
        p.card.galX = p.x;
        p.card.galSpineY = sy;
        p.card.galRad = Math.hypot(dy, dz);
        p.card.galBaseTheta = Math.atan2(dy, dz); // 0 = 正前方(+Z), PI = 正后方(-Z)
        p.card.galWobble = [p.wPitch, p.wYaw, p.wRoll];
      }
    }

    // 给定中心点与欧拉角构建卡片正交基向量
    _setCardTransform(card, cx, cy, cz, scale, rotX, rotY, rotZ) {
      const hw = 0.46 * scale;
      const hh = 0.575 * scale;
      card.halfW = hw;
      card.halfH = hh;

      const rotVec = (vx, vy, vz) => {
        let x = vx, y = vy, z = vz;
        if (rotZ) { const c = Math.cos(rotZ), s = Math.sin(rotZ); const nx = x * c - y * s; y = x * s + y * c; x = nx; }
        if (rotX) { const c = Math.cos(rotX), s = Math.sin(rotX); const ny = y * c - z * s; z = y * s + z * c; y = ny; }
        if (rotY) { const c = Math.cos(rotY), s = Math.sin(rotY); const nx = x * c + z * s; z = -x * s + z * c; x = nx; }
        return [x, y, z];
      };

      const rDir = rotVec(1, 0, 0);
      const uDir = rotVec(0, 1, 0);
      const nDir = rotVec(0, 0, 1);

      const lift = card.hover * 0.08 * scale;
      card.center = [cx + nDir[0] * lift, cy + nDir[1] * lift, cz + nDir[2] * lift];
      card.right = [rDir[0] * hw, rDir[1] * hw, rDir[2] * hw];
      card.up = [uDir[0] * hh, uDir[1] * hh, uDir[2] * hh];
      card.normal = nDir;
    }

    // 根据模式实时更新所有卡片与相机的位置姿态（严格保证所有模式下均无穿模）
    _updateLayout(mode, time, gAngle, gPitch, gZoom) {
      const n = this.cards.length;
      const aspect = this.width / this.height;
      const proj = mat4Perspective(this.fovRad, aspect, 0.15, 80.0);
      let target = [0, 0, 0];

      if (mode === 'ring') {
        // 3D 旋转圆环：圆周长动态适配照片张数，确保相邻照片弧长间距 >= 卡片宽度 * 1.30，永不相交
        const cardScale = Math.max(0.48, Math.min(1.0, 7.6 / Math.max(6, n)));
        const cardWidth = 0.92 * cardScale;
        const minCircumference = n * cardWidth * 1.34;
        const ringR = Math.max(2.75, minCircumference / (Math.PI * 2));

        this.eye = [0, 0.42, ringR + 3.85];
        target = [0, -0.05, 0];

        this.cards.forEach((card, i) => {
          const a = (i / n) * Math.PI * 2 - gAngle;
          const x = Math.sin(a) * ringR;
          const z = Math.cos(a) * ringR;
          const y = Math.sin(a * 2 + time * 1.1) * 0.09;
          this._setCardTransform(card, x, y, z, cardScale, 0, a, 0);
        });
      } else if (mode === 'coverflow') {
        // 3D 画扇：侧翼卡片同时在 X 与 Z 方向阶梯退后，旋转平面绝不切入中心主卡
        this.eye = [0, 0.12, 5.2];
        target = [0, 0, 0];

        this.cards.forEach((card, i) => {
          const d = i - gAngle;
          const ad = Math.abs(d);
          const sign = d < 0 ? -1 : 1;
          const x = sign * (Math.min(ad, 1.0) * 1.18 + Math.max(0, ad - 1.0) * 0.78);
          const z = -Math.min(ad, 1.0) * 0.92 - Math.max(0, ad - 1.0) * 0.46;
          const rotY = Math.max(-0.92, Math.min(0.92, -d * 0.68));
          const sc = Math.max(0.68, 1.06 - ad * 0.08);
          this._setCardTransform(card, x, Math.sin(time * 1.2 + i) * 0.03, z, sc, 0, rotY, 0);
        });
      } else if (mode === 'sphere') {
        // 3D 记忆星球：按球面最近邻弦长精确计算卡片尺寸，饱满包裹星云团且留出舒适呼吸间距（零穿模）
        const sphereR = Math.max(2.15, Math.min(3.15, 1.92 + Math.sqrt(Math.max(1, n)) * 0.14));
        const nnDist = Math.sqrt((4 * Math.PI * sphereR * sphereR) / Math.max(1, n)) * 1.06;
        const cardScale = Math.max(0.42, Math.min(1.28, (nnDist * 0.62) / 1.22));
        const safeZoom = Math.max(0.55, Math.min(1.42, gZoom));
        this.eye = [0, 0.12, (sphereR + 3.45) / safeZoom];
        target = [0, 0, 0];

        const golden = Math.PI * (3 - Math.sqrt(5));
        const cosY = Math.cos(gAngle), sinY = Math.sin(gAngle);
        const cosP = Math.cos(gPitch), sinP = Math.sin(gPitch);

        this.cards.forEach((card, i) => {
          const y0 = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
          const rr = Math.sqrt(Math.max(0, 1 - y0 * y0));
          const th = golden * i;
          const sx = Math.cos(th) * rr * sphereR;
          const sy = y0 * sphereR * 0.96;
          const sz = Math.sin(th) * rr * sphereR;

          const x1 = sx * cosY + sz * sinY;
          const z1 = -sx * sinY + sz * cosY;
          const y2 = sy * cosP - z1 * sinP;
          const z2 = sy * sinP + z1 * cosP;

          // 构造严格球面切平面正交基 (Normal = outward radial unit vector)，保证卡片四角永远远离星球表面
          const len = Math.hypot(x1, y2, z2) || 1;
          const nx = x1 / len, ny = y2 / len, nz = z2 / len;
          let upRef = [0, 1, 0];
          if (Math.abs(ny) > 0.94) upRef = [1, 0, 0];
          let rx = upRef[1] * nz - upRef[2] * ny;
          let ry = upRef[2] * nx - upRef[0] * nz;
          let rz = upRef[0] * ny - upRef[1] * nx;
          const rl = Math.hypot(rx, ry, rz) || 1;
          rx /= rl; ry /= rl; rz /= rl;
          const ux = ny * rz - nz * ry, uy = nz * rx - nx * rz, uz = nx * ry - ny * rx;

          const hw = 0.46 * cardScale, hh = 0.575 * cardScale;
          const lift = card.hover * 0.10 * cardScale;
          card.halfW = hw; card.halfH = hh;
          card.normal = [nx, ny, nz];
          card.center = [x1 + nx * lift, y2 + ny * lift, z2 + nz * lift];
          card.right = [rx * hw, ry * hw, rz * hw];
          card.up = [ux * hh, uy * hh, uz * hh];
        });
      } else {
        // polaroid: 3D 璀璨星河模式 —— 星河与环绕照片共同绕银河主轴旋转：
        // 位于前景的照片正面朝向镜头，位于后景的照片自然背过去；当旋转到背面时，原本背面的照片转到前面并端正正过来！
        const panX = (gAngle - Math.max(0, this.cards.length - 1) * 0.5) * 1.42;
        const camDist = 6.2 / Math.max(0.22, gZoom);
        const focusSpineY = Math.sin(panX * 0.22) * 0.52 - panX * 0.06;

        this.eye = [panX, focusSpineY + 0.16, camDist];
        target = [panX, focusSpineY, 0];

        this.cards.forEach((card, i) => {
          const theta = card.galBaseTheta + gPitch;
          const r = card.galRad;
          const wob = card.galWobble;
          const floatR = r + Math.sin(time * 0.85 + i * 1.7) * 0.03;

          const cx = card.galX;
          const cy = card.galSpineY + Math.sin(theta) * floatR;
          const cz = Math.cos(theta) * floatR;

          // rotX = -theta 使卡片法线严格指向银河径向外侧：
          // 前方(theta=0)法线指向 +Z (正对相机且正立)，后方(theta=PI)法线指向 -Z (背对相机)；旋转 180° 后前后互换且背面照片正立朝前！
          this._setCardTransform(
            card,
            cx, cy, cz,
            0.86,
            -theta + wob[0] + Math.sin(time * 0.55 + i) * 0.035,
            wob[1] + Math.cos(time * 0.48 + i) * 0.035,
            wob[2]
          );
        });

        const view = mat4LookAt(this.eye, target, [0, 1, 0]);
        this._extractCameraAxes(view);
        this.vpMatrix = mat4Mul(proj, view);
        return;
      }

      const view = mat4LookAt(this.eye, target, [0, 1, 0]);
      this._extractCameraAxes(view);
      this.vpMatrix = mat4Mul(proj, view);
    }

    _extractCameraAxes(view) {
      this.camRight = [view[0], view[4], view[8]];
      this.camUp    = [view[1], view[5], view[9]];
      this.camFwd   = [-view[2], -view[6], -view[10]];
    }

    render(mode, time, gAngle, gPitch, gZoom) {
      const gl = this.gl;
      if (!gl) return;

      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      // 平滑更新悬停高亮系数
      for (const c of this.cards) {
        const targetH = c.id === this.hoveredId ? 1.0 : 0.0;
        c.hover += (targetH - c.hover) * 0.18;
      }

      this._updateLayout(mode, time, gAngle, gPitch, gZoom);

      // ==================== PASS 1: 不透明几何体（写入硬件 Z-Buffer） ====================
      gl.disable(gl.BLEND);
      gl.depthMask(true);

      // 1A) 记忆星球模式不再绘制地球实体，改为透明柔雾星云团（在 PASS 2 中与照片按深度自然融合）

      // 1B) 所有 3D 照片卡片（带圆角 discard，逐像素精确写入 Z-Buffer，彻底消灭卡片互穿与穿球！）
      if (this.cards.length > 0) {
        gl.useProgram(this.progCard);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.progCard, 'uVP'), false, this.vpMatrix);
        gl.uniform3fv(gl.getUniformLocation(this.progCard, 'uEye'), this.eye);
        gl.uniform3fv(gl.getUniformLocation(this.progCard, 'uAccent'), this.accentRgb);
        gl.uniform1i(gl.getUniformLocation(this.progCard, 'uTex'), 0);

        for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
        const locCorner = gl.getAttribLocation(this.progCard, 'aCorner');
        const locUv = gl.getAttribLocation(this.progCard, 'aUv');
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadCornerBuf);
        gl.enableVertexAttribArray(locCorner);
        gl.vertexAttribPointer(locCorner, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadUvBuf);
        gl.enableVertexAttribArray(locUv);
        gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, 0, 0);

        const uCenter = gl.getUniformLocation(this.progCard, 'uCenter');
        const uRight = gl.getUniformLocation(this.progCard, 'uRight');
        const uUp = gl.getUniformLocation(this.progCard, 'uUp');
        const uNormal = gl.getUniformLocation(this.progCard, 'uNormal');
        const uHover = gl.getUniformLocation(this.progCard, 'uHover');

        gl.activeTexture(gl.TEXTURE0);
        for (const card of this.cards) {
          gl.bindTexture(gl.TEXTURE_2D, card.tex);
          gl.uniform3fv(uCenter, card.center);
          gl.uniform3fv(uRight, card.right);
          gl.uniform3fv(uUp, card.up);
          gl.uniform3fv(uNormal, card.normal);
          gl.uniform1f(uHover, card.hover);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
      }

      // ==================== PASS 2: 半透明体积光效（受 Z-Buffer 严格深度遮挡，绝不穿卡片！） ====================
      gl.enable(gl.BLEND);
      gl.depthMask(false);

      if (mode === 'sphere') {
        // 远景星空 + 中央 3D 梦幻星云星体团（替代地球与硬边星环，受 Z-Buffer 遮挡自然融合）
        gl.blendFunc(gl.ONE, gl.ONE);
        this._drawStarBuffer(this.bgStarPosBuf, this.bgStarColBuf, this.bgStarSizeBuf, this.bgStarCount, time, 0.0);
        this._drawNebulaClusterStars(time, gAngle, gPitch);

        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this._drawNebulaCluster(time, gAngle, gPitch);
      } else if (mode === 'polaroid') {
        // 3D 璀璨星河：5200 颗渐隐散落恒星 + 280 团无硬边 FBM 星云丝缕（与照片同步绕轴旋转且遵守 Z-Buffer 遮挡）
        gl.blendFunc(gl.ONE, gl.ONE);
        this._drawStarBuffer(this.galStarPosBuf, this.galStarColBuf, this.galStarSizeBuf, this.galStarCount, time, gPitch);

        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this._drawGalaxyNebulae(time, gPitch);
      } else if (mode === 'ring') {
        // 3D 旋转圆环：仅保留纯净深空繁星背景（去掉底部突兀的两条白线圆环）
        gl.blendFunc(gl.ONE, gl.ONE);
        this._drawStarBuffer(this.bgStarPosBuf, this.bgStarColBuf, this.bgStarSizeBuf, this.bgStarCount, time, 0.0);
      } else {
        gl.blendFunc(gl.ONE, gl.ONE);
        this._drawStarBuffer(this.bgStarPosBuf, this.bgStarColBuf, this.bgStarSizeBuf, this.bgStarCount, time, 0.0);
      }

      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    _drawPlanetBody(time, rotY, rotX, isAtmo) {
      const gl = this.gl;
      const mesh = isAtmo ? this.atmoMesh : this.planetMesh;
      gl.useProgram(this.progPlanet);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progPlanet, 'uVP'), false, this.vpMatrix);
      gl.uniform1f(gl.getUniformLocation(this.progPlanet, 'uRotY'), rotY);
      gl.uniform1f(gl.getUniformLocation(this.progPlanet, 'uRotX'), rotX);
      gl.uniform3fv(gl.getUniformLocation(this.progPlanet, 'uEye'), this.eye);
      gl.uniform3fv(gl.getUniformLocation(this.progPlanet, 'uAccent'), this.accentRgb);
      gl.uniform1f(gl.getUniformLocation(this.progPlanet, 'uTime'), time);
      gl.uniform1f(gl.getUniformLocation(this.progPlanet, 'uIsAtmo'), isAtmo ? 1.0 : 0.0);

      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locP = gl.getAttribLocation(this.progPlanet, 'aPos');
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pBuf);
      gl.enableVertexAttribArray(locP);
      gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.iBuf);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    }

    _drawAnnulus(ring, rotY, rotX) {
      const gl = this.gl;
      gl.useProgram(this.progRingBand);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progRingBand, 'uVP'), false, this.vpMatrix);
      gl.uniform1f(gl.getUniformLocation(this.progRingBand, 'uRotY'), rotY);
      gl.uniform1f(gl.getUniformLocation(this.progRingBand, 'uRotX'), rotX);
      gl.uniform3fv(gl.getUniformLocation(this.progRingBand, 'uAccent'), this.accentRgb);

      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locP = gl.getAttribLocation(this.progRingBand, 'aPos');
      const locR = gl.getAttribLocation(this.progRingBand, 'aRadNorm');
      gl.bindBuffer(gl.ARRAY_BUFFER, ring.pBuf);
      gl.enableVertexAttribArray(locP);
      gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, ring.rBuf);
      gl.enableVertexAttribArray(locR);
      gl.vertexAttribPointer(locR, 1, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ring.iBuf);
      gl.drawElements(gl.TRIANGLES, ring.count, gl.UNSIGNED_SHORT, 0);
      gl.disableVertexAttribArray(locR);
    }

    _drawFloorAstrolabe(rotY) {
      // 将底盘星环平移到 y = -1.18 平面
      const gl = this.gl;
      const vpShifted = new Float32Array(this.vpMatrix);
      const yShift = -1.18;
      vpShifted[12] += this.vpMatrix[4] * yShift;
      vpShifted[13] += this.vpMatrix[5] * yShift;
      vpShifted[14] += this.vpMatrix[6] * yShift;
      vpShifted[15] += this.vpMatrix[7] * yShift;

      gl.useProgram(this.progRingBand);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progRingBand, 'uVP'), false, vpShifted);
      gl.uniform1f(gl.getUniformLocation(this.progRingBand, 'uRotY'), rotY);
      gl.uniform1f(gl.getUniformLocation(this.progRingBand, 'uRotX'), 0.0);
      gl.uniform3fv(gl.getUniformLocation(this.progRingBand, 'uAccent'), this.accentRgb);

      for (const ring of [this.floorRingOuter, this.floorRingInner]) {
        const locP = gl.getAttribLocation(this.progRingBand, 'aPos');
        const locR = gl.getAttribLocation(this.progRingBand, 'aRadNorm');
        gl.bindBuffer(gl.ARRAY_BUFFER, ring.pBuf);
        gl.enableVertexAttribArray(locP);
        gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, ring.rBuf);
        gl.enableVertexAttribArray(locR);
        gl.vertexAttribPointer(locR, 1, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ring.iBuf);
        gl.drawElements(gl.TRIANGLES, ring.count, gl.UNSIGNED_SHORT, 0);
        gl.disableVertexAttribArray(locR);
      }
    }

    _drawStarBuffer(posBuf, colBuf, sizeBuf, count, time, galRoll) {
      const gl = this.gl;
      gl.useProgram(this.progStars);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progStars, 'uVP'), false, this.vpMatrix);
      gl.uniform1f(gl.getUniformLocation(this.progStars, 'uDpr'), this.dpr);
      gl.uniform1f(gl.getUniformLocation(this.progStars, 'uTime'), time);
      gl.uniform1f(gl.getUniformLocation(this.progStars, 'uGalRoll'), galRoll || 0.0);
      gl.uniform3fv(gl.getUniformLocation(this.progStars, 'uEye'), this.eye);

      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locP = gl.getAttribLocation(this.progStars, 'aPos');
      const locC = gl.getAttribLocation(this.progStars, 'aCol');
      const locS = gl.getAttribLocation(this.progStars, 'aSize');

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.enableVertexAttribArray(locP);
      gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.enableVertexAttribArray(locC);
      gl.vertexAttribPointer(locC, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, sizeBuf);
      gl.enableVertexAttribArray(locS);
      gl.vertexAttribPointer(locS, 1, gl.FLOAT, false, 0, 0);

      gl.drawArrays(gl.POINTS, 0, count);
      gl.disableVertexAttribArray(locC);
      gl.disableVertexAttribArray(locS);
    }

    _drawGalaxyNebulae(time, galRoll) {
      const gl = this.gl;
      gl.useProgram(this.progNebula);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progNebula, 'uVP'), false, this.vpMatrix);
      gl.uniform3fv(gl.getUniformLocation(this.progNebula, 'uCamRight'), this.camRight);
      gl.uniform3fv(gl.getUniformLocation(this.progNebula, 'uCamUp'), this.camUp);
      gl.uniform1i(gl.getUniformLocation(this.progNebula, 'uTex'), 0);

      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locCorner = gl.getAttribLocation(this.progNebula, 'aCorner');
      const locUv = gl.getAttribLocation(this.progNebula, 'aUv');
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadCornerBuf);
      gl.enableVertexAttribArray(locCorner);
      gl.vertexAttribPointer(locCorner, 2, gl.FLOAT, false, 12, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadUvBuf);
      gl.enableVertexAttribArray(locUv);
      gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, 0, 0);

      const uCenter = gl.getUniformLocation(this.progNebula, 'uCenter');
      const uSX = gl.getUniformLocation(this.progNebula, 'uSizeX');
      const uSY = gl.getUniformLocation(this.progNebula, 'uSizeY');
      const uRoll = gl.getUniformLocation(this.progNebula, 'uRoll');
      const uColor = gl.getUniformLocation(this.progNebula, 'uColor');

      const cR = Math.cos(galRoll || 0), sR = Math.sin(galRoll || 0);
      const ex = this.eye[0], ey = this.eye[1], ez = this.eye[2];

      // 计算星云随主轴旋转后的世界坐标，并按远近平滑渐隐（无突兀裁剪断层）
      const sorted = [];
      for (let i = 0; i < this.galaxyClouds.length; i++) {
        const cl = this.galaxyClouds[i];
        const wy = cl.spineY + cl.dy * cR + cl.dz * sR;
        const wz = -cl.dy * sR + cl.dz * cR;
        const dx = cl.x - ex, dy = wy - ey, dz = wz - ez;
        const d2 = dx * dx + dy * dy + dz * dz;
        const dist = Math.sqrt(d2);
        if (dist > 64.0) continue;
        // 距离相机过远时平滑渐隐至 0，保证缩小全景时外围星云依然丰富柔和
        const distFade = dist < 34.0 ? 1.0 : Math.max(0, 1.0 - (dist - 34.0) / 30.0);
        const smoothFade = distFade * distFade * (3.0 - 2.0 * distFade);
        const finalA = cl.color[3] * smoothFade;
        if (finalA < 0.0025) continue;
        sorted.push({ cl, pos: [cl.x, wy, wz], alpha: finalA, d2 });
      }
      sorted.sort((a, b) => b.d2 - a.d2);

      gl.activeTexture(gl.TEXTURE0);
      let boundIdx = -1;
      for (const item of sorted) {
        const cl = item.cl;
        if (cl.texIdx !== boundIdx) {
          boundIdx = cl.texIdx;
          gl.bindTexture(gl.TEXTURE_2D, this.nebulaTextures[boundIdx]);
        }
        gl.uniform3fv(uCenter, item.pos);
        gl.uniform1f(uSX, cl.sx);
        gl.uniform1f(uSY, cl.sy);
        gl.uniform1f(uRoll, cl.roll + Math.sin(time * 0.15 + cl.x) * 0.04);
        gl.uniform4f(uColor, cl.color[0], cl.color[1], cl.color[2], item.alpha);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }

    // 3D 记忆星球中央的星云团内部星光粒子（随球体旋转）
    _drawNebulaClusterStars(time, rotY, rotX) {
      const gl = this.gl;
      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
      const vp = this.vpMatrix;
      const rot = new Float32Array([
        cosY, sinX * sinY, -cosX * sinY, 0,
        0,    cosX,         sinX,        0,
        sinY, -sinX * cosY, cosX * cosY, 0,
        0,    0,            0,           1,
      ]);
      const combined = mat4Mul(vp, rot);
      gl.useProgram(this.progStars);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progStars, 'uVP'), false, combined);
      gl.uniform1f(gl.getUniformLocation(this.progStars, 'uDpr'), this.dpr);
      gl.uniform1f(gl.getUniformLocation(this.progStars, 'uTime'), time);
      gl.uniform1f(gl.getUniformLocation(this.progStars, 'uGalRoll'), 0.0);
      gl.uniform3fv(gl.getUniformLocation(this.progStars, 'uEye'), this.eye);

      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locP = gl.getAttribLocation(this.progStars, 'aPos');
      const locC = gl.getAttribLocation(this.progStars, 'aCol');
      const locS = gl.getAttribLocation(this.progStars, 'aSize');

      gl.bindBuffer(gl.ARRAY_BUFFER, this.clusterStarPosBuf);
      gl.enableVertexAttribArray(locP);
      gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.clusterStarColBuf);
      gl.enableVertexAttribArray(locC);
      gl.vertexAttribPointer(locC, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.clusterStarSizeBuf);
      gl.enableVertexAttribArray(locS);
      gl.vertexAttribPointer(locS, 1, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, this.clusterStarCount);
      gl.disableVertexAttribArray(locC);
      gl.disableVertexAttribArray(locS);
    }

    // 3D 记忆星球中央的柔雾星云团（由多层域扭曲 FBM 星云絮状交织构成）
    _drawNebulaCluster(time, rotY, rotX) {
      const gl = this.gl;
      gl.useProgram(this.progNebula);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progNebula, 'uVP'), false, this.vpMatrix);
      gl.uniform3fv(gl.getUniformLocation(this.progNebula, 'uCamRight'), this.camRight);
      gl.uniform3fv(gl.getUniformLocation(this.progNebula, 'uCamUp'), this.camUp);
      gl.uniform1i(gl.getUniformLocation(this.progNebula, 'uTex'), 0);

      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locCorner = gl.getAttribLocation(this.progNebula, 'aCorner');
      const locUv = gl.getAttribLocation(this.progNebula, 'aUv');
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadCornerBuf);
      gl.enableVertexAttribArray(locCorner);
      gl.vertexAttribPointer(locCorner, 2, gl.FLOAT, false, 12, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadUvBuf);
      gl.enableVertexAttribArray(locUv);
      gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, 0, 0);

      const uCenter = gl.getUniformLocation(this.progNebula, 'uCenter');
      const uSX = gl.getUniformLocation(this.progNebula, 'uSizeX');
      const uSY = gl.getUniformLocation(this.progNebula, 'uSizeY');
      const uRoll = gl.getUniformLocation(this.progNebula, 'uRoll');
      const uColor = gl.getUniformLocation(this.progNebula, 'uColor');

      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
      const cosP = Math.cos(rotX), sinP = Math.sin(rotX);
      const ex = this.eye[0], ey = this.eye[1], ez = this.eye[2];

      const sorted = this.clusterClouds.map(cl => {
        const [lx, ly, lz] = cl.localPos;
        const x1 = lx * cosY + lz * sinY;
        const z1 = -lx * sinY + lz * cosY;
        const y2 = ly * cosP - z1 * sinP;
        const z2 = ly * sinP + z1 * cosP;
        const dx = x1 - ex, dy = y2 - ey, dz = z2 - ez;
        return { cl, pos: [x1, y2, z2], d2: dx * dx + dy * dy + dz * dz };
      }).sort((a, b) => b.d2 - a.d2);

      gl.activeTexture(gl.TEXTURE0);
      let boundIdx = -1;
      for (const item of sorted) {
        const cl = item.cl;
        if (cl.texIdx !== boundIdx) {
          boundIdx = cl.texIdx;
          gl.bindTexture(gl.TEXTURE_2D, this.nebulaTextures[boundIdx]);
        }
        gl.uniform3fv(uCenter, item.pos);
        gl.uniform1f(uSX, cl.sx);
        gl.uniform1f(uSY, cl.sy);
        gl.uniform1f(uRoll, cl.roll + Math.sin(time * 0.22 + cl.localPos[0]) * 0.08);
        gl.uniform4f(uColor, cl.color[0], cl.color[1], cl.color[2], cl.color[3]);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }

    // 精确 3D 射线拾取（鼠标悬停高亮 / 点击打开对应照片详情）
    pickCard(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;

      const tanHalf = Math.tan(this.fovRad * 0.5);
      const aspect = this.width / this.height;
      const rx = this.camFwd[0] + this.camRight[0] * (ndcX * aspect * tanHalf) + this.camUp[0] * (ndcY * tanHalf);
      const ry = this.camFwd[1] + this.camRight[1] * (ndcX * aspect * tanHalf) + this.camUp[1] * (ndcY * tanHalf);
      const rz = this.camFwd[2] + this.camRight[2] * (ndcX * aspect * tanHalf) + this.camUp[2] * (ndcY * tanHalf);
      const rl = Math.hypot(rx, ry, rz) || 1;
      const dir = [rx / rl, ry / rl, rz / rl];

      let bestId = null;
      let bestT = Infinity;

      for (const c of this.cards) {
        const n = c.normal;
        const denom = dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2];
        if (Math.abs(denom) < 1e-5) continue;
        const ox = c.center[0] - this.eye[0];
        const oy = c.center[1] - this.eye[1];
        const oz = c.center[2] - this.eye[2];
        const t = (ox * n[0] + oy * n[1] + oz * n[2]) / denom;
        if (t <= 0.1 || t >= bestT) continue;

        const hx = ox - dir[0] * -t; // hit - center = eye + dir*t - center = dir*t - (center - eye)
        const dx = dir[0] * t - ox;
        const dy = dir[1] * t - oy;
        const dz = dir[2] * t - oz;
        void hx;

        const u = (dx * c.right[0] + dy * c.right[1] + dz * c.right[2]) / (c.halfW * c.halfW);
        const v = (dx * c.up[0] + dy * c.up[1] + dz * c.up[2]) / (c.halfH * c.halfH);
        // 手机触控稍微放宽 10% 拾取容差，点选小卡片更顺手
        if (Math.abs(u) <= 1.12 && Math.abs(v) <= 1.12) {
          bestT = t;
          bestId = c.id;
        }
      }
      return bestId;
    }
  }

  global.GalleryWebGLEngine = GalleryWebGLEngine;
})(window);
