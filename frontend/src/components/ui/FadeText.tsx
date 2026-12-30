'use client';

import { useEffect, useRef, useState } from 'react';

const FADE = 'linear-gradient(to right, black calc(100% - 2.5rem), transparent)';

/** One line of text that fades out at its end when it does not fit (instead of "..."); the full text stays in the title. */
export default function FadeText({ children, className = '' }: { children: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setClipped(node.scrollWidth > node.clientWidth + 1));
    observer.observe(node);
    return () => observer.disconnect();
  }, [children]);

  return (
    <span
      ref={ref}
      title={clipped ? children : undefined}
      className={`block min-w-0 overflow-hidden whitespace-nowrap ${className}`}
      style={clipped ? { maskImage: FADE, WebkitMaskImage: FADE } : undefined}
    >
      {children}
    </span>
  );
}
