import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PromoScene } from './PromoScene';
import { FPS, TOTAL_FRAMES } from './math';
import './styles.css';

declare global {
  interface Window {
    __setFrame?: (frame: number) => void;
    __ready?: boolean;
  }
}

const PromoRoot: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const initialFrame = Math.max(0, Math.min(TOTAL_FRAMES - 1, Number(params.get('frame') ?? 0) || 0));
  const autoPlay = params.get('play') === '1';

  const [frame, setFrame] = useState<number>(initialFrame);

  useEffect(() => {
    window.__setFrame = (nextFrame: number) => {
      setFrame(Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(nextFrame))));
    };
    document.fonts.ready.then(() => {
      window.__ready = true;
    });
  }, []);

  useEffect(() => {
    if (!autoPlay) return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsedSec = (now - start) / 1000;
      const next = Math.floor(elapsedSec * FPS) % TOTAL_FRAMES;
      setFrame(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [autoPlay]);

  return <PromoScene frame={frame} />;
};

createRoot(document.getElementById('root')!).render(<PromoRoot />);
