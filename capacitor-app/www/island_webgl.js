/* ==========================================================================
 * LoveIsles — Hardware Z-Buffered WebGL 3D Floating Sky Island & Couple Engine
 * 真实 WebGL 逐像素深度缓冲 (DEPTH_TEST) + 半球光照/边缘光着色器，彻底杜绝穿模与廉价色块感
 * ========================================================================== */
(function (global) {
  'use strict';

  /* -------------------- 基础 3D 矩阵与向量工具 -------------------- */
  function mat4Identity() {
    return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  }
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
    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    let xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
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
    const h = (hex || '#ffffff').replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255
    ];
  }
  function mixRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  /* -------------------- 3D 网格构建器 (Position + Normal + Color + AO/Mat) -------------------- */
  // matFlag: 0 = 标准柔和漫反射, 1 = 水面波光材质, 2 = 自发光暖光材质, 3 = 角色丝滑肌肤/织物
  class MeshBuilder {
    constructor() {
      this.pos = [];
      this.nor = [];
      this.col = [];
      this.idx = [];
      this.vCount = 0;
    }
    addVertex(x, y, z, nx, ny, nz, r, g, b, ao = 1.0, mat = 0.0) {
      this.pos.push(x, y, z);
      const nl = Math.hypot(nx, ny, nz) || 1;
      this.nor.push(nx / nl, ny / nl, nz / nl);
      this.col.push(r, g, b, ao + mat * 2.0); // 打包 ao(0..1.2) 与材质标记
      return this.vCount++;
    }
    addTri(i0, i1, i2) {
      this.idx.push(i0, i1, i2);
    }
    addQuad(i0, i1, i2, i3) {
      this.idx.push(i0, i1, i2, i0, i2, i3);
    }

    // 变换辅助：局部旋转+平移
    transformPoint(lx, ly, lz, tx, ty, tz, rotY = 0, rotX = 0, rotZ = 0) {
      let x = lx, y = ly, z = lz;
      if (rotZ) { const c = Math.cos(rotZ), s = Math.sin(rotZ); const nx = x * c - y * s; y = x * s + y * c; x = nx; }
      if (rotX) { const c = Math.cos(rotX), s = Math.sin(rotX); const ny = y * c - z * s; z = y * s + z * c; y = ny; }
      if (rotY) { const c = Math.cos(rotY), s = Math.sin(rotY); const nx = x * c + z * s; z = -x * s + z * c; x = nx; }
      return [x + tx, y + ty, z + tz];
    }
    transformDir(lx, ly, lz, rotY = 0, rotX = 0, rotZ = 0) {
      return this.transformPoint(lx, ly, lz, 0, 0, 0, rotY, rotX, rotZ);
    }

    // 光滑椭球（带上下渐变色与环境光遮蔽）
    addEllipsoid(cx, cy, cz, rx, ry, rz, colTop, colBot, segU = 20, segV = 14, ao = 1.0, mat = 0.0, rotY = 0, rotX = 0, rotZ = 0) {
      const base = this.vCount;
      for (let v = 0; v <= segV; v++) {
        const phi = (v / segV) * Math.PI;
        const sp = Math.sin(phi), cp = Math.cos(phi);
        const tCol = 1 - v / segV;
        const c = mixRgb(colBot, colTop, tCol);
        const vAo = ao * (0.76 + 0.24 * tCol);
        for (let u = 0; u <= segU; u++) {
          const th = (u / segU) * Math.PI * 2;
          const ct = Math.cos(th), st = Math.sin(th);
          const lx = sp * ct * rx, ly = cp * ry, lz = sp * st * rz;
          const lnx = (sp * ct) / (rx || 1), lny = cp / (ry || 1), lnz = (sp * st) / (rz || 1);
          const p = this.transformPoint(lx, ly, lz, cx, cy, cz, rotY, rotX, rotZ);
          const n = this.transformDir(lnx, lny, lnz, rotY, rotX, rotZ);
          this.addVertex(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], vAo, mat);
        }
      }
      const stride = segU + 1;
      for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
          const i0 = base + v * stride + u;
          const i1 = i0 + 1;
          const i2 = i0 + stride + 1;
          const i3 = i0 + stride;
          this.addQuad(i0, i3, i2, i1);
        }
      }
    }

    // 沿 3D 空间折线挤出圆管（树干、花藤拱门、藤蔓、四肢、围巾、发丝）
    addSplineTube(points, radii, colStart, colEnd, sides = 12, capEnds = true, ao = 0.95, mat = 0.0) {
      const nPts = points.length;
      if (nPts < 2) return;
      const rings = [];
      let prevUp = [0, 1, 0];

      for (let i = 0; i < nPts; i++) {
        const p = points[i];
        const pPrev = points[Math.max(0, i - 1)];
        const pNext = points[Math.min(nPts - 1, i + 1)];
        let tx = pNext[0] - pPrev[0], ty = pNext[1] - pPrev[1], tz = pNext[2] - pPrev[2];
        let tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl; ty /= tl; tz /= tl;

        let ux = prevUp[0], uy = prevUp[1], uz = prevUp[2];
        if (Math.abs(tx * ux + ty * uy + tz * uz) > 0.92) { ux = 1; uy = 0; uz = 0; }
        let bx = ty * uz - tz * uy, by = tz * ux - tx * uz, bz = tx * uy - ty * ux;
        let bl = Math.hypot(bx, by, bz) || 1;
        bx /= bl; by /= bl; bz /= bl;
        ux = by * tz - bz * ty; uy = bz * tx - bx * tz; uz = bx * ty - by * tx;
        prevUp = [ux, uy, uz];

        const t = i / (nPts - 1);
        const col = mixRgb(colStart, colEnd, t);
        const r = Array.isArray(radii) ? radii[i] : radii;
        const ring = [];
        for (let s = 0; s <= sides; s++) {
          const a = (s / sides) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          const nx = bx * ca + ux * sa;
          const ny = by * ca + uy * sa;
          const nz = bz * ca + uz * sa;
          ring.push(this.addVertex(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r, nx, ny, nz, col[0], col[1], col[2], ao, mat));
        }
        rings.push({ verts: ring, center: p, tan: [tx, ty, tz], col });
      }

      for (let i = 0; i < nPts - 1; i++) {
        const r0 = rings[i].verts, r1 = rings[i + 1].verts;
        for (let s = 0; s < sides; s++) {
          this.addQuad(r0[s], r0[s + 1], r1[s + 1], r1[s]);
        }
      }

      if (capEnds) {
        const first = rings[0];
        const c0 = this.addVertex(first.center[0], first.center[1], first.center[2], -first.tan[0], -first.tan[1], -first.tan[2], first.col[0], first.col[1], first.col[2], ao, mat);
        for (let s = 0; s < sides; s++) this.addTri(c0, first.verts[s + 1], first.verts[s]);
        const last = rings[nPts - 1];
        const c1 = this.addVertex(last.center[0], last.center[1], last.center[2], last.tan[0], last.tan[1], last.tan[2], last.col[0], last.col[1], last.col[2], ao, mat);
        for (let s = 0; s < sides; s++) this.addTri(c1, last.verts[s], last.verts[s + 1]);
      }
    }

    // 圆环 (Torus) — 用于眼镜框、围巾、花环
    addTorus(cx, cy, cz, R, r, col, segMajor = 22, segMinor = 10, rotY = 0, rotX = 0, rotZ = 0, mat = 0.0) {
      const base = this.vCount;
      for (let i = 0; i <= segMajor; i++) {
        const u = (i / segMajor) * Math.PI * 2;
        const cu = Math.cos(u), su = Math.sin(u);
        for (let j = 0; j <= segMinor; j++) {
          const v = (j / segMinor) * Math.PI * 2;
          const cv = Math.cos(v), sv = Math.sin(v);
          const lx = (R + r * cv) * cu;
          const ly = r * sv;
          const lz = (R + r * cv) * su;
          const lnx = cv * cu, lny = sv, lnz = cv * su;
          const p = this.transformPoint(lx, ly, lz, cx, cy, cz, rotY, rotX, rotZ);
          const n = this.transformDir(lnx, lny, lnz, rotY, rotX, rotZ);
          this.addVertex(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], 0.96, mat);
        }
      }
      const stride = segMinor + 1;
      for (let i = 0; i < segMajor; i++) {
        for (let j = 0; j < segMinor; j++) {
          const i0 = base + i * stride + j;
          this.addQuad(i0, i0 + 1, i0 + stride + 1, i0 + stride);
        }
      }
    }

    // 圆角方盒近似 (长椅木板等)
    addBox(cx, cy, cz, hx, hy, hz, col, rotY = 0) {
      const faces = [
        { n: [0, 1, 0], v: [[-hx,hy,-hz],[hx,hy,-hz],[hx,hy,hz],[-hx,hy,hz]], f: 1.05 },
        { n: [0,-1, 0], v: [[-hx,-hy,hz],[hx,-hy,hz],[hx,-hy,-hz],[-hx,-hy,-hz]], f: 0.72 },
        { n: [0, 0, 1], v: [[-hx,-hy,hz],[-hx,hy,hz],[hx,hy,hz],[hx,-hy,hz]], f: 0.95 },
        { n: [0, 0,-1], v: [[hx,-hy,-hz],[hx,hy,-hz],[-hx,hy,-hz],[-hx,-hy,-hz]], f: 0.85 },
        { n: [1, 0, 0], v: [[hx,-hy,hz],[hx,hy,hz],[hx,hy,-hz],[hx,-hy,-hz]], f: 0.90 },
        { n: [-1,0, 0], v: [[-hx,-hy,-hz],[-hx,hy,-hz],[-hx,hy,hz],[-hx,-hy,hz]], f: 0.88 },
      ];
      for (const f of faces) {
        const n = this.transformDir(f.n[0], f.n[1], f.n[2], rotY);
        const ids = f.v.map(pt => {
          const p = this.transformPoint(pt[0], pt[1], pt[2], cx, cy, cz, rotY);
          return this.addVertex(p[0], p[1], p[2], n[0], n[1], n[2], col[0] * f.f, col[1] * f.f, col[2] * f.f, 0.92, 0.0);
        });
        this.addQuad(ids[0], ids[2], ids[1], ids[0]); // 保持法线朝外
        // 修正四边形索引顺序: v0 -> v1 -> v2 -> v3
        this.idx.length -= 6;
        this.addQuad(ids[0], ids[1], ids[2], ids[3]);
      }
    }

    // 单体连续雕塑树冠/云朵网格（平滑波瓣无缝曲面，彻底告别“几个小球拼起来”的穿插接缝）
    addSculptedCanopy(cx, cy, cz, rx, ry, rz, lobes, lobeAmp, colTop, colBot, segU = 36, segV = 18, mat = 0.0) {
      const base = this.vCount;
      for (let v = 0; v <= segV; v++) {
        const fv = v / segV;
        const phi = fv * Math.PI;
        const sp = Math.sin(phi), cp = Math.cos(phi);
        // 顶部圆润平滑，腰腹自然微微外扩形成饱满可爱的卡通轮廓
        const bulge = 1.0 + 0.12 * Math.sin(fv * Math.PI);
        const col = mixRgb(colBot, colTop, Math.pow(1.0 - fv, 0.78));
        const ao = 0.84 + 0.16 * (1.0 - fv);
        for (let u = 0; u <= segU; u++) {
          const th = (u / segU) * Math.PI * 2;
          // 平滑波瓣只在下半圈轻柔起伏，形成一体成型的蓬松云朵/树冠边
          const lobeEnv = Math.pow(sp, 1.5);
          const rMod = bulge * (1.0 + lobeAmp * lobeEnv * Math.sin(th * lobes));
          const x = Math.cos(th) * sp * rx * rMod;
          const z = Math.sin(th) * sp * rz * rMod;
          const y = cp * ry * (cp < 0 ? 0.62 : 1.0); // 底部略平缓，更像精致动画树冠/云朵
          const nx = Math.cos(th) * sp / rx;
          const nz = Math.sin(th) * sp / rz;
          const ny = cp / (ry * (cp < 0 ? 0.62 : 1.0));
          this.addVertex(cx + x, cy + y, cz + z, nx, ny, nz, col[0], col[1], col[2], ao, mat);
        }
      }
      const stride = segU + 1;
      for (let v = 0; v < segV; v++) {
        for (let u = 0; u < segU; u++) {
          const i0 = base + v * stride + u;
          this.addQuad(i0, i0 + stride, i0 + stride + 1, i0 + 1);
        }
      }
    }

    // 贴合草坪曲率的柔和圆形接触投影（让树和人物稳稳踩在草地上，告别悬浮感）
    addGroundShadow(tx, tz, rx, rz, col = [0.28, 0.56, 0.44]) {
      const segs = 20;
      const cy = terrainHeight(tx, tz) + 0.008;
      const centerIdx = this.addVertex(tx, cy, tz, 0, 1, 0, col[0], col[1], col[2], 0.90, 0.0);
      const ring = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const px = tx + Math.cos(a) * rx;
        const pz = tz + Math.sin(a) * rz;
        ring.push(this.addVertex(px, terrainHeight(px, pz) + 0.008, pz, 0, 1, 0, col[0], col[1], col[2], 0.94, 0.0));
      }
      for (let i = 0; i < segs; i++) {
        this.addTri(centerIdx, ring[i + 1], ring[i]);
      }
    }
  }

  /* -------------------- 地形高度函数（保证所有树木、小路、长椅、人物严丝合缝站在地表，零悬空零穿模） -------------------- */
  function islandRadiusAtAngle(theta) {
    return 1.66 * (1.0 + 0.055 * Math.sin(theta * 3 + 0.4) + 0.035 * Math.cos(theta * 5 - 0.9));
  }

  function terrainHeight(x, z) {
    const r = Math.hypot(x, z);
    // 简洁柔和的微拱草坪台地（无多余凹坑，保证所有元素稳稳贴地、零穿模）
    return Math.max(0, 0.10 * (1.0 - (r / 1.68) * (r / 1.68)));
  }

  /* -------------------- 构建精细 3D 悬浮天空岛静态场景网格 -------------------- */
  function buildStaticIslandMesh() {
    const mb = new MeshBuilder();

    // 1. 细腻细分草坪地形顶盖 (72 扇区 × 16 环，边缘圆润无锯齿)
    const segA = 72, segR = 16;
    const grid = [];
    const cGrassLight = [0.69, 0.93, 0.76];
    const cGrassMid   = [0.47, 0.83, 0.64];
    const cGrassEdge  = [0.36, 0.72, 0.55];
    const cPondBed    = [0.28, 0.68, 0.74];

    for (let ir = 0; ir <= segR; ir++) {
      const ring = [];
      const fr = ir / segR;
      for (let ia = 0; ia <= segA; ia++) {
        const th = (ia / segA) * Math.PI * 2;
        const maxR = islandRadiusAtAngle(th);
        const r = fr * maxR;
        const x = Math.cos(th) * r;
        const z = Math.sin(th) * r;
        let y = terrainHeight(x, z);
        // 草坪边缘自然圆润下包厚唇
        if (fr > 0.88) {
          const tLip = (fr - 0.88) / 0.12;
          y -= tLip * tLip * 0.09;
        }
        // 数值差分求平滑法线
        const eps = 0.03;
        const hx = terrainHeight(x + eps, z) - terrainHeight(x - eps, z);
        const hz = terrainHeight(x, z + eps) - terrainHeight(x, z - eps);
        let nx = -hx, ny = 2 * eps, nz = -hz;
        if (fr > 0.9) { nx += Math.cos(th) * 0.04; nz += Math.sin(th) * 0.04; }

        let col = mixRgb(cGrassLight, cGrassMid, Math.min(1, fr * 0.82));
        if (fr > 0.80) col = mixRgb(col, cGrassEdge, (fr - 0.80) / 0.20);
        void cPondBed;

        const ao = 0.88 + 0.12 * (1 - fr * 0.5);
        ring.push(mb.addVertex(x, y, z, nx, ny, nz, col[0], col[1], col[2], ao, 0.0));
      }
      grid.push(ring);
    }
    for (let ir = 0; ir < segR; ir++) {
      for (let ia = 0; ia < segA; ia++) {
        mb.addQuad(grid[ir][ia], grid[ir][ia + 1], grid[ir + 1][ia + 1], grid[ir + 1][ia]);
      }
    }

    // 2. 平滑一体成型的圆润草皮边裙与浮空岛底锥（共享顶点 + 平滑法线，彻底消除方形硬色块）
    const strata = [
      { y: -0.09, rScale: 1.008, noise: 0.008, col: [0.39, 0.75, 0.57], ao: 0.94 }, // 圆润草边
      { y: -0.17, rScale: 0.975, noise: 0.012, col: [0.35, 0.69, 0.53], ao: 0.88 }, // 草皮底沿过渡
      { y: -0.22, rScale: 0.955, noise: 0.018, col: [0.76, 0.60, 0.49], ao: 0.88 }, // 暖褐表土平滑过渡
      { y: -0.46, rScale: 0.86,  noise: 0.032, col: [0.69, 0.56, 0.50], ao: 0.86 }, // 柔和土岩层
      { y: -0.78, rScale: 0.67,  noise: 0.042, col: [0.59, 0.54, 0.64], ao: 0.83 }, // 浅紫灰底岩
      { y: -1.14, rScale: 0.42,  noise: 0.040, col: [0.52, 0.49, 0.61], ao: 0.79 }, // 收尖弧度
      { y: -1.46, rScale: 0.16,  noise: 0.025, col: [0.47, 0.46, 0.59], ao: 0.75 }, // 圆润底端
    ];

    const cliffGrid = [];
    // 第 0 层无缝衔接草坪最外圈顶点位置与色彩
    const row0 = [];
    for (let ia = 0; ia <= segA; ia++) {
      const th = (ia / segA) * Math.PI * 2;
      const r = islandRadiusAtAngle(th);
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      const y = terrainHeight(x, z) - 0.09;
      row0.push(mb.addVertex(x, y, z, Math.cos(th) * 0.88, 0.42, Math.sin(th) * 0.88, 0.36, 0.72, 0.55, 0.95, 0.0));
    }
    cliffGrid.push(row0);

    for (let s = 0; s < strata.length; s++) {
      const st = strata[s];
      const row = [];
      for (let ia = 0; ia <= segA; ia++) {
        const th = (ia / segA) * Math.PI * 2;
        const gentleWave = 1 + st.noise * (Math.sin(th * 4 + s * 1.1) * 0.6 + Math.cos(th * 6 - s * 0.8) * 0.4);
        const r = islandRadiusAtAngle(th) * st.rScale * gentleWave;
        const y = st.y + st.noise * 0.25 * Math.sin(th * 3 + s * 1.2);
        // 使用连续平滑径向法线（斜向下），彻底消灭方块硬棱
        const nx = Math.cos(th) * 0.85;
        const nz = Math.sin(th) * 0.85;
        const ny = s < 1 ? 0.12 : -0.52;
        row.push(mb.addVertex(Math.cos(th) * r, y, Math.sin(th) * r, nx, ny, nz, st.col[0], st.col[1], st.col[2], st.ao, 0.0));
      }
      cliffGrid.push(row);
    }

    for (let s = 0; s < cliffGrid.length - 1; s++) {
      for (let ia = 0; ia < segA; ia++) {
        mb.addQuad(
          cliffGrid[s][ia],
          cliffGrid[s + 1][ia],
          cliffGrid[s + 1][ia + 1],
          cliffGrid[s][ia + 1]
        );
      }
    }

    // 圆润平滑封底尖点
    const lastIdxRow = cliffGrid[cliffGrid.length - 1];
    const tipIdx = mb.addVertex(0, -1.62, 0, 0, -1, 0, 0.45, 0.45, 0.58, 0.72, 0.0);
    for (let ia = 0; ia < segA; ia++) {
      mb.addTri(lastIdxRow[ia], tipIdx, lastIdxRow[ia + 1]);
    }

    // 3. 精致卡通一体化树冠（单体连续波瓣曲面，零球体拼接缝隙，带地面接触投影）
    function addCartoonTree(tx, tz, scale, cTop, cBot, trunkCol, style) {
      const ty = terrainHeight(tx, tz);
      // 柔和接地阴影
      mb.addGroundShadow(tx, tz, 0.30 * scale, 0.28 * scale);

      // 略微上收的平滑树干（自然融入地表）
      const trunk = [
        [tx, ty - 0.015, tz],
        [tx + 0.012 * scale, ty + 0.22 * scale, tz],
        [tx, ty + 0.44 * scale, tz],
      ];
      mb.addSplineTube(trunk, [0.068 * scale, 0.048 * scale, 0.032 * scale], mixRgb(trunkCol, [0.25, 0.18, 0.14], 0.2), trunkCol, 14, true, 0.96);

      if (style === 'blossom') {
        // 樱花树：一体成型的柔和 6 瓣云朵蓬松圆顶
        mb.addSculptedCanopy(tx, ty + 0.64 * scale, tz, 0.36 * scale, 0.30 * scale, 0.36 * scale, 6, 0.085, cTop, cBot, 40, 20, 0.0);
      } else {
        // 翠绿树：上下两层柔和一体成型的卡通圆润树冠（干净利落无接缝）
        mb.addSculptedCanopy(tx, ty + 0.56 * scale, tz, 0.32 * scale, 0.22 * scale, 0.32 * scale, 7, 0.06, mixRgb(cTop, cBot, 0.25), cBot, 36, 18, 0.0);
        mb.addSculptedCanopy(tx, ty + 0.74 * scale, tz, 0.22 * scale, 0.18 * scale, 0.22 * scale, 5, 0.05, cTop, mixRgb(cTop, cBot, 0.4), 32, 16, 0.0);
      }
    }

    // 左后方粉色樱花树（远离中央情侣）
    addCartoonTree(-0.96, -0.60, 0.98, [1.00, 0.90, 0.94], [0.94, 0.68, 0.79], [0.62, 0.49, 0.40], 'blossom');
    // 右后方薄荷翡翠双层卡通树
    addCartoonTree( 0.96, -0.58, 0.88, [0.76, 0.96, 0.83], [0.45, 0.78, 0.60], [0.58, 0.46, 0.38], 'pine');

    // 4. 贴近草坪的多瓣卡通小花（告别图钉/小蘑菇感）
    const flowers = [
      [-0.58, 0.88, [1.0, 0.76, 0.84]],
      [0.62, 0.82, [1.0, 0.91, 0.64]],
      [-0.08, 1.08, [1.0, 1.0, 1.0]],
    ];
    for (const fl of flowers) {
      const fx = fl[0], fz = fl[1], fc = fl[2];
      const fy = terrainHeight(fx, fz) + 0.014;
      for (let p = 0; p < 5; p++) {
        const pa = (p / 5) * Math.PI * 2;
        mb.addEllipsoid(fx + Math.cos(pa) * 0.028, fy, fz + Math.sin(pa) * 0.028, 0.022, 0.008, 0.022, fc, fc, 10, 6, 1.0, 0.0);
      }
      mb.addEllipsoid(fx, fy + 0.005, fz, 0.016, 0.010, 0.016, [1.0, 0.88, 0.40], [0.96, 0.76, 0.28], 10, 6, 1.0, 0.0);
    }

    // 4b. 方案四：加高放大版的白色木画架 + 拍立得合照相框（置于情侣后上方，完整露出合照不被小人挡住）
    const ex = 0.0, ez = -0.52, ey = terrainHeight(ex, ez);
    const easelWhite = [0.98, 0.96, 0.93];
    const easelShade = [0.85, 0.81, 0.77];
    mb.addGroundShadow(ex, ez - 0.04, 0.44, 0.28);
    // 前两条微斜加长支架腿 + 后方支撑腿
    mb.addSplineTube([[ex - 0.34, ey - 0.01, ez + 0.10], [ex - 0.07, ey + 1.38, ez - 0.06]], [0.024, 0.019], easelShade, easelWhite, 8, true, 0.96);
    mb.addSplineTube([[ex + 0.34, ey - 0.01, ez + 0.10], [ex + 0.07, ey + 1.38, ez - 0.06]], [0.024, 0.019], easelShade, easelWhite, 8, true, 0.96);
    mb.addSplineTube([[ex, ey - 0.01, ez - 0.46], [ex, ey + 1.30, ez - 0.08]], [0.022, 0.017], easelShade, easelWhite, 8, true, 0.92);
    // 前托盘横木（托住放大后的拍立得底边）
    mb.addBox(ex, ey + 0.49, ez + 0.055, 0.45, 0.022, 0.036, easelWhite, 0);
    // 顶部木质横梁夹扣
    mb.addBox(ex, ey + 1.43, ez - 0.03, 0.105, 0.024, 0.028, [0.88, 0.76, 0.66], 0);
    // 拍立得相框厚实背板（宽 0.82, 高 0.92, 中心抬高至 ey + 0.96）
    mb.addBox(ex, ey + 0.96, ez - 0.02, 0.415, 0.465, 0.018, [0.99, 0.98, 0.96], 0);

    // 5. 一体成型的平滑小云朵（单曲面软云，告别灰缝小球拼云）
    const islets = [
      { x: -2.05, y: -0.52, z: -0.45, s: 0.30 },
      { x:  1.95, y: -0.72, z: -0.78, s: 0.24 },
    ];
    for (const isl of islets) {
      mb.addSculptedCanopy(isl.x, isl.y, isl.z, isl.s, isl.s * 0.32, isl.s * 0.92, 5, 0.04, [0.68, 0.92, 0.77], [0.46, 0.78, 0.62], 22, 12, 0.0);
      mb.addSplineTube([
        [isl.x, isl.y - 0.04 * isl.s, isl.z],
        [isl.x + 0.03 * isl.s, isl.y - 0.85 * isl.s, isl.z],
        [isl.x - 0.02 * isl.s, isl.y - 1.48 * isl.s, isl.z]
      ], [isl.s * 0.84, isl.s * 0.45, 0.01], [0.66, 0.56, 0.62], [0.48, 0.44, 0.56], 10, true, 0.88);
    }

    // 光滑柔白的单一曲面立体云朵
    const clouds = [
      { x: -1.85, y: 0.44, z: -1.25, s: 0.88 },
      { x:  1.92, y: 0.24, z:  1.05, s: 0.78 },
      { x: -0.68, y: -1.02, z: 1.72, s: 0.68 },
    ];
    for (const cl of clouds) {
      mb.addSculptedCanopy(cl.x, cl.y, cl.z, 0.40 * cl.s, 0.20 * cl.s, 0.26 * cl.s, 5, 0.14, [1.0, 1.0, 1.0], [0.91, 0.94, 0.98], 32, 16, 0.0);
    }

    return mb;
  }

  /* -------------------- 构建可自定义且零穿模的精细 3D 情侣人物网格 -------------------- */
  function buildCoupleMesh(avatarConfig, blinkFactor, time) {
    const mb = new MeshBuilder();

    ['left', 'right'].forEach((side) => {
      const isLeft = side === 'left';
      const cfg = (avatarConfig && avatarConfig[side]) || {
        hair: isLeft ? 'short' : 'buns',
        hairColor: isLeft ? '#3B353E' : '#5C4033',
        outfit: isLeft ? '#7CC4FA' : '#F9B4C9',
        accessory: isLeft ? 'scarf' : 'bow',
        customImg: null,
      };

      const baseX = isLeft ? -0.25 : 0.25;
      const baseZ = 0.34;
      const groundY = terrainHeight(baseX, baseZ);
      const bob = Math.sin(time * 2.1 + (isLeft ? 0 : 1.1)) * 0.012;
      const by = groundY + bob;
      const faceYaw = isLeft ? 0.18 : -0.18; // 微微侧向彼此

      const hairCol = hexToRgb01(cfg.hairColor);
      const hairDark = mixRgb(hairCol, [0.08, 0.06, 0.10], 0.32);
      const hairLight = mixRgb(hairCol, [1.0, 0.98, 0.96], 0.18);
      const outfitCol = hexToRgb01(cfg.outfit);
      const outfitLight = mixRgb(outfitCol, [1, 1, 1], 0.28);
      const outfitDark = mixRgb(outfitCol, [0.18, 0.20, 0.28], 0.24);
      const skinTop = [1.0, 0.93, 0.88];
      const skinBot = [0.97, 0.83, 0.75];

      const P = (lx, ly, lz) => mb.transformPoint(lx, ly, lz, baseX, by, baseZ, faceYaw);

      // 若使用自定义头像照片，建立精致底座与立体相框底座（头像贴图由独立面片渲染）
      if (cfg.customImg) {
        mb.addEllipsoid(baseX, groundY + 0.03, baseZ, 0.14, 0.03, 0.14, outfitLight, outfitDark, 16, 8, 0.95, 3.0);
        mb.addSplineTube([[baseX, groundY + 0.04, baseZ], [baseX, by + 0.26, baseZ]], [0.065, 0.045], outfitLight, outfitCol, 12, true, 0.95, 3.0);
        mb.addTorus(baseX, by + 0.46, baseZ, 0.185, 0.024, [1.0, 0.99, 0.98], 26, 10, faceYaw, Math.PI * 0.5, 0, 3.0);
        return;
      }

      // 人物脚下柔和接触阴影（稳稳站在草坪上，告别悬浮感）
      mb.addGroundShadow(baseX, baseZ, 0.175, 0.135);

      // 1) 圆润小皮鞋与双腿（严格贴地，不穿草坪）
      const shoeCol = [0.30, 0.33, 0.40];
      for (const sx of [-0.058, 0.058]) {
        const sp = P(sx, 0.026 - bob, 0.018);
        mb.addEllipsoid(sp[0], sp[1], sp[2], 0.040, 0.026, 0.056, shoeCol, [0.20, 0.22, 0.28], 12, 8, 0.9, 3.0, faceYaw);
        const legBot = P(sx, 0.04 - bob, 0);
        const legTop = P(sx, 0.20, 0);
        mb.addSplineTube([legBot, legTop], [0.026, 0.030], skinBot, skinTop, 10, false, 0.92, 3.0);
      }

      // 2) 立体穿搭躯干（连衣裙 A 字裙摆 或 治愈系卫衣）
      const isSkirt = cfg.hair === 'long' || cfg.hair === 'buns' || cfg.hair === 'ponytail';
      if (isSkirt) {
        const skirtPts = [
          P(0, 0.17, 0),
          P(0, 0.28, 0),
          P(0, 0.42, 0),
        ];
        mb.addSplineTube(skirtPts, [0.145, 0.118, 0.082], outfitDark, outfitLight, 18, true, 0.96, 3.0);
        // 裙摆白色荷叶内衬边
        const hemP = P(0, 0.165, 0);
        mb.addTorus(hemP[0], hemP[1], hemP[2], 0.135, 0.014, [0.99, 0.98, 0.99], 20, 8, faceYaw, 0, 0, 3.0);
      } else {
        // 休闲短裤 + 圆润卫衣
        for (const sx of [-0.058, 0.058]) {
          mb.addSplineTube([P(sx, 0.15, 0), P(sx, 0.23, 0)], [0.042, 0.046], [0.35, 0.42, 0.54], [0.42, 0.50, 0.62], 10, true, 0.92, 3.0);
        }
        const torsoP = P(0, 0.31, 0);
        mb.addEllipsoid(torsoP[0], torsoP[1], torsoP[2], 0.118, 0.135, 0.098, outfitLight, outfitDark, 18, 12, 0.96, 3.0, faceYaw);
      }

      // 精致白色娃娃领 & 脖颈
      const colP = P(0, 0.425, 0.008);
      mb.addTorus(colP[0], colP[1], colP[2], 0.068, 0.016, [1.0, 0.99, 0.99], 16, 8, faceYaw, 0.12, 0, 3.0);
      mb.addSplineTube([P(0, 0.42, 0), P(0, 0.48, 0)], [0.036, 0.034], skinBot, skinTop, 10, false, 0.92, 3.0);

      // 3) 3D 围巾配饰（包裹在领口外圈 r=0.088，垂尾位于胸前 z=+0.115，绝不穿进衣服）
      if (cfg.accessory === 'scarf') {
        const scCol = isLeft ? [0.99, 0.91, 0.68] : [0.99, 0.82, 0.86];
        const sp = P(0, 0.435, 0.005);
        mb.addTorus(sp[0], sp[1], sp[2], 0.078, 0.024, scCol, 18, 9, faceYaw, 0.08, 0, 3.0);
        mb.addSplineTube([P(0.038, 0.42, 0.092), P(0.045, 0.34, 0.112), P(0.042, 0.27, 0.108)], [0.022, 0.024, 0.018], scCol, mixRgb(scCol, [0.85,0.7,0.65], 0.2), 8, true, 0.96, 3.0);
      }

      // 4) 双臂与小手（内侧手臂自然牵在一起，外侧手臂轻摆，安全避开身体包络）
      const wave = Math.sin(time * 2.4 + (isLeft ? 0.3 : 1.5)) * 0.022;
      if (isLeft) {
        // 左角色右手伸向中央牵手点 (0, groundY + 0.27, 0.22)
        mb.addSplineTube([P(0.105, 0.39, 0.01), P(0.17, 0.32, 0.03), [0.0, by + 0.265, baseZ + 0.04]], [0.034, 0.030, 0.026], outfitLight, outfitCol, 9, true, 0.95, 3.0);
        // 外侧左手
        const lh = P(-0.165, 0.27 + wave, 0.02);
        mb.addSplineTube([P(-0.105, 0.39, 0.01), P(-0.145, 0.33, 0.015), lh], [0.034, 0.030, 0.026], outfitLight, outfitCol, 9, true, 0.95, 3.0);
        mb.addEllipsoid(lh[0], lh[1], lh[2], 0.030, 0.030, 0.030, skinTop, skinBot, 10, 8, 0.98, 3.0);
      } else {
        // 右角色左手伸向中央牵手点
        mb.addSplineTube([P(-0.105, 0.39, 0.01), P(-0.17, 0.32, 0.03), [0.0, by + 0.265, baseZ + 0.04]], [0.034, 0.030, 0.026], outfitLight, outfitCol, 9, true, 0.95, 3.0);
        mb.addEllipsoid(0.0, by + 0.265, baseZ + 0.042, 0.036, 0.032, 0.034, skinTop, skinBot, 10, 8, 0.98, 3.0);
        // 外侧右手
        const rh = P(0.165, 0.27 - wave, 0.02);
        mb.addSplineTube([P(0.105, 0.39, 0.01), P(0.145, 0.33, 0.015), rh], [0.034, 0.030, 0.026], outfitLight, outfitCol, 9, true, 0.95, 3.0);
        mb.addEllipsoid(rh[0], rh[1], rh[2], 0.030, 0.030, 0.030, skinTop, skinBot, 10, 8, 0.98, 3.0);
      }

      // 5) 圆润 3D 头部 + 小耳朵 + 立体腮红 + 灵动双眼（全部严格贴合球面外法线，零穿模）
      const headY = 0.60;
      const headR = 0.148;
      const hp = P(0, headY, 0);
      mb.addEllipsoid(hp[0], hp[1], hp[2], headR * 1.03, headR * 0.98, headR, skinTop, skinBot, 24, 18, 1.0, 3.0, faceYaw);

      // 小耳朵
      for (const ex of [-headR * 1.02, headR * 1.02]) {
        const ep = P(ex, headY - 0.01, -0.01);
        mb.addEllipsoid(ep[0], ep[1], ep[2], 0.026, 0.032, 0.022, skinTop, [0.96, 0.76, 0.72], 8, 6, 0.95, 3.0, faceYaw);
      }

      // 灵动 3D 眼眸（位于面部球面外侧 r + 0.006）
      const eyeOpen = Math.max(0.14, 1.0 - blinkFactor);
      for (const sideEye of [-1, 1]) {
        const ex = sideEye * 0.054;
        const ey = headY - 0.008;
        const ez = Math.sqrt(Math.max(0.001, headR * headR - ex * ex)) - 0.003;
        const ep = P(ex, ey, ez);
        mb.addEllipsoid(ep[0], ep[1], ep[2], 0.020, 0.023 * eyeOpen, 0.012, [0.15, 0.17, 0.23], [0.24, 0.26, 0.34], 12, 8, 1.0, 3.0, faceYaw);
        if (eyeOpen > 0.45) {
          const hl = P(ex - 0.006, ey + 0.007, ez + 0.009);
          mb.addEllipsoid(hl[0], hl[1], hl[2], 0.0065, 0.0065, 0.005, [1, 1, 1], [1, 1, 1], 8, 6, 1.0, 2.0);
        }
        // 柔和红润脸颊
        const bx2 = sideEye * 0.088;
        const by2 = headY - 0.038;
        const bz2 = Math.sqrt(Math.max(0.001, headR * headR - bx2 * bx2 - 0.038 * 0.038)) + 0.002;
        const bp = P(bx2, by2, bz2);
        mb.addEllipsoid(bp[0], bp[1], bp[2], 0.025, 0.014, 0.010, [1.0, 0.62, 0.72], [0.98, 0.56, 0.68], 10, 6, 1.0, 3.0, faceYaw);
      }
      // 精致微笑弧线
      const smilePts = [];
      for (let s = -2; s <= 2; s++) {
        const sx = s * 0.011;
        const sy = headY - 0.046 + (s * s) * 0.0022;
        const sz = headR - 0.002;
        smilePts.push(P(sx, sy, sz));
      }
      mb.addSplineTube(smilePts, 0.0042, [0.72, 0.42, 0.38], [0.72, 0.42, 0.38], 6, true, 1.0, 3.0);

      // 6) 一体成型的平滑卡通发型壳（告别 4 颗香肠小球拼刘海的橡皮泥感）
      const hairCapP = P(0, headY + 0.024, -0.018);
      mb.addEllipsoid(hairCapP[0], hairCapP[1], hairCapP[2], headR * 1.09, headR * 1.04, headR * 1.06, hairLight, hairDark, 28, 20, 0.98, 3.0, faceYaw);

      // 一条连续流畅的额头弧形刘海（平滑曲线管体，自然贴合前额）
      const bangsPts = [
        P(-0.125, headY + 0.048, 0.086),
        P(-0.072, headY + 0.088, 0.126),
        P( 0.000, headY + 0.098, 0.138),
        P( 0.072, headY + 0.088, 0.126),
        P( 0.125, headY + 0.048, 0.086),
      ];
      mb.addSplineTube(bangsPts, [0.028, 0.044, 0.048, 0.044, 0.028], hairCol, hairCol, 14, true, 0.98, 3.0);

      if (cfg.hair === 'ahoge') {
        mb.addSplineTube([
          P(0, headY + headR * 1.04, 0),
          P(0.025, headY + headR * 1.35, 0.02),
          P(0.075, headY + headR * 1.28, 0.01)
        ], [0.018, 0.014, 0.005], hairLight, hairLight, 7, true, 1.0, 3.0);
      } else if (cfg.hair === 'buns') {
        for (const bx3 of [-0.135, 0.135]) {
          const bunP = P(bx3, headY + 0.115, -0.025);
          mb.addEllipsoid(bunP[0], bunP[1], bunP[2], 0.058, 0.058, 0.058, hairLight, hairDark, 14, 10, 0.98, 3.0);
          // 丸子头小发圈
          const ribP = P(bx3 * 0.88, headY + 0.095, -0.022);
          mb.addTorus(ribP[0], ribP[1], ribP[2], 0.042, 0.009, [1.0, 0.72, 0.82], 12, 6, faceYaw, 0.4, bx3 > 0 ? -0.6 : 0.6, 3.0);
        }
      } else if (cfg.hair === 'long') {
        // 自然披落背后的弧形长发束（向后偏移 z = -0.10.. -0.14，完全避开肩膀与裙身）
        for (let k = -2; k <= 2; k++) {
          const lx = k * 0.052;
          mb.addSplineTube([
            P(lx * 0.9, headY + 0.02, -0.11),
            P(lx * 1.08, headY - 0.12, -0.135),
            P(lx * 1.15, headY - 0.27, -0.125)
          ], [0.046, 0.042, 0.024], hairCol, hairDark, 9, true, 0.94, 3.0);
        }
      } else if (cfg.hair === 'ponytail') {
        mb.addSplineTube([
          P(0, headY + 0.07, -0.145),
          P(0, headY + 0.09, -0.215),
          P(0, headY - 0.04, -0.255),
          P(0, headY - 0.16, -0.235)
        ], [0.032, 0.052, 0.042, 0.014], hairLight, hairDark, 10, true, 0.96, 3.0);
      }

      // 7) 头部配饰：贝雷帽 / 蝴蝶结发卡 / 金属细框眼镜（坐标精确测算，零穿模）
      if (cfg.accessory === 'beret') {
        const bp = P(0.018, headY + 0.138, -0.01);
        mb.addEllipsoid(bp[0], bp[1], bp[2], 0.148, 0.048, 0.145, [0.92, 0.50, 0.42], [0.76, 0.36, 0.30], 18, 10, 1.0, 3.0, faceYaw, 0.08, -0.16);
        const stem = P(0.028, headY + 0.188, -0.01);
        mb.addEllipsoid(stem[0], stem[1], stem[2], 0.016, 0.020, 0.016, [0.76, 0.36, 0.30], [0.76, 0.36, 0.30], 8, 6);
      } else if (cfg.accessory === 'bow') {
        const bCenter = P(0.112, headY + 0.105, 0.075);
        const bLeft = P(0.086, headY + 0.115, 0.088);
        const bRight = P(0.136, headY + 0.095, 0.062);
        mb.addEllipsoid(bLeft[0], bLeft[1], bLeft[2], 0.032, 0.022, 0.016, [1.0, 0.62, 0.75], [0.94, 0.44, 0.60], 10, 8, 1.0, 3.0, faceYaw, 0, 0.35);
        mb.addEllipsoid(bRight[0], bRight[1], bRight[2], 0.032, 0.022, 0.016, [1.0, 0.62, 0.75], [0.94, 0.44, 0.60], 10, 8, 1.0, 3.0, faceYaw, 0, -0.35);
        mb.addEllipsoid(bCenter[0], bCenter[1], bCenter[2], 0.015, 0.015, 0.015, [1.0, 0.82, 0.88], [0.95, 0.55, 0.68], 8, 6);
      } else if (cfg.accessory === 'glasses') {
        const gCol = [0.32, 0.36, 0.44];
        const gz = headR + 0.014;
        for (const gx of [-0.054, 0.054]) {
          const gp = P(gx, headY - 0.008, gz);
          mb.addTorus(gp[0], gp[1], gp[2], 0.034, 0.0048, gCol, 18, 7, faceYaw, Math.PI * 0.5, 0, 3.0);
        }
        mb.addSplineTube([P(-0.020, headY - 0.006, gz + 0.002), P(0.020, headY - 0.006, gz + 0.002)], 0.0045, gCol, gCol, 6, false);
      }
    });

    return mb;
  }

  /* -------------------- GLSL 着色器：半球天光 + 暖阳漫反射 + 菲涅尔边缘光 + 水面波光 -------------------- */
  const VS_MESH = `
    attribute vec3 aPos;
    attribute vec3 aNor;
    attribute vec4 aCol;
    uniform mat4 uVP;
    varying vec3 vPos;
    varying vec3 vNor;
    varying vec4 vCol;
    void main() {
      vPos = aPos;
      vNor = normalize(aNor);
      vCol = aCol;
      gl_Position = uVP * vec4(aPos, 1.0);
    }
  `;

  const FS_MESH = `
    precision highp float;
    varying vec3 vPos;
    varying vec3 vNor;
    varying vec4 vCol;
    uniform vec3 uEye;
    uniform float uTime;

    // 轻量程序化表面肌理（告别橡胶泥塑料感）
    float hash3(vec3 p) {
      p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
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

    void main() {
      vec3 N = normalize(vNor);
      vec3 V = normalize(uEye - vPos);
      float rawPack = vCol.a;
      float mat = floor(rawPack / 2.0 + 0.001);
      float ao = clamp(rawPack - mat * 2.0, 0.0, 1.3);
      vec3 base = vCol.rgb;

      // 干净柔和的影棚级半球光照（无突兀色块、无黑边描线、无杂乱条纹）
      vec3 L = normalize(vec3(-0.48, 0.76, 0.44));
      float ndl = dot(N, L) * 0.5 + 0.5;
      float wrapDiff = smoothstep(0.08, 0.96, ndl);

      vec3 skyLight = vec3(0.96, 0.98, 1.00);
      vec3 bounceLight = vec3(0.86, 0.84, 0.92);
      vec3 sunColor = vec3(1.03, 0.99, 0.95);

      float hemi = N.y * 0.5 + 0.5;
      vec3 ambient = mix(bounceLight, skyLight, hemi) * 0.62;
      vec3 lit = base * (ambient + sunColor * wrapDiff * 0.44) * ao;

      // 轻柔菲涅尔空气边缘光
      float ndv = clamp(dot(N, V), 0.0, 1.0);
      float rim = pow(1.0 - ndv, 3.4);
      lit += vec3(1.0, 0.98, 0.99) * rim * (mat > 2.5 ? 0.16 : 0.10);

      // 自发光材质 (高光点, mat == 2)
      if (mat > 1.5 && mat < 2.5) {
        lit = base * 1.08;
      }

      gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
    }
  `;

  // 角色自定义头像圆形 3D 贴图着色器
  const VS_PORTRAIT = `
    attribute vec3 aPos;
    attribute vec2 aUv;
    uniform mat4 uVP;
    varying vec2 vUv;
    void main() {
      vUv = aUv;
      gl_Position = uVP * vec4(aPos, 1.0);
    }
  `;
  const FS_PORTRAIT = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform float uShape; // 0 = 圆角拍立得相框, 1 = 圆形
    void main() {
      if (uShape > 0.5) {
        vec2 d = vUv - vec2(0.5);
        float r = length(d);
        if (r > 0.495) discard;
        vec4 c = texture2D(uTex, vUv);
        gl_FragColor = vec4(c.rgb, smoothstep(0.495, 0.465, r));
      } else {
        vec4 c = texture2D(uTex, vUv);
        gl_FragColor = vec4(c.rgb, 1.0);
      }
    }
  `;

  // 飘落樱花瓣、瀑布水雾与萤火微光粒子着色器（共享同一个 3D 深度缓冲，绝不穿透岛屿！）
  const VS_PARTICLE = `
    attribute vec3 aPos;
    attribute vec4 aCol;
    attribute float aSize;
    uniform mat4 uVP;
    uniform float uDpr;
    varying vec4 vCol;
    void main() {
      vCol = aCol;
      vec4 clip = uVP * vec4(aPos, 1.0);
      gl_Position = clip;
      gl_PointSize = clamp((aSize * uDpr * 18.0) / max(0.8, clip.w), 1.5, 48.0);
    }
  `;
  const FS_PARTICLE = `
    precision mediump float;
    varying vec4 vCol;
    void main() {
      vec2 p = gl_PointCoord - vec2(0.5);
      float d = length(p);
      if (d > 0.5) discard;
      float a = smoothstep(0.5, 0.06, d) * vCol.a;
      gl_FragColor = vec4(vCol.rgb, a);
    }
  `;

  function compileProgram(gl, vsSrc, fsSrc) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc); gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) console.error('VS Error:', gl.getShaderInfoLog(vs));
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) console.error('FS Error:', gl.getShaderInfoLog(fs));
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) console.error('Link Error:', gl.getProgramInfoLog(prog));
    return prog;
  }

  /* -------------------- IslandWebGL 实例控制器 -------------------- */
  class IslandWebGLEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, premultipliedAlpha: false });
      this.vpMatrix = mat4Identity();
      this.viewMatrix = mat4Identity();
      this.eye = [0, 2, 7.5];
      this.width = 1;
      this.height = 1;
      this.dpr = 1;
      this.portraitTextures = { left: null, right: null };
      this.portraitSrcs = { left: null, right: null };
      this.easelTex = null;
      this.easelSrc = '__uninit__';

      if (this.gl) this._initGL();
    }

    _initGL() {
      const gl = this.gl;
      gl.getExtension('OES_element_index_uint');
      this.progMesh = compileProgram(gl, VS_MESH, FS_MESH);
      this.progPart = compileProgram(gl, VS_PARTICLE, FS_PARTICLE);
      this.progPort = compileProgram(gl, VS_PORTRAIT, FS_PORTRAIT);

      // 静态岛屿缓冲
      const staticMb = buildStaticIslandMesh();
      this.staticBuf = this._uploadMesh(staticMb, gl.STATIC_DRAW);

      // 动态情侣角色缓冲
      this.couplePosBuf = gl.createBuffer();
      this.coupleNorBuf = gl.createBuffer();
      this.coupleColBuf = gl.createBuffer();
      this.coupleIdxBuf = gl.createBuffer();
      this.coupleIndexCount = 0;

      // 圆形自定义头像面片缓冲
      this.portPosBuf = gl.createBuffer();
      this.portUvBuf = gl.createBuffer();

      // 粒子缓冲（瀑布水雾 + 樱花瓣 + 轨道星尘）
      this.partPosBuf = gl.createBuffer();
      this.partColBuf = gl.createBuffer();
      this.partSizeBuf = gl.createBuffer();
      this._initParticles();
    }

    _uploadMesh(mb, usage) {
      const gl = this.gl;
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mb.pos), usage);

      const norBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, norBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mb.nor), usage);

      const colBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mb.col), usage);

      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      const use32 = mb.vCount > 65530 && gl.getExtension('OES_element_index_uint');
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? new Uint32Array(mb.idx) : new Uint16Array(mb.idx), usage);

      return { posBuf, norBuf, colBuf, idxBuf, count: mb.idx.length, type: use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
    }

    _initParticles() {
      this.sakura = Array.from({ length: 34 }, (_, i) => ({
        phase: i * 1.7, speed: 0.25 + (i % 5) * 0.06, rad: 0.22 + (i % 7) * 0.09
      }));
      this.mist = Array.from({ length: 26 }, (_, i) => ({
        phase: i * 0.9, offX: ((i % 5) - 2) * 0.03, offZ: ((i % 3) - 1) * 0.03
      }));
      // 3D 环绕气泡轨道星光点（真实存在于 3D Z-buffer 中，后半圈自然被小岛遮挡，零穿模！）
      this.orbitDots = Array.from({ length: 96 }, (_, i) => ({
        angle: (i / 96) * Math.PI * 2
      }));
    }

    resize(w, h, dpr) {
      this.width = Math.max(1, w);
      this.height = Math.max(1, h);
      this.dpr = dpr || 1;
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
    }

    syncPortraits(avatarConfig) {
      const gl = this.gl;
      if (!gl || !avatarConfig) return;
      ['left', 'right'].forEach((side) => {
        const src = avatarConfig[side] && avatarConfig[side].customImg;
        if (src === this.portraitSrcs[side]) return;
        this.portraitSrcs[side] = src;
        if (!src) {
          if (this.portraitTextures[side]) gl.deleteTexture(this.portraitTextures[side]);
          this.portraitTextures[side] = null;
          return;
        }
        const img = new Image();
        img.onload = () => {
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          this.portraitTextures[side] = tex;
        };
        img.src = src;
      });
    }

    // 烘焙并更新小岛身后画架上的拍立得合照贴图（支持自定义照片或默认暖心插画）
    syncEaselPhoto(dataUrl) {
      const gl = this.gl;
      if (!gl) return;
      const key = dataUrl || '__default__';
      if (key === this.easelSrc) return;
      this.easelSrc = key;

      const bake = (imgEl) => {
        const c = document.createElement('canvas');
        c.width = 512; c.height = 512;
        const ctx = c.getContext('2d');
        // 拍立得暖白底纸
        ctx.fillStyle = '#FFFDF9';
        ctx.fillRect(0, 0, 512, 512);
        // 照片窗口
        const px = 30, py = 28, pw = 452, ph = 392;
        ctx.save();
        ctx.beginPath();
        ctx.rect(px, py, pw, ph);
        ctx.clip();
        if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
          const s = Math.max(pw / imgEl.naturalWidth, ph / imgEl.naturalHeight);
          const dw = imgEl.naturalWidth * s, dh = imgEl.naturalHeight * s;
          ctx.drawImage(imgEl, px + (pw - dw) * 0.5, py + (ph - dh) * 0.5, dw, dh);
        } else {
          const g = ctx.createLinearGradient(px, py, px + pw, py + ph);
          g.addColorStop(0, '#FFDDE6');
          g.addColorStop(0.5, '#F5E6F8');
          g.addColorStop(1, '#CFEBF9');
          ctx.fillStyle = g; ctx.fillRect(px, py, pw, ph);
          ctx.fillStyle = '#FF8FAB';
          ctx.font = '112px serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('💗', 256, 200);
          ctx.fillStyle = '#475569';
          ctx.font = '700 30px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.fillText('上传我们的合照', 256, 318);
        }
        ctx.restore();
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
        ctx.lineWidth = 3;
        ctx.strokeRect(px, py, pw, ph);

        ctx.fillStyle = '#64748B';
        ctx.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('LOVE ISLES', 256, 466);

        if (!this.easelTex) this.easelTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.easelTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      };

      if (!dataUrl) { bake(null); return; }
      const img = new Image();
      img.onload = () => bake(img);
      img.onerror = () => bake(null);
      img.src = dataUrl;
    }

    render(time, camState, avatarConfig, orbitRadius) {
      const gl = this.gl;
      if (!gl) return;

      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);

      // 计算 3D 轨道相机位置（支持 360° 水平旋转 + 安全俯仰角 + 远近缩放）
      const dist = 7.4 / Math.max(0.55, camState.zoom);
      const pitch = Math.max(-0.22, Math.min(0.95, camState.pitch));
      const yaw = camState.yaw;
      const islandBob = Math.sin(time * 1.15) * 0.06;

      this.eye = [
        Math.sin(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist + 0.25 - islandBob,
        Math.cos(yaw) * Math.cos(pitch) * dist
      ];
      const target = [0, -0.10 - islandBob, 0];
      const proj = mat4Perspective((40 * Math.PI) / 180, this.width / this.height, 0.2, 45.0);
      this.viewMatrix = mat4LookAt(this.eye, target, [0, 1, 0]);
      this.vpMatrix = mat4Mul(proj, this.viewMatrix);

      // 1) 绘制静态悬浮岛屿 3D 网格
      gl.useProgram(this.progMesh);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh, 'uVP'), false, this.vpMatrix);
      gl.uniform3fv(gl.getUniformLocation(this.progMesh, 'uEye'), this.eye);
      gl.uniform1f(gl.getUniformLocation(this.progMesh, 'uTime'), time);

      this._drawMeshBuffer(this.staticBuf);

      // 2) 实时更新并绘制可自定义 3D 情侣小人（眨眼、呼吸、牵手、自定义服饰发型）
      const blinkCycle = time % 4.2;
      const blink = blinkCycle > 4.02 ? Math.sin(((blinkCycle - 4.02) / 0.18) * Math.PI) : 0.0;
      const coupleMb = buildCoupleMesh(avatarConfig, blink, time);
      if (coupleMb.idx.length > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.couplePosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coupleMb.pos), gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.coupleNorBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coupleMb.nor), gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.coupleColBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coupleMb.col), gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.coupleIdxBuf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(coupleMb.idx), gl.DYNAMIC_DRAW);

        this._drawRawBuffers(this.couplePosBuf, this.coupleNorBuf, this.coupleColBuf, this.coupleIdxBuf, coupleMb.idx.length, gl.UNSIGNED_SHORT);
      }

      // 2a) 绘制情侣身后画架上的拍立得合照正面贴图（加高放大后位于小人后上方，完整展示零遮挡）
      if (this.easelTex) {
        const ex = 0.0, ez = -0.52;
        const ey = terrainHeight(ex, ez) + 0.96;
        const fz = ez + 0.001; // 背板中心 ez-0.02, 厚半宽 0.018 => 前表面 ez-0.002，贴图放 ez+0.001 留 3mm 间距
        const hw = 0.398, hh = 0.448;
        const ePos = new Float32Array([
          ex - hw, ey - hh, fz,
          ex + hw, ey - hh, fz,
          ex + hw, ey + hh, fz,
          ex - hw, ey - hh, fz,
          ex + hw, ey + hh, fz,
          ex - hw, ey + hh, fz,
        ]);
        const eUv = new Float32Array([0,0, 1,0, 1,1, 0,0, 1,1, 0,1]);
        gl.useProgram(this.progPort);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.progPort, 'uVP'), false, this.vpMatrix);
        gl.uniform1f(gl.getUniformLocation(this.progPort, 'uShape'), 0.0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.easelTex);
        gl.uniform1i(gl.getUniformLocation(this.progPort, 'uTex'), 0);

        const aP = gl.getAttribLocation(this.progPort, 'aPos');
        const aU = gl.getAttribLocation(this.progPort, 'aUv');
        for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.portPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, ePos, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(aP);
        gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.portUvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, eUv, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(aU);
        gl.vertexAttribPointer(aU, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // 2b) 若有自定义上传头像，渲染圆牌正反双面贴图立绘（带真实深度测试）
      ['left', 'right'].forEach((side) => {
        const tex = this.portraitTextures[side];
        if (!tex || !(avatarConfig && avatarConfig[side] && avatarConfig[side].customImg)) return;
        const isLeft = side === 'left';
        const bx = isLeft ? -0.25 : 0.25, bz = 0.34;
        const by = terrainHeight(bx, bz) + Math.sin(time * 2.1 + (isLeft ? 0 : 1.1)) * 0.012 + 0.46;
        const fy = isLeft ? 0.18 : -0.18;
        const r = 0.172;
        const dx = Math.cos(fy) * r, dz = -Math.sin(fy) * r;
        const quadPos = new Float32Array([
          bx - dx, by - r, bz - dz,
          bx + dx, by - r, bz + dz,
          bx + dx, by + r, bz + dz,
          bx - dx, by - r, bz - dz,
          bx + dx, by + r, bz + dz,
          bx - dx, by + r, bz - dz,
        ]);
        const quadUv = new Float32Array([0,0, 1,0, 1,1, 0,0, 1,1, 0,1]);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.progPort);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.progPort, 'uVP'), false, this.vpMatrix);
        gl.uniform1f(gl.getUniformLocation(this.progPort, 'uShape'), 1.0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(gl.getUniformLocation(this.progPort, 'uTex'), 0);

        const aP = gl.getAttribLocation(this.progPort, 'aPos');
        const aU = gl.getAttribLocation(this.progPort, 'aUv');
        for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.portPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, quadPos, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(aP);
        gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.portUvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, quadUv, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(aU);
        gl.vertexAttribPointer(aU, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disable(gl.BLEND);
      });

      // 3) 绘制深度测试开启下的半透明氛围粒子（轨道微光环 + 樱花瓣雨 + 瀑布水雾）
      const pPos = [], pCol = [], pSize = [];
      const orbR = orbitRadius || 3.45;

      // 3D 环绕气泡光轨微粒（在真实 Z-buffer 中，转到岛后自动被岛体遮挡，彻底解决以前虚线切穿岛屿的穿模！）
      for (let i = 0; i < this.orbitDots.length; i++) {
        const a = this.orbitDots[i].angle + time * 0.05;
        pPos.push(Math.cos(a) * orbR, 0.06, Math.sin(a) * orbR);
        const pulse = 0.35 + 0.25 * Math.sin(a * 6 - time * 2);
        pCol.push(1.0, 1.0, 1.0, pulse);
        pSize.push(3.2);
      }

      // 樱花树飘落花瓣（对应左后方樱花树 -0.92, -0.58）
      for (const sk of this.sakura) {
        const prog = ((time * sk.speed + sk.phase) % 1.0);
        const a = time * 0.75 + sk.phase;
        const px = -0.92 + Math.cos(a) * sk.rad + prog * 0.18;
        const pz = -0.58 + Math.sin(a) * sk.rad + prog * 0.16;
        const py = 0.80 - prog * 0.70;
        pPos.push(px, py, pz);
        pCol.push(1.0, 0.84, 0.91, Math.sin(prog * Math.PI) * 0.82);
        pSize.push(4.0);
      }

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(this.progPart);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progPart, 'uVP'), false, this.vpMatrix);
      gl.uniform1f(gl.getUniformLocation(this.progPart, 'uDpr'), this.dpr);

      const locP = gl.getAttribLocation(this.progPart, 'aPos');
      const locC = gl.getAttribLocation(this.progPart, 'aCol');
      const locS = gl.getAttribLocation(this.progPart, 'aSize');
      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.partPosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pPos), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(locP);
      gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.partColBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pCol), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(locC);
      gl.vertexAttribPointer(locC, 4, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.partSizeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pSize), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(locS);
      gl.vertexAttribPointer(locS, 1, gl.FLOAT, false, 0, 0);

      gl.drawArrays(gl.POINTS, 0, pSize.length);
      gl.disableVertexAttribArray(locS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    _drawMeshBuffer(buf) {
      this._drawRawBuffers(buf.posBuf, buf.norBuf, buf.colBuf, buf.idxBuf, buf.count, buf.type);
    }

    _drawRawBuffers(posBuf, norBuf, colBuf, idxBuf, count, idxType) {
      const gl = this.gl;
      for (let k = 0; k < 5; k++) gl.disableVertexAttribArray(k);
      const locPos = gl.getAttribLocation(this.progMesh, 'aPos');
      const locNor = gl.getAttribLocation(this.progMesh, 'aNor');
      const locCol = gl.getAttribLocation(this.progMesh, 'aCol');

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.enableVertexAttribArray(locPos);
      gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, norBuf);
      gl.enableVertexAttribArray(locNor);
      gl.vertexAttribPointer(locNor, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.enableVertexAttribArray(locCol);
      gl.vertexAttribPointer(locCol, 4, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.drawElements(gl.TRIANGLES, count, idxType, 0);
    }

    // 使用与 WebGL 完全一致的 VP 矩阵投影外圈记忆气泡坐标，并返回相机空间相对岛心的前后深度 relZ
    projectBubble(wx, wy, wz) {
      const m = this.vpMatrix;
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];

      // 相机空间 Z（岛心在相机空间 Z_center = vm[14]）
      const vm = this.viewMatrix;
      const camZ = vm[2] * wx + vm[6] * wy + vm[10] * wz + vm[14];
      const centerCamZ = vm[14];
      // 在右手系 LookAt 中，靠近相机 camZ 更大（更接近 0），远离相机 camZ 更负
      const isInFrontOfIsland = camZ > centerCamZ;

      const invW = 1.0 / Math.max(0.001, cw);
      const sx = (cx * invW * 0.5 + 0.5) * this.width;
      const sy = (-cy * invW * 0.5 + 0.5) * this.height;
      const perspScale = 7.2 / Math.max(1.5, cw);
      return {
        x: sx,
        y: sy,
        scale: perspScale,
        isFront: isInFrontOfIsland,
        depthDelta: camZ - centerCamZ // >0 为小岛前方, <0 为小岛后方
      };
    }
  }

  global.IslandWebGLEngine = IslandWebGLEngine;
})(window);
