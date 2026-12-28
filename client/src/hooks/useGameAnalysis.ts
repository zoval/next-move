import { useCallback, useRef, useState } from 'react';
import { isAbortError, persistGameAnalysis } from '../lib/api';
import { runPostGameAnalysis, type AnalysisProgress } from '../lib/analyzer';
import type { GameRecord, MoveAnalysisRecord } from '../types';

interface UseGameAnalysisOptions {
  game: GameRecord | null;
  totalPlies: number;
  onSaved: (result: { game: GameRecord; analyses: MoveAnalysisRecord[] }) => void;
}

export function useGameAnalysis({
  game,
  totalPlies,
  onSaved,
}: UseGameAnalysisOptions) {
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const abortAnalysis = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleRunAnalysis = useCallback(async () => {
    if (!game || analyzing) return;
    setAnalysisError(null);
    setAnalyzing(true);
    setProgress({ currentPly: 0, totalPlies, san: '' });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const output = await runPostGameAnalysis({
        pgn: game.pgn,
        depth: 12,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      const saved = await persistGameAnalysis(game.id, output, controller.signal);
      if (controller.signal.aborted) return;
      onSaved(saved);
    } catch (err) {
      if (!isAbortError(err) && !controller.signal.aborted) {
        setAnalysisError(
          err instanceof Error ? err.message : 'Stockfish post-game analysis failed.'
        );
      }
    } finally {
      if (abortRef.current === controller) {
        setAnalyzing(false);
        setProgress(null);
        abortRef.current = null;
      }
    }
  }, [game, analyzing, totalPlies, onSaved]);

  return {
    analyzing,
    progress,
    analysisError,
    setAnalysisError,
    abortAnalysis,
    handleRunAnalysis,
  };
}
