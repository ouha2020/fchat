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
