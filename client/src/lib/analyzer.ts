import { Chess } from 'chess.js';
import type { MoveAnalysisRecord } from '../types';
import {
  classifyMove,
  computePlayerAccuracies,
  type EngineEval,
} from './classification';
import { detectOpening } from './openings';

export interface AnalysisProgress {
  currentPly: number;
  totalPlies: number;
  san: string;
}

export interface PostGameAnalysisOutput {
  whiteAccuracy: number;
  blackAccuracy: number;
  moves: MoveAnalysisRecord[];
}

const INIT_TIMEOUT_MS = 15_000;
const PLY_TIMEOUT_MS = 30_000;
const DEFAULT_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

class StockfishUciClient {
  private worker: Worker;
  private currentResolve: ((ev: EngineEval) => void) | null = null;
  private currentReject: ((err: Error) => void) | null = null;
  private latestCp: number | null = 0;
  private latestMate: number | null = null;
  private sideToMove: 'w' | 'b' = 'w';
  private readyResolve: (() => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;
  private evalTimer: ReturnType<typeof setTimeout> | null = null;
  private terminated = false;

  constructor(workerUrl: string) {
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers are not supported in this browser.');
    }

    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (event: MessageEvent<string>) => {
      const line = typeof event.data === 'string' ? event.data.trim() : '';
      if (!line) return;

      if (line === 'readyok' && this.readyResolve) {
        if (this.readyTimer !== null) {
          clearTimeout(this.readyTimer);
          this.readyTimer = null;
        }
        const res = this.readyResolve;
        this.readyResolve = null;
        this.readyReject = null;
        res();
        return;
      }

      if (line.startsWith('info ') && line.includes(' score ')) {
        const mateMatch = line.match(/score mate (-?\d+)/);
        const cpMatch = line.match(/score cp (-?\d+)/);
        const sign = this.sideToMove === 'w' ? 1 : -1;

        if (mateMatch) {
          this.latestMate = Number(mateMatch[1]) * sign;
          this.latestCp = null;
        } else if (cpMatch) {
          this.latestCp = Number(cpMatch[1]) * sign;
          this.latestMate = null;
        }
      }

      if (line.startsWith('bestmove ')) {
        const parts = line.split(/\s+/);
        const bestMove = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
        if (this.currentResolve) {
          if (this.evalTimer !== null) {
            clearTimeout(this.evalTimer);
            this.evalTimer = null;
          }
          const resolve = this.currentResolve;
          this.currentResolve = null;
          this.currentReject = null;
          resolve({
            cp: this.latestCp,
            mate: this.latestMate,
            bestMove,
          });
        }
      }
    };

    this.worker.onerror = (err) => {
      this.failPending(new Error(err.message || 'Stockfish Web Worker error'));
    };

    this.worker.onmessageerror = () => {
      this.failPending(new Error('Stockfish Web Worker message error.'));
    };
  }

  private failPending(err: Error): void {
    if (this.readyTimer !== null) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    if (this.evalTimer !== null) {
      clearTimeout(this.evalTimer);
      this.evalTimer = null;
    }
    if (this.readyReject) {
      const reject = this.readyReject;
      this.readyResolve = null;
      this.readyReject = null;
      reject(err);
    }
    if (this.currentReject) {
      const reject = this.currentReject;
      this.currentResolve = null;
      this.currentReject = null;
      reject(err);
    }
  }

  async init(): Promise<void> {
    if (this.terminated) {
      throw new Error('Analysis cancelled.');
    }

    await new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        this.failPending(new Error('Stockfish initialization timed out.'));
      }, INIT_TIMEOUT_MS);

      this.worker.postMessage('uci');
      this.worker.postMessage('setoption name Threads value 1');
      this.worker.postMessage('setoption name Hash value 32');
      this.worker.postMessage('isready');
    });
  }

  async evaluatePosition(
    uciMoves: string[],
    sideToMove: 'w' | 'b',
    depth: number,
    startFen?: string
  ): Promise<EngineEval> {
    if (this.terminated) {
      throw new Error('Analysis cancelled.');
    }

    this.sideToMove = sideToMove;
    this.latestCp = 0;
    this.latestMate = null;

    return new Promise<EngineEval>((resolve, reject) => {
      this.currentResolve = resolve;
      this.currentReject = reject;
      this.evalTimer = setTimeout(() => {
        this.failPending(new Error('Stockfish evaluation timed out.'));
      }, PLY_TIMEOUT_MS);

      const useCustomFen = Boolean(startFen && startFen !== DEFAULT_START_FEN);
      const basePos = useCustomFen ? `position fen ${startFen}` : 'position startpos';
      const positionCmd =
        uciMoves.length === 0
          ? basePos
          : `${basePos} moves ${uciMoves.join(' ')}`;

      this.worker.postMessage(positionCmd);
      this.worker.postMessage(`go depth ${depth}`);
    });
  }

  terminate(): void {
    this.terminated = true;
    this.failPending(new Error('Analysis cancelled.'));
    this.worker.terminate();
  }
}

