"use client";

import { useEffect, useState } from 'react';

type DiagramProps = { puzzle: string; scramble: string; label: string };

function DiagramImage({ puzzle, scramble, label }: DiagramProps) {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void import('../lib/scramble-diagram').then(({ scrambleDiagramSrc }) => {
      if (active) return scrambleDiagramSrc(puzzle, scramble);
    }).then(image => {
      if (active && image) setSrc(image);
    }).catch(() => {
      if (active) setSrc(null);
    });
    return () => { active = false; };
  }, [puzzle, scramble]);

  if (src === null) return <small className="caption">Diagrama indisponível.</small>;
  if (!src) return <small className="caption">Carregando diagrama…</small>;
  return <img src={src} alt={label} decoding="async" onError={() => setSrc(null)}
    style={{ display: 'block', width: '100%', maxWidth: '22rem', height: '11rem', objectFit: 'contain' }} />;
}

export default function ScrambleDiagram(props: DiagramProps) {
  // Reset the image and cancel in-flight work when switching rounds or attempts.
  return <DiagramImage key={JSON.stringify([props.puzzle, props.scramble])} {...props} />;
}
