# 恋岛（LoveIsles）手机端 App 打包指南（Capacitor + 原生 WebGL 1.0）

这套方案直接复用优化后的零依赖原生 WebGL 1.0 引擎，在手机 GPU 上硬件直出渲染，**100% 保留**所有 3D 小岛、情侣小人、拍立得画架、3D 星云星球与 7,200 颗星河效果。

## 一、已完成哪些手机端专属优化？
1. **双指捏合缩放（Pinch-to-Zoom）**：主页 3D 小岛、3D 记忆星球、3D 璀璨星河全部支持双指捏合缩放。
2. **全面屏安全区适配**：`viewport-fit=cover` + `env(safe-area-inset-*)`，完美避开灵动岛、刘海屏与底部小白条。
3. **防止误滚动与触控优化**：3D 舞台开启 `touch-action: none` 与 `overscroll-behavior: none`，点击拾取容差放宽 `10%`。
4. **显存自动回收（防闪退）**：离开岛屿详情页时自动调用 `galleryEngine.clearPhotos()` 释放所有卡片 GPU 纹理。
5. **后台休眠省电**：监听 `visibilitychange`，App 切到后台时自动暂停 `requestAnimationFrame`，减少发热耗电。
6. **原生能力自动桥接**（`preview/native_bridge.js`）：
   - 原生多图相册选择器（`@capacitor/camera`）
   - 原生文件系统持久化存储（`@capacitor/filesystem`，突破浏览器存储上限）
   - 轻微触觉震动反馈（`@capacitor/haptics`）
   - 沉浸式状态栏与启动屏（`@capacitor/status-bar` / `@capacitor/splash-screen`）

## 二、打包 Android 安装包（APK）步骤
> 本机需先安装 **Node.js (LTS)** 与 **Android Studio**。

```powershell
cd C:\Users\Administrator\.gemini\antigravity\scratch\love_isles\capacitor-app

# 1. 安装依赖
npm install

# 2. 同步最新 3D 前端代码到 www/
npm run sync:www

# 3. 首次添加 Android 原生工程
npx cap add android

# 4. 同步资源与插件
npx cap sync android

# 5. 用 Android Studio 打开，点击 Build -> Build APK(s) 生成安装包
npm run cap:android
```

## 三、原生权限配置清单
- **Android**（`android/app/src/main/AndroidManifest.xml`）：
  - `READ_MEDIA_IMAGES`（Android 13+ 读取相册）
  - `READ_EXTERNAL_STORAGE`（Android 12 及以下兼容）
- **iOS**（在 macOS + Xcode 中执行 `npx cap add ios` 后配置 `Info.plist`）：
  - `NSPhotoLibraryUsageDescription`：用于选择照片加入你的 3D 记忆岛屿
  - `NSCameraUsageDescription`：可选，用于拍摄照片记录此刻
