/** Bound sign + fetch work together. A second view of the same photo can
 * subscribe to one in-flight job without owning another view's cancellation. */
type ImageSource = Blob | string | null;
type Subscriber = {
  progress: (value: number) => void;
  complete: (source: ImageSource) => void;
};
type Load = (signal: AbortSignal, progress: Subscriber["progress"]) => Promise<ImageSource>;
type Job = {
  key: string;
  load: Load;
  controller: AbortController;
  subscribers: Set<Subscriber>;
  previewCount: number;
};

const pending = new Map<string, Job>();
const queue = new Set<Job>();
const previews = new Set<Job>();
const MAX_ACTIVE = 4;
let active = 0;
let previewBurst = 0;

// Cache API reads finish in separate tasks. Release misses together so
// the existing signer can group them by session. Flush a full group or
// the last partial group immediately, even when other downloads are slow.
const waiting: Array<() => void> = [];
const MAX_BATCH_WAIT_MS = 80;
let reading = 0;
let flushTimer: ReturnType<typeof setTimeout> | undefined;

function releaseMisses() {
  clearTimeout(flushTimer);
  flushTimer = undefined;
  for (const ready of waiting.splice(0)) ready();
}

export async function readThumbnail(read: () => Promise<Blob | null>): Promise<Blob | null> {
  reading++;
  let cached: Blob | null;
  try {
    cached = await read();
  } finally {
    reading--;
  }
  const group = cached ? null : new Promise<void>(resolve => waiting.push(resolve));
  if (waiting.length === MAX_ACTIVE || (waiting.length && !reading && !queue.size)) {
    releaseMisses();
  } else if (group) {
    // Bound the wait if a transfer stalls with more tiles queued behind it.
    flushTimer ??= setTimeout(releaseMisses, MAX_BATCH_WAIT_MS);
  }
  if (group) await group;
  return cached;
}

function pump() {
  while (active < MAX_ACTIVE && queue.size) {
    // Never preempt a download. A tapped photo takes the next free slot,
    // while the oldest queued job still gets at least every fourth turn.
    const priority = previews.size > 0 && previews.size < queue.size && previewBurst < MAX_ACTIVE - 1;
    const job = (priority ? previews : queue).values().next().value;
    if (!job) return;
    previewBurst = priority ? previewBurst + 1 : 0;
    previews.delete(job);
    queue.delete(job);
    active++;
    void run(job);
  }
}

async function run(job: Job) {
  const { key, load, subscribers, controller } = job;
  const { signal } = controller;
  // Cache API and shared signing promises may not settle on abort. Release
  // the queue slot independently and ignore late completions and progress.
  let stop!: () => void;
  const cancelled = new Promise<null>(resolve => { stop = () => resolve(null); });
  signal.addEventListener("abort", stop, { once: true });
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    let source: ImageSource = null;
    try {
      source = await Promise.race([cancelled, load(signal, value => {
        if (!signal.aborted) subscribers.forEach(view => view.progress(value));
      })]);
    } catch { /* Complete subscribers with an unavailable image. */ }
    subscribers.forEach(view => view.complete(signal.aborted ? null : source));
  } finally {
    signal.removeEventListener("abort", stop);
    clearTimeout(timeout);
    if (pending.get(key) === job) pending.delete(key);
    subscribers.clear();
    active--;
    pump();
  }
}

export function subscribeImage(key: string, load: Load, subscriber: Subscriber, preview = false) {
  const existing = pending.get(key);
  const job = existing ?? { key, load, subscribers: new Set<Subscriber>(), controller: new AbortController(), previewCount: 0 };
  job.subscribers.add(subscriber);
  if (!existing) {
    pending.set(key, job);
    queue.add(job);
  }
  if (preview) {
    job.previewCount++;
    if (queue.has(job)) previews.add(job);
  }
  if (!existing) pump();
  return () => {
    if (!job.subscribers.delete(subscriber)) return;
    if (preview && --job.previewCount === 0) previews.delete(job);
    if (job.subscribers.size) return;
    if (pending.get(key) === job) pending.delete(key);
    queue.delete(job);
    previews.delete(job);
    job.controller.abort();
  };
}
