/* ==========================================================================
 * LoveIsles — Native Mobile Bridge (Capacitor Android/iOS + Browser Fallback)
 * 在 Capacitor 手机 App 内自动启用：
 *  1) 轻微触觉震动反馈 (@capacitor/haptics)
 *  2) 原生沉浸式状态栏 (@capacitor/status-bar)
 *  3) 原生多图相册选择器 (@capacitor/camera)
 *  4) 原生本地文件系统持久化 (@capacitor/filesystem，无浏览器 10MB 存储上限)
 * 在普通浏览器中自动无感降级到现有 IndexedDB + <input type="file">
 * ========================================================================== */
(function (global) {
  'use strict';

  const cap = global.Capacitor || null;
  const isNative = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  const plugins = (cap && cap.Plugins) || {};

  async function initNativeChrome() {
    if (!isNative) return;
    try {
      if (plugins.StatusBar) {
        await plugins.StatusBar.setOverlaysWebView({ overlay: true });
        await plugins.StatusBar.hide();
      }
      if (screen && screen.orientation && typeof screen.orientation.lock === 'function') {
        screen.orientation.lock('landscape').catch(() => {});
      }
      if (plugins.SplashScreen) {
        setTimeout(() => plugins.SplashScreen.hide().catch(() => {}), 300);
      }
    } catch (_) {}
  }

  function haptic(kind = 'light') {
    if (!isNative || !plugins.Haptics) return;
    try {
      plugins.Haptics.impact({ style: kind === 'medium' ? 'MEDIUM' : 'LIGHT' });
    } catch (_) {}
  }

  // 在原生 App 环境中，把图片 dataURL 写入 App 专属 Directory.Data 目录，避免 IndexedDB 存大图占内存
  async function persistImage(dataUrl, fileName) {
    if (!isNative || !plugins.Filesystem) return dataUrl;
    try {
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const path = `love_isles/${fileName}`;
      await plugins.Filesystem.writeFile({
        path,
        data: base64,
        directory: 'DATA',
        recursive: true,
      });
      const uriRes = await plugins.Filesystem.getUri({ path, directory: 'DATA' });
      if (uriRes && uriRes.uri && typeof cap.convertFileSrc === 'function') {
        return cap.convertFileSrc(uriRes.uri);
      }
      return dataUrl;
    } catch (_) {
      return dataUrl;
    }
  }

  // 原生批量选图（返回 dataURL 数组；若非原生则返回 null 由调用方走 <input type="file">）
  async function pickNativePhotos() {
    if (!isNative || !plugins.Camera || typeof plugins.Camera.pickImages !== 'function') {
      return null;
    }
    try {
      const res = await plugins.Camera.pickImages({ quality: 88, limit: 20 });
      if (!res || !res.photos || !res.photos.length) return [];
      const urls = [];
      for (const ph of res.photos) {
        if (ph.webPath) {
          const resp = await fetch(ph.webPath);
          const blob = await resp.blob();
          const dataUrl = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(blob);
          });
          urls.push(dataUrl);
        }
      }
      return urls;
    } catch (_) {
      return [];
    }
  }

  global.LoveNative = {
    isNative,
    initNativeChrome,
    haptic,
    persistImage,
    pickNativePhotos,
  };
})(window);
