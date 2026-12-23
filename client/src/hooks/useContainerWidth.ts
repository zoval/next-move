import { useCallback, useEffect, useState } from 'react';

/**
 * Measures the width of a container element responsively via a callback ref + ResizeObserver.
 * Works reliably even when the target element mounts asynchronously after data loading.
 */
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
