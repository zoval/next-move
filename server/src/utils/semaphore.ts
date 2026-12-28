export interface BoundedSemaphoreOptions {
  maxConcurrent: number;
  maxQueue: number;
  createOverflowError: () => Error;
}

export interface BoundedSemaphore {
  acquire(): Promise<void>;
  release(): void;
  run<T>(fn: () => Promise<T>): Promise<T>;
}

export function createBoundedSemaphore(
  options: BoundedSemaphoreOptions
): BoundedSemaphore {
  let active = 0;
  const waitQueue: Array<() => void> = [];

  const acquire = (): Promise<void> => {
    if (active < options.maxConcurrent) {
      active += 1;
      return Promise.resolve();
    }
    if (waitQueue.length >= options.maxQueue) {
      return Promise.reject(options.createOverflowError());
    }
    return new Promise<void>((resolve) => {
      waitQueue.push(resolve);
    });
  };

  const release = (): void => {
    const next = waitQueue.shift();
    if (next) {
      next();
    } else if (active > 0) {
      active -= 1;
    }
  };

  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  };

  return { acquire, release, run };
}