/**
 * Runs post-game Stockfish WASM analysis in a browser Web Worker for a completed game.
 * Only ever invoked from the Post-Game Reviewer (/games/:id).
 */
export async function runPostGameAnalysis(params: {
  pgn: string;
  depth?: number;
  signal?: AbortSignal;
  onProgress?: (progress: AnalysisProgress) => void;
}): Promise<PostGameAnalysisOutput> {
  if (params.signal?.aborted) {
    throw new Error('Analysis cancelled.');
  }

  const depth = params.depth ?? 12;
  const chess = new Chess();
  chess.loadPgn(params.pgn);

  const verboseMoves = chess.history({ verbose: true });
  const totalPlies = verboseMoves.length;
  if (totalPlies === 0) {
    throw new Error('Cannot analyze an empty game.');
  }

  const startFen =
    verboseMoves[0]?.before ?? (chess.header().FEN || DEFAULT_START_FEN);
  const startTurn: 'w' | 'b' = startFen.split(/\s+/)[1] === 'b' ? 'b' : 'w';

  if (params.signal?.aborted) {
    throw new Error('Analysis cancelled.');
  }

  const opening = detectOpening(verboseMoves.map((m) => m.san));
  const engine = new StockfishUciClient('/stockfish/stockfish-17.1-lite-single-03e3232.js');

  const onAbort = () => engine.terminate();
  params.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (params.signal?.aborted) {
      throw new Error('Analysis cancelled.');
    }

    await engine.init();

    const uciHistory: string[] = [];
    // Evaluate starting position (ply 0)
    let prevEval: EngineEval = await engine.evaluatePosition(
      [],
      startTurn,
      depth,
      startFen
    );
    const analyzedMoves: MoveAnalysisRecord[] = [];

    for (let i = 0; i < totalPlies; i++) {
      if (params.signal?.aborted) {
        throw new Error('Analysis cancelled.');
      }

      const move = verboseMoves[i];
      const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
      uciHistory.push(uci);

      params.onProgress?.({
        currentPly: i + 1,
        totalPlies,
        san: move.san,
      });

      const nextTurn: 'w' | 'b' = move.color === 'w' ? 'b' : 'w';

      // Check if position after move is checkmate or stalemate (no engine search needed)
      const replay = new Chess(move.after);
      let afterEval: EngineEval;
      if (replay.isCheckmate()) {
        afterEval = {
          cp: null,
          mate: move.color === 'w' ? 1 : -1,
          bestMove: null,
        };
      } else if (replay.isDraw() || replay.isStalemate()) {
        afterEval = { cp: 0, mate: null, bestMove: null };
      } else {
        afterEval = await engine.evaluatePosition(
          uciHistory,
          nextTurn,
          depth,
          startFen
        );
      }

      const { classification, winProbLoss, accuracy } = classifyMove({
        playedUci: uci,
        bestMoveUci: prevEval.bestMove,
        beforeEval: prevEval,
        afterEval,
        side: move.color,
        isBookMove: i < opening.bookPlies,
      });

      analyzedMoves.push({
        ply: i + 1,
        san: move.san,
        uci,
        side: move.color,
        classification,
        eval_cp: afterEval.cp,
        eval_mate: afterEval.mate,
        win_prob_loss: winProbLoss,
        accuracy,
      });

      prevEval = afterEval;
    }

    const { whiteAccuracy, blackAccuracy } = computePlayerAccuracies(analyzedMoves);

    return {
      whiteAccuracy,
      blackAccuracy,
      moves: analyzedMoves,
    };
  } finally {
    params.signal?.removeEventListener('abort', onAbort);
    engine.terminate();
  }
}
