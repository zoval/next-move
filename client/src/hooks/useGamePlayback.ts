import { useCallback, useEffect, useState } from 'react';

export function useGamePlayback(totalPlies: number) {
  const [currentPly, setCurrentPly] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const goToPly = useCallback(
    (ply: number) => {
      setIsPlaying(false);
      setCurrentPly(Math.max(0, Math.min(totalPlies, ply)));
    },
    [totalPlies]
  );

  const togglePlay = useCallback(() => {
    if (totalPlies === 0) return;
    if (!isPlaying && currentPly >= totalPlies) {
      setCurrentPly(0);
    }
    setIsPlaying((playing) => !playing);
  }, [isPlaying, currentPly, totalPlies]);

  const resetPlayback = useCallback(() => {
    setIsPlaying(false);
    setCurrentPly(0);
  }, []);

  // Auto-play timer
  useEffect(() => {
    if (!isPlaying) return;
    if (currentPly >= totalPlies) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setCurrentPly((prev) => Math.min(totalPlies, prev + 1));
    }, 900);
    return () => window.clearInterval(timer);
  }, [isPlaying, currentPly, totalPlies]);

  // Keyboard navigation (ArrowLeft, ArrowRight, Home, End, Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly((p) => Math.min(totalPlies, p + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentPly(totalPlies);
      } else if (e.key === ' ' && totalPlies > 0) {
        if (target?.closest('button, a, [role="tab"], [role="button"]')) {
          return;
        }
        e.preventDefault();
        togglePlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalPlies, togglePlay]);

  return {
    currentPly,
    setCurrentPly,
    isPlaying,
    setIsPlaying,
    goToPly,
    togglePlay,
    resetPlayback,
  };
}
