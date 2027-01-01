import type { Bounds } from "./di";

/** The portion of a citation on one page, derived from its bounds. */
export interface Passage {
  pageNumber: number;
  polygons: number[][];
}

export function passagesFromBounds(bounds: readonly Bounds[] | undefined): Passage[] {
  const byPage = new Map<number, Passage>();
  for (const { pageNumber, polygon } of bounds ?? []) {
    let passage = byPage.get(pageNumber);
    if (!passage) {
      passage = { pageNumber, polygons: [] };
      byPage.set(pageNumber, passage);
    }
    passage.polygons.push(polygon);
  }
  return [...byPage.values()].sort((a, b) => a.pageNumber - b.pageNumber);
}

export function neighboringPassage(
  passages: readonly Passage[],
  pageNumber: number,
  direction: -1 | 1
): Passage | undefined {
  if (direction === 1) {
    return passages.find(passage => passage.pageNumber > pageNumber);
  }
  for (let index = passages.length - 1; index >= 0; index -= 1) {
    if (passages[index].pageNumber < pageNumber) return passages[index];
  }
}

export function passagePageRange(
  passages: readonly Passage[]
): { firstPage: number; lastPage: number } | undefined {
  if (passages.length === 0) return undefined;
  return {
    firstPage: passages[0].pageNumber,
    lastPage: passages[passages.length - 1].pageNumber,
  };
}

export function replacePassageBounds(
  bounds: readonly Bounds[],
  pageNumber: number,
  replacement: readonly Bounds[]
): Bounds[] {
  let inserted = false;
  return bounds.flatMap(bound => {
    if (bound.pageNumber !== pageNumber) return [bound];
    if (inserted) return [];
    inserted = true;
    return replacement;
  });
}
