/* ==========================================================================
 * LoveIsles — High-Detail Procedural Scenic Illustrations & 3D Card Textures
 * 告别简陋色块与大号 Emoji，使用多层光影手绘质感 Canvas 生成精致记忆插画与 3D 贴图
 * ========================================================================== */
(function (global) {
  'use strict';

  function seededRandom(seed) {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  // 绘制柔和云层
  function paintSoftClouds(ctx, w, h, yBase, color, alpha, seed) {
    const rand = seededRandom(seed);
    ctx.save();
    for (let i = 0; i < 7; i++) {
      const cx = rand() * w;
      const cy = yBase + (rand() - 0.5) * h * 0.14;
      const rw = 70 + rand() * 130;
      const rh = 22 + rand() * 36;
      const g = ctx.createRadialGradient(cx, cy - rh * 0.2, 4, cx, cy, rw);
      g.addColorStop(0, color.replace('ALPHA', (alpha * 0.95).toFixed(2)));
      g.addColorStop(0.55, color.replace('ALPHA', (alpha * 0.42).toFixed(2)));
      g.addColorStop(1, color.replace('ALPHA', '0'));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 绘制散景光斑 (Bokeh)
  function paintBokeh(ctx, w, h, count, palette, seed) {
    const rand = seededRandom(seed);
    ctx.save();
    for (let i = 0; i < count; i++) {
      const x = rand() * w;
      const y = rand() * h;
      const r = 6 + rand() * 28;
      const col = palette[Math.floor(rand() * palette.length)];
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, col.replace('ALPHA', (0.18 + rand() * 0.25).toFixed(2)));
      g.addColorStop(0.7, col.replace('ALPHA', (0.08 + rand() * 0.12).toFixed(2)));
      g.addColorStop(1, col.replace('ALPHA', '0'));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 16 幅不同主题的精细手绘感风景/生活插画
  function paintScenicMemory(sceneId, title, subtitle) {
    const w = 640, h = 512;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const rand = seededRandom(sceneId * 977 + 131);

    if (sceneId === 0) {
      // 橘子海日落
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
      sky.addColorStop(0, '#2C3E7B');
      sky.addColorStop(0.38, '#9B5DE5');
      sky.addColorStop(0.72, '#FF8C61');
      sky.addColorStop(1, '#FFD166');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);

      // 落日与光晕
      const sunG = ctx.createRadialGradient(w * 0.54, h * 0.52, 8, w * 0.54, h * 0.52, 165);
      sunG.addColorStop(0, '#FFFDF5');
      sunG.addColorStop(0.22, '#FFE28A');
      sunG.addColorStop(0.55, 'rgba(255, 138, 91, 0.45)');
      sunG.addColorStop(1, 'rgba(255, 138, 91, 0)');
      ctx.fillStyle = sunG; ctx.fillRect(0, 0, w, h);

      paintSoftClouds(ctx, w, h, h * 0.28, 'rgba(255, 200, 175, ALPHA)', 0.55, 11);

      // 远山岛影
      ctx.fillStyle = '#3B3363';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.60);
      ctx.quadraticCurveTo(w * 0.18, h * 0.51, w * 0.36, h * 0.60);
      ctx.quadraticCurveTo(w * 0.78, h * 0.55, w, h * 0.60);
      ctx.lineTo(w, h * 0.62); ctx.lineTo(0, h * 0.62); ctx.fill();

      // 海面与碎金波光
      const sea = ctx.createLinearGradient(0, h * 0.60, 0, h);
      sea.addColorStop(0, '#F07167');
      sea.addColorStop(0.35, '#8E5572');
      sea.addColorStop(1, '#1D2D50');
      ctx.fillStyle = sea; ctx.fillRect(0, h * 0.60, w, h * 0.40);

      for (let i = 0; i < 65; i++) {
        const py = h * 0.61 + (i / 65) * h * 0.37;
        const spread = 18 + (i / 65) * 140;
        const px = w * 0.54 + (rand() - 0.5) * spread;
        const lw = 14 + rand() * (24 + i * 0.8);
        ctx.fillStyle = `rgba(255, 232, 165, ${0.78 - (i / 65) * 0.5})`;
        ctx.fillRect(px - lw / 2, py, lw, 2.2);
      }
      // 礁石剪影与并肩背影
      ctx.fillStyle = '#141B33';
      ctx.beginPath();
      ctx.moveTo(0, h); ctx.quadraticCurveTo(w * 0.25, h * 0.84, w * 0.48, h); ctx.fill();
    } else if (sceneId === 1) {
      // 晴空碧海白帆
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.58);
      sky.addColorStop(0, '#3A86FF');
      sky.addColorStop(0.65, '#8ECAE6');
      sky.addColorStop(1, '#E0FBFC');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      paintSoftClouds(ctx, w, h, h * 0.25, 'rgba(255,255,255,ALPHA)', 0.85, 23);

      const sea = ctx.createLinearGradient(0, h * 0.56, 0, h);
      sea.addColorStop(0, '#00B4D8');
      sea.addColorStop(0.5, '#0077B6');
      sea.addColorStop(1, '#023E8A');
      ctx.fillStyle = sea; ctx.fillRect(0, h * 0.56, w, h * 0.44);

      for (let i = 0; i < 45; i++) {
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(rand() * w, h * 0.58 + rand() * h * 0.4, 18 + rand() * 35, 1.8);
      }
      // 优雅白帆船
      const bx = w * 0.58, by = h * 0.62;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.moveTo(bx, by - 115); ctx.lineTo(bx + 48, by - 12); ctx.lineTo(bx + 2, by - 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#E6F4F9';
      ctx.beginPath(); ctx.moveTo(bx - 3, by - 96); ctx.lineTo(bx - 36, by - 12); ctx.lineTo(bx - 3, by - 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#1E3A5F';
      ctx.beginPath(); ctx.moveTo(bx - 44, by - 8); ctx.lineTo(bx + 54, by - 8); ctx.lineTo(bx + 38, by + 6); ctx.lineTo(bx - 32, by + 6); ctx.closePath(); ctx.fill();
    } else if (sceneId === 2) {
      // 浅滩贝壳与浪花
      const sand = ctx.createLinearGradient(0, 0, w, h);
      sand.addColorStop(0, '#64DFDF');
      sand.addColorStop(0.46, '#A9DEF9');
      sand.addColorStop(0.55, '#FFF1D0');
      sand.addColorStop(1, '#F3D5B5');
      ctx.fillStyle = sand; ctx.fillRect(0, 0, w, h);

      // 多层柔白泡沫海浪弧线
      for (let k = 0; k < 3; k++) {
        ctx.strokeStyle = `rgba(255,255,255,${0.85 - k * 0.24})`;
        ctx.lineWidth = 10 - k * 3;
        ctx.beginPath();
        ctx.moveTo(0, h * (0.62 - k * 0.08));
        ctx.bezierCurveTo(w * 0.3, h * (0.48 - k * 0.08), w * 0.65, h * (0.66 - k * 0.08), w, h * (0.44 - k * 0.08));
        ctx.stroke();
      }
      // 扇贝插画
      const sx = w * 0.62, sy = h * 0.74;
      ctx.fillStyle = 'rgba(160,115,80,0.22)';
      ctx.beginPath(); ctx.ellipse(sx + 6, sy + 8, 38, 22, 0.2, 0, Math.PI * 2); ctx.fill();
      const sg = ctx.createRadialGradient(sx, sy + 14, 4, sx, sy, 42);
      sg.addColorStop(0, '#FFF5F7'); sg.addColorStop(0.6, '#FFAFCC'); sg.addColorStop(1, '#E5989B');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(sx, sy + 10, 38, Math.PI * 1.08, Math.PI * 1.92); ctx.lineTo(sx, sy + 18); ctx.closePath(); ctx.fill();
    } else if (sceneId === 3) {
      // 破晓海上朝霞
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#4A4E69');
      sky.addColorStop(0.35, '#C9ADA7');
      sky.addColorStop(0.58, '#FFCDB2');
      sky.addColorStop(0.62, '#FFB4A2');
      sky.addColorStop(1, '#6D6875');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      paintSoftClouds(ctx, w, h, h * 0.32, 'rgba(255,240,230,ALPHA)', 0.65, 41);
      const glow = ctx.createRadialGradient(w * 0.45, h * 0.58, 4, w * 0.45, h * 0.58, 180);
      glow.addColorStop(0, '#FFFFFF'); glow.addColorStop(0.3, 'rgba(255,214,165,0.75)'); glow.addColorStop(1, 'rgba(255,214,165,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    } else if (sceneId >= 4 && sceneId <= 7) {
      // 暖调治愈美食/咖啡馆氛围光影
      const palettes = [
        ['#FFF0F3', '#FFD6E0', '#FF8FAB', '#FB6F92'],
        ['#3D1E1E', '#7F392B', '#E07A5F', '#F2CC8F'],
        ['#F6EFE8', '#E6CCB2', '#B08968', '#7F5539'],
        ['#1E1B2E', '#3D345B', '#F7B267', '#F4845F'],
      ];
      const pal = palettes[sceneId - 4];
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, pal[0]); bg.addColorStop(0.55, pal[1]); bg.addColorStop(1, pal[2]);
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      paintBokeh(ctx, w, h, 28, ['rgba(255,245,220,ALPHA)', 'rgba(255,200,160,ALPHA)', 'rgba(255,255,255,ALPHA)'], sceneId * 31);

      // 木质桌面与精致瓷盘光影
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.64, 175, 88, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFDF9';
      ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.62, 148, 72, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(180,140,110,0.25)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.62, 122, 56, 0, 0, Math.PI * 2); ctx.stroke();

      if (sceneId === 4) {
        // 草莓奶油蛋糕卷
        ctx.fillStyle = '#FFE5B4';
        ctx.beginPath(); ctx.roundRect(w * 0.37, h * 0.45, 166, 95, 36); ctx.fill();
        ctx.fillStyle = '#FFFDFB';
        ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.46, 68, 22, 0, 0, Math.PI * 2); ctx.fill();
        for (let k = -1; k <= 1; k++) {
          ctx.fillStyle = '#E63946';
          ctx.beginPath(); ctx.arc(w * 0.5 + k * 34, h * 0.42, 15, 0, Math.PI * 2); ctx.fill();
        }
      } else if (sceneId === 5) {
        // 暖锅热气
        ctx.fillStyle = '#374151';
        ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.60, 118, 52, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#E76F51';
        ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.59, 104, 44, 0, 0, Math.PI * 2); ctx.fill();
        for (let s = 0; s < 5; s++) {
          ctx.strokeStyle = 'rgba(255,255,255,0.34)'; ctx.lineWidth = 6;
          ctx.beginPath(); ctx.moveTo(w * 0.38 + s * 32, h * 0.52);
          ctx.bezierCurveTo(w * 0.35 + s * 32, h * 0.38, w * 0.43 + s * 32, h * 0.28, w * 0.39 + s * 32, h * 0.16);
          ctx.stroke();
        }
      } else if (sceneId === 6) {
        // 拿铁拉花咖啡杯
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(w * 0.46, h * 0.58, 56, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#B07D56';
        ctx.beginPath(); ctx.arc(w * 0.46, h * 0.58, 47, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFF8F0';
        ctx.beginPath(); ctx.arc(w * 0.46, h * 0.58, 18, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#E09F3E';
        ctx.beginPath(); ctx.ellipse(w * 0.63, h * 0.63, 44, 22, -0.35, 0, Math.PI * 2); ctx.fill();
      } else {
        // 夜市暖灯串
        for (let l = 0; l < 9; l++) {
          const lx = w * 0.1 + l * (w * 0.1);
          const ly = h * 0.22 + Math.sin(l * 0.4) * 26;
          const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, 28);
          lg.addColorStop(0, '#FFFDF0'); lg.addColorStop(0.4, '#FFB703'); lg.addColorStop(1, 'rgba(255,183,3,0)');
          ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, ly, 28, 0, Math.PI * 2); ctx.fill();
        }
      }
    } else if (sceneId >= 8 && sceneId <= 11) {
      // 日常清新绿野/电影夜色/河畔单车/暖阳草坪
      if (sceneId === 8 || sceneId === 10) {
        const sky = ctx.createLinearGradient(0, 0, 0, h * 0.65);
        sky.addColorStop(0, '#8ECAE6'); sky.addColorStop(1, '#E8F8F5');
        ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
        paintSoftClouds(ctx, w, h, h * 0.24, 'rgba(255,255,255,ALPHA)', 0.8, 77);
        const hill1 = ctx.createLinearGradient(0, h * 0.48, 0, h);
        hill1.addColorStop(0, '#95D5B2'); hill1.addColorStop(1, '#40916C');
        ctx.fillStyle = hill1;
        ctx.beginPath(); ctx.moveTo(0, h * 0.58); ctx.quadraticCurveTo(w * 0.35, h * 0.44, w, h * 0.62); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.fill();
        ctx.fillStyle = '#52B788';
        ctx.beginPath(); ctx.moveTo(0, h * 0.72); ctx.quadraticCurveTo(w * 0.65, h * 0.54, w, h * 0.70); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.fill();
        paintBokeh(ctx, w, h, 18, ['rgba(255,255,220,ALPHA)'], 99);
      } else {
        const night = ctx.createLinearGradient(0, 0, 0, h);
        night.addColorStop(0, '#1B263B'); night.addColorStop(0.6, '#415A77'); night.addColorStop(1, '#778DA9');
        ctx.fillStyle = night; ctx.fillRect(0, 0, w, h);
        paintBokeh(ctx, w, h, 32, ['rgba(255,214,165,ALPHA)', 'rgba(189,178,255,ALPHA)', 'rgba(255,173,173,ALPHA)'], sceneId * 19);
      }
    } else {
      // 心动纪念日：樱花雨 / 摩天轮星空 / 浪漫烟火光斑
      const rom = ctx.createLinearGradient(0, 0, w, h);
      rom.addColorStop(0, '#2B2D42');
      rom.addColorStop(0.45, '#6D597A');
      rom.addColorStop(0.82, '#E56B6F');
      rom.addColorStop(1, '#EAAC8B');
      ctx.fillStyle = rom; ctx.fillRect(0, 0, w, h);
      paintBokeh(ctx, w, h, 36, ['rgba(255,205,225,ALPHA)', 'rgba(255,240,210,ALPHA)', 'rgba(220,195,255,ALPHA)'], sceneId * 53);

      if (sceneId === 14) {
        // 发光摩天轮轮廓
        const wx = w * 0.5, wy = h * 0.48, wr = 135;
        ctx.strokeStyle = 'rgba(255, 240, 245, 0.82)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(wx, wy, wr, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(wx, wy, wr * 0.72, 0, Math.PI * 2); ctx.stroke();
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          ctx.beginPath(); ctx.moveTo(wx, wy); ctx.lineTo(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr); ctx.stroke();
          ctx.fillStyle = '#FFE5EC';
          ctx.beginPath(); ctx.arc(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr, 6, 0, Math.PI * 2); ctx.fill();
        }
      } else {
        // 飘落樱花瓣与柔和光束
        for (let p = 0; p < 42; p++) {
          const px = rand() * w, py = rand() * h;
          ctx.save();
          ctx.translate(px, py); ctx.rotate(rand() * Math.PI);
          ctx.fillStyle = `rgba(255, 218, 232, ${0.45 + rand() * 0.45})`;
          ctx.beginPath(); ctx.ellipse(0, 0, 7 + rand() * 6, 3.5 + rand() * 3, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      }
    }

    // 底部轻柔电影感暗角与精致小字题签（像冲印相纸的微光水印，不再是大号贴图）
    const vig = ctx.createLinearGradient(0, h * 0.62, 0, h);
    vig.addColorStop(0, 'rgba(15, 23, 42, 0)');
    vig.addColorStop(1, 'rgba(15, 23, 42, 0.52)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, h * 0.62, w, h * 0.38);

    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.font = '700 26px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(title, 34, h - 54);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '500 17px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(subtitle, 34, h - 26);

    return c.toDataURL('image/jpeg', 0.90);
  }

  // 为 WebGL 3D 照片卡片烘焙高清带主题相框的贴图（512x640，支持 Mipmap 抗锯齿）
  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function bakeCardCanvas(photo, themeType, isCover, imgElement, fmtDateFn) {
    const cw = 512, ch = 640;
    const c = document.createElement('canvas');
    // 使用严格的 2 的幂尺寸 (512x512) 兼容 WebGL1 Mipmap 硬件抗锯齿，渲染时在 4:5 的 3D 面片上等比还原
    c.width = 512; c.height = 512;
    const ctx = c.getContext('2d');
    ctx.scale(1, 512 / 640);

    ctx.clearRect(0, 0, cw, ch);

    // 卡片底板材质（针对 4 种主题提供真实纸张/胶片肌理）
    const pad = themeType === 'daily' ? 24 : 26;
    const radius = themeType === 'food' || themeType === 'milestone' ? 42 : 26;

    if (themeType === 'daily') {
      roundRectPath(ctx, 6, 6, cw - 12, ch - 12, radius);
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      g.addColorStop(0, '#2A303C'); g.addColorStop(1, '#1C2029');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3; ctx.stroke();
      // 胶片齿孔
      ctx.fillStyle = 'rgba(255,255,255,0.24)';
      for (let i = 0; i < 7; i++) {
        roundRectPath(ctx, 36 + i * 66, 20, 32, 15, 4); ctx.fill();
      }
    } else if (themeType === 'food') {
      roundRectPath(ctx, 6, 6, cw - 12, ch - 12, radius);
      const g = ctx.createLinearGradient(0, 0, 0, ch);
      g.addColorStop(0, '#FFFDF9'); g.addColorStop(1, '#FFF3E4');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = '#FAD8B4'; ctx.lineWidth = 5; ctx.stroke();
    } else if (themeType === 'milestone') {
      roundRectPath(ctx, 6, 6, cw - 12, ch - 12, radius);
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      g.addColorStop(0, '#FFFFFF'); g.addColorStop(1, '#FFF5F8');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = '#F7C6D7'; ctx.lineWidth = 4; ctx.stroke();
    } else {
      // travel 经典拍立得厚白边相纸
      roundRectPath(ctx, 6, 6, cw - 12, ch - 12, radius);
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      g.addColorStop(0, '#FFFFFF'); g.addColorStop(1, '#F6F8FB');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.75)'; ctx.lineWidth = 3; ctx.stroke();
    }

    // 绘制照片区域 (aspect-fill)
    const imgX = pad + 4;
    const imgY = themeType === 'daily' ? 50 : pad + 4;
    const imgW = cw - (pad + 4) * 2;
    const imgH = themeType === 'daily' ? 445 : 440;

    ctx.save();
    roundRectPath(ctx, imgX, imgY, imgW, imgH, 18);
    ctx.clip();
    if (imgElement && imgElement.complete && imgElement.naturalWidth > 0) {
      const iw = imgElement.naturalWidth, ih = imgElement.naturalHeight;
      const scale = Math.max(imgW / iw, imgH / ih);
      const dw = iw * scale, dh = ih * scale;
      ctx.drawImage(imgElement, imgX + (imgW - dw) * 0.5, imgY + (imgH - dh) * 0.5, dw, dh);
    } else {
      const ph = ctx.createLinearGradient(imgX, imgY, imgX + imgW, imgY + imgH);
      ph.addColorStop(0, '#CFE8F3'); ph.addColorStop(1, '#F7D6E0');
      ctx.fillStyle = ph; ctx.fillRect(imgX, imgY, imgW, imgH);
    }
    // 照片表面微妙光泽与内边框
    const gloss = ctx.createLinearGradient(imgX, imgY, imgX + imgW * 0.6, imgY + imgH * 0.5);
    gloss.addColorStop(0, 'rgba(255,255,255,0.18)');
    gloss.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gloss; ctx.fillRect(imgX, imgY, imgW, imgH);
    ctx.restore();

    // 封面角标
    if (isCover) {
      ctx.save();
      roundRectPath(ctx, imgX + 14, imgY + 14, 86, 34, 17);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)'; ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 18px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('封面', imgX + 57, imgY + 31);
      ctx.restore();
    }

    // 底部日期、标签与备注摘要
    const isDark = themeType === 'daily';
    const dateStr = fmtDateFn(photo.taken_at);
    ctx.fillStyle = isDark ? '#94A3B8' : '#64748B';
    ctx.font = '600 21px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(dateStr, imgX + 4, imgY + imgH + 40);

    if (photo.tag) {
      const tagStr = '#' + photo.tag;
      ctx.fillStyle = isDark ? '#7DD3FC' : '#E07A9A';
      ctx.textAlign = 'right';
      ctx.fillText(tagStr.slice(0, 10), imgX + imgW - 4, imgY + imgH + 40);
    }

    const noteStr = (photo.note || '轻点查看故事与编辑备注').replace(/\s+/g, ' ');
    ctx.fillStyle = isDark ? '#E2E8F0' : '#334155';
    ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    const clippedNote = noteStr.length > 17 ? noteStr.slice(0, 17) + '…' : noteStr;
    ctx.fillText(clippedNote, imgX + 4, imgY + imgH + 82);

    return c;
  }

  global.LoveArt = {
    paintScenicMemory,
    bakeCardCanvas,
  };
})(window);
