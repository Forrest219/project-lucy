import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

export type VirtualWindowProps = {
  itemCount: number;
  rowHeight: number;
  overscan?: number;
  className?: string;
  style?: CSSProperties;
  "data-testid"?: string;
  renderRow: (index: number, style: CSSProperties) => ReactNode;
};

/**
 * Lightweight fixed-height list windowing without extra dependencies.
 */
export function VirtualWindow({
  itemCount,
  rowHeight,
  overscan = 8,
  className,
  style,
  "data-testid": dataTestId,
  renderRow,
}: VirtualWindowProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(320);
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const measure = () => setViewportHeight(node.clientHeight || 320);
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);

  const totalHeight = itemCount * rowHeight;
  const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
  const endIndex = Math.min(itemCount, startIndex + visibleCount);

  const onScroll = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    setScrollTop(node.scrollTop);
  }, []);

  const indices = useMemo(() => {
    const out: number[] = [];
    for (let index = startIndex; index < endIndex; index += 1) out.push(index);
    return out;
  }, [endIndex, startIndex]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ overflow: "auto", maxHeight: "min(24rem, 50vh)", ...style }}
      data-testid={dataTestId}
      onScroll={onScroll}
    >
      <div style={{ height: totalHeight, position: "relative" }}>
        {indices.map((index) =>
          renderRow(index, {
            position: "absolute",
            top: index * rowHeight,
            left: 0,
            right: 0,
            height: rowHeight,
          })
        )}
      </div>
    </div>
  );
}