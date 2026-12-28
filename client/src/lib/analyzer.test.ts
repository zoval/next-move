import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPostGameAnalysis } from './analyzer';

type MessageListener = (event: MessageEvent<string>) => void;
type ErrorListener = (event: { message?: string }) => void;

class MockWorker {
  static instances: MockWorker[] = [];
  static onPostMessage: ((worker: MockWorker, msg: string) => void) | null = null;

  onmessage: MessageListener | null = null;
  onerror: ErrorListener | null = null;
  onmessageerror: (() => void) | null = null;
  messages: string[] = [];
  terminated = false;

  constructor(_url: string) {
    MockWorker.instances.push(this);
  }

  postMessage(msg: string): void {
    this.messages.push(msg);
    MockWorker.onPostMessage?.(this, msg);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: string): void {
    this.onmessage?.({ data } as MessageEvent<string>);
  }

  emitError(message: string): void {
    this.onerror?.({ message });
  }

  emitMessageError(): void {
    this.onmessageerror?.();
  }
}

const SIMPLE_PGN = `[Event "Test"]
[Result "1/2-1/2"]

1. e4 e5 2. Nf3 Nc6 1/2-1/2`;

afterEach(() => {
  MockWorker.instances = [];
  MockWorker.onPostMessage = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('runPostGameAnalysis', () => {
  it('throws a clear error when Web Workers are unavailable', async () => {
    vi.stubGlobal('Worker', undefined);

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6 })
    ).rejects.toThrow('Web Workers are not supported in this browser.');
  });

  it('rejects immediately without spawning a Worker for an already-aborted signal', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const controller = new AbortController();
    controller.abort();

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6, signal: controller.signal })
    ).rejects.toThrow('Analysis cancelled.');

    expect(MockWorker.instances).toHaveLength(0);
  });

  it('rejects and terminates worker when worker.onerror fires during init', async () => {
    vi.stubGlobal('Worker', MockWorker);
    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitError('WASM failed to load'));
      }
    };

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6 })
    ).rejects.toThrow('WASM failed to load');

    expect(MockWorker.instances).toHaveLength(1);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('rejects cleanly and terminates worker when aborted during init', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const controller = new AbortController();

    MockWorker.onPostMessage = (_worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => controller.abort());
      }
    };

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6, signal: controller.signal })
    ).rejects.toThrow('Analysis cancelled.');

    expect(MockWorker.instances).toHaveLength(1);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('rejects cleanly and terminates worker when aborted mid-evaluation', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const controller = new AbortController();
    let evalCount = 0;

    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessage('readyok'));
      } else if (msg.startsWith('go depth ')) {
        evalCount += 1;
        if (evalCount === 1) {
          queueMicrotask(() => {
            worker.emitMessage('info depth 6 score cp 20');
            worker.emitMessage('bestmove e2e4');
          });
        } else {
          queueMicrotask(() => controller.abort());
        }
      }
    };

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6, signal: controller.signal })
    ).rejects.toThrow('Analysis cancelled.');

    expect(evalCount).toBe(2);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('uses custom FEN and starting side-to-move for PGNs with SetUp/FEN headers', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const customFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const customPgn = `[Event "Custom Start"]
[SetUp "1"]
[FEN "${customFen}"]
[Result "*"]

1... e5 2. Nf3 *`;

    const positionCommands: string[] = [];
    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessage('readyok'));
      } else if (msg.startsWith('position ')) {
        positionCommands.push(msg);
      } else if (msg.startsWith('go depth ')) {
        queueMicrotask(() => {
          // Always emit +100 cp from the side-to-move's perspective so sign flips prove sideToMove
          worker.emitMessage('info depth 6 score cp 100');
          worker.emitMessage('bestmove e7e5');
        });
      }
    };

    const result = await runPostGameAnalysis({ pgn: customPgn, depth: 6 });

    expect(positionCommands).toEqual([
      `position fen ${customFen}`,
      `position fen ${customFen} moves e7e5`,
      `position fen ${customFen} moves e7e5 g1f3`,
    ]);
    // After 1... e5 it is White's turn (+100 -> +100 cp); after 2. Nf3 it is Black's turn (+100 -> -100 cp)
    expect(result.moves).toHaveLength(2);
    expect(result.moves[0].side).toBe('b');
    expect(result.moves[0].eval_cp).toBe(100);
    expect(result.moves[1].side).toBe('w');
    expect(result.moves[1].eval_cp).toBe(-100);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('rejects and terminates worker when worker.onmessageerror fires', async () => {
    vi.stubGlobal('Worker', MockWorker);
    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessageError());
      }
    };

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6 })
    ).rejects.toThrow('Stockfish Web Worker message error.');

    expect(MockWorker.instances).toHaveLength(1);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('rejects cleanly without spawning a Worker for an empty game', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const emptyPgn = `[Event "Empty"]
[Result "*"]

*`;

    await expect(
      runPostGameAnalysis({ pgn: emptyPgn, depth: 6 })
    ).rejects.toThrow('Cannot analyze an empty game.');

    expect(MockWorker.instances).toHaveLength(0);
  });

  it('rejects and terminates worker when worker.onerror fires mid-evaluation', async () => {
    vi.stubGlobal('Worker', MockWorker);
    let evalCount = 0;

    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessage('readyok'));
      } else if (msg.startsWith('go depth ')) {
        evalCount += 1;
        if (evalCount === 1) {
          queueMicrotask(() => {
            worker.emitMessage('info depth 6 score cp 20');
            worker.emitMessage('bestmove e2e4');
          });
        } else {
          queueMicrotask(() => worker.emitError('Worker crashed mid-eval'));
        }
      }
    };

    await expect(
      runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6 })
    ).rejects.toThrow('Worker crashed mid-eval');

    expect(evalCount).toBe(2);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('short-circuits checkmate without running go depth and records eval_mate: 1', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const mateFen = '6k1/5Q2/6K1/8/8/8/8/8 w - - 0 1';
    const matePgn = `[Event "Mate"]
[SetUp "1"]
[FEN "${mateFen}"]
[Result "1-0"]

1. Qg7# 1-0`;

    let goCommands = 0;
    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessage('readyok'));
      } else if (msg.startsWith('go depth ')) {
        goCommands += 1;
        queueMicrotask(() => {
          worker.emitMessage('info depth 6 score mate 1');
          worker.emitMessage('bestmove f7g7');
        });
      }
    };

    const result = await runPostGameAnalysis({ pgn: matePgn, depth: 6 });

    // Only starting position (ply 0) is evaluated; checkmate ply is short-circuited
    expect(goCommands).toBe(1);
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0].eval_mate).toBe(1);
    expect(result.moves[0].eval_cp).toBeNull();
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('short-circuits stalemate without running go depth and records eval_cp: 0', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const stalemateFen = '7k/5Q2/5K2/8/8/8/8/8 w - - 0 1';
    const stalematePgn = `[Event "Stalemate"]
[SetUp "1"]
[FEN "${stalemateFen}"]
[Result "1/2-1/2"]

1. Qg6 1/2-1/2`;

    let goCommands = 0;
    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessage('readyok'));
      } else if (msg.startsWith('go depth ')) {
        goCommands += 1;
        queueMicrotask(() => {
          worker.emitMessage('info depth 6 score cp 500');
          worker.emitMessage('bestmove f7g7');
        });
      }
    };

    const result = await runPostGameAnalysis({ pgn: stalematePgn, depth: 6 });

    // Only starting position (ply 0) is evaluated; stalemate ply is short-circuited
    expect(goCommands).toBe(1);
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0].eval_cp).toBe(0);
    expect(result.moves[0].eval_mate).toBeNull();
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('rejects on init timeout (15s) and terminates worker', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', MockWorker);

    const promise = runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6 });
    const expectation = expect(promise).rejects.toThrow('Stockfish initialization timed out.');

    await vi.advanceTimersByTimeAsync(15_000);
    await expectation;

    expect(MockWorker.instances).toHaveLength(1);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it('rejects on mid-evaluation ply timeout (30s) and terminates worker', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', MockWorker);

    MockWorker.onPostMessage = (worker, msg) => {
      if (msg === 'isready') {
        queueMicrotask(() => worker.emitMessage('readyok'));
      }
      // Deliberately never respond to `go depth`
    };

    const promise = runPostGameAnalysis({ pgn: SIMPLE_PGN, depth: 6 });
    const expectation = expect(promise).rejects.toThrow('Stockfish evaluation timed out.');

    await vi.advanceTimersByTimeAsync(30_000);
    await expectation;

    expect(MockWorker.instances).toHaveLength(1);
    expect(MockWorker.instances[0].terminated).toBe(true);
  });
});
