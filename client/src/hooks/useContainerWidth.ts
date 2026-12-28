import { useCallback, useEffect, useState } from 'react';

// Callback ref re-attaches ResizeObserver when the target mounts asynchronously after data loads.
export function useContainerWidth(defaultWidth = 480) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(defaultWidth);

  const ref = useCallback((el: HTMLDivElement | null) => {
    setNode(el);
  }, []);

  useEffect(() => {
    if (!node) return;

    const update = () => {
      const next = Math.floor(node.getBoundingClientRect().width);
      if (next > 0) {
        setWidth(next);
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  return { ref, width };
}
