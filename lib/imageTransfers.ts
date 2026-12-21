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
};

const pending = new Map<string, Job>();
const queue = new Set<Job>();
const MAX_ACTIVE = 4;
let active = 0;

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
  for (const job of queue) {
    if (active >= MAX_ACTIVE) return;
    queue.delete(job);
    active++;
    void run(job);
  }
}

async function run(job: Job) {
  const { key, load, subscribers, controller } = job;
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const source = await load(controller.signal, value => {
      subscribers.forEach(view => view.progress(value));
    }).catch(() => null);
    subscribers.forEach(view => view.complete(controller.signal.aborted ? null : source));
  } finally {
    clearTimeout(timeout);
    if (pending.get(key) === job) pending.delete(key);
    subscribers.clear();
    active--;
    pump();
  }
}

export function subscribeImage(key: string, load: Load, subscriber: Subscriber) {
  const existing = pending.get(key);
  const job = existing ?? { key, load, subscribers: new Set<Subscriber>(), controller: new AbortController() };
  job.subscribers.add(subscriber);
  if (!existing) {
    pending.set(key, job);
    queue.add(job);
    pump();
  }
  return () => {
    if (!job.subscribers.delete(subscriber) || job.subscribers.size) return;
    if (pending.get(key) === job) pending.delete(key);
    queue.delete(job);
    job.controller.abort();
  };
}
