/**
 * Service Worker 源（由 @serwist/next 在构建期编译为 /public/sw.js）。
 * 预缓存构建产物 + 运行时缓存策略；文档请求离线无缓存时回退 /~offline。
 * 注：本文件以 WebWorker 环境编译（见 tsconfig.sw.json / typecheck:sw），从应用主 tsconfig 排除。
 */
import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { NetworkOnly, Serwist } from "serwist";
import { deckRequestBypassesCache } from "@/lib/sw-cache";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  // 不设 clientsClaim：不强制接管已打开的旧标签页，避免授课/投屏长会话中途被新 SW 抢占、
  // 旧 chunk 被新预缓存清理而触发 ChunkLoadError（版本错配）。
  navigationPreload: true,
  runtimeCaching: [
    {
      // 编辑页、打印页，以及已登录用户的预览/播放：响应里有答案或备注。
      // 必须走网络，避免同一台授课设备把老师那一版缓存给学生。
      // 匿名的 /deck/:id 与 /play 继续落到 defaultCache，离线授课不受影响。
      matcher: ({ url, sameOrigin, request }) =>
        sameOrigin && deckRequestBypassesCache(url.pathname, request.headers.get("cookie")),
      handler: new NetworkOnly(),
    },
    {
      // 个性化首页（「我的课件」+脱敏手机号）与所有 /api：仅走网络、不写缓存，
      // 杜绝共享设备上跨会话回放登录态内容；离线时经 fallback 落到 /~offline。
      matcher: ({ url, sameOrigin }) =>
        sameOrigin && (url.pathname === "/" || url.pathname.startsWith("/api/")),
      handler: new NetworkOnly(),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
});

serwist.addEventListeners();
