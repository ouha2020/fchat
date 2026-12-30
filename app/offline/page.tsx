// The precached fallback must work even when the Next.js chunks are offline.
export default function OfflinePage() {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-slate-50 px-6 py-12 text-center">
      <div className="section-card w-full max-w-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-2xl">
          !
        </div>
        <h1 className="text-xl font-bold text-slate-900">当前处于离线状态</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          网络恢复后会自动重新加载，聊天和日程会继续同步。你也可以点击下方按钮重试。
        </p>
        <button id="offline-reload" type="button" className="btn-primary mt-5 w-full">
          重新加载
        </button>
        {/* Offline recovery needs a document navigation through the Service Worker. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href="/"
          className="mt-3 inline-block w-full text-sm font-medium text-brand-600"
        >
          返回首页
        </a>
      </div>
      <script src="/offline-reload.js" defer />
    </main>
  );
}
