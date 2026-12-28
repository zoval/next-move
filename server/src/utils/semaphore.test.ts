import { describe, expect, it } from 'vitest';
import { createBoundedSemaphore } from './semaphore.js';

describe('createBoundedSemaphore', () => {
  it('enforces maxConcurrent and wakes queued callers in FIFO order', async () => {
    const sem = createBoundedSemaphore({
      maxConcurrent: 1,
      maxQueue: 4,
      createOverflowError: () => new Error('overflow'),
    });

    const order: string[] = [];
    let releaseFirst!: () => void;

    const first = sem.run(async () => {
      order.push('start-1');
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      order.push('end-1');
      return 'one';
    });

    const second = sem.run(async () => {
      order.push('start-2');
      return 'two';
    });

    const third = sem.run(async () => {
      order.push('start-3');
      return 'three';
    });

    await Promise.resolve();
    expect(order).toEqual(['start-1']);

    releaseFirst();
    const results = await Promise.all([first, second, third]);
    expect(results).toEqual(['one', 'two', 'three']);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'start-3']);
  });

  it('rejects with overflow error when queue capacity is exceeded', async () => {
    const sem = createBoundedSemaphore({
      maxConcurrent: 1,
      maxQueue: 1,
      createOverflowError: () => new Error('busy'),
    });

    let releaseFirst!: () => void;
    const first = sem.run(
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        })
    );
    const queued = sem.run(async () => 'ok');

    await expect(sem.run(async () => 'nope')).rejects.toThrow('busy');

    releaseFirst();
    await expect(first).resolves.toBeUndefined();
    await expect(queued).resolves.toBe('ok');
  });

  it('releases slot when a task throws so subsequent tasks proceed', async () => {
    const sem = createBoundedSemaphore({
      maxConcurrent: 1,
      maxQueue: 1,
      createOverflowError: () => new Error('busy'),
    });

    await expect(
      sem.run(async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    await expect(sem.run(async () => 'recovered')).resolves.toBe('recovered');
  });
});
