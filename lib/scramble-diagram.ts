import { puzzles, wcaEvents, type PuzzleLoader } from 'cubing/puzzles';

const svgTemplates = new WeakMap<PuzzleLoader, Promise<string>>();

/** Convert one official-event scramble into its final position and package SVG. */
export async function loadScrambleDiagram(event: string, scramble: string) {
  if (!Object.hasOwn(wcaEvents, event)) throw new Error('Modalidade sem diagrama.');
  if (!scramble.trim() || (event === '333mbf' && /[\r\n]/.test(scramble.trim()))) {
    throw new Error('O diagrama requer o embaralhamento de um único cubo.');
  }
  const { puzzleID } = wcaEvents[event];
  const loader = puzzles[puzzleID];
  if (!loader.svg) throw new Error('Modalidade sem diagrama.');
  const kpuzzle = await loader.kpuzzle();
  const pattern = kpuzzle.defaultPattern().applyAlg(scramble);
  let template = svgTemplates.get(loader);
  if (!template) {
    template = loader.svg();
    svgTemplates.set(loader, template);
  }
  return { pattern, svg: await template };
}

/** Runs only in the browser. The SVG stays in image mode, outside the page DOM. */
export async function scrambleDiagramSrc(event: string, scramble: string) {
  const [{ pattern, svg }, { ExperimentalSVGAnimator }] = await Promise.all([
    loadScrambleDiagram(event, scramble),
    import('cubing/twisty'),
  ]);
  // Only the pinned package supplies SVG source. The scramble is parsed as moves,
  // never interpolated into XML or passed through a URL to a rendering service.
  const drawing = new ExperimentalSVGAnimator(pattern.kpuzzle, svg);
  drawing.drawPattern(pattern);
  const element = drawing.svgElement;
  element.querySelectorAll('.hint-facelet').forEach((facelet) => facelet.remove());
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(element))}`;
}
