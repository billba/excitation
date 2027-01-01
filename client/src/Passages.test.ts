import { describe, expect, it } from "vitest";
import { neighboringPassage, passagePageRange, passagesFromBounds, replacePassageBounds } from "./Passages";

const bound = (pageNumber: number, top: number) => ({
  pageNumber,
  polygon: [0, top, 1, top, 1, top + 1, 0, top + 1],
});

describe("derived passages", () => {
  it("groups polygons by page in numeric order, preserving their order and the source bounds", () => {
    const bounds = [bound(10, 1), bound(2, 3), bound(10, 2)];
    const original = structuredClone(bounds);
    const passages = passagesFromBounds(bounds);

    expect(passages).toEqual([
      { pageNumber: 2, polygons: [bounds[1].polygon] },
      { pageNumber: 10, polygons: [bounds[0].polygon, bounds[2].polygon] },
    ]);
    expect(passagePageRange(passages)).toEqual({ firstPage: 2, lastPage: 10 });
    expect(bounds).toEqual(original);
  });

  it("has no passages or page range for unlocated citations", () => {
    expect(passagesFromBounds(undefined)).toEqual([]);
    expect(passagesFromBounds([])).toEqual([]);
    expect(passagePageRange([])).toBeUndefined();
  });

  it.each([
    { page: 2, direction: 1 as const, target: 10 },
    { page: 10, direction: -1 as const, target: 2 },
    { page: 5, direction: 1 as const, target: 10 },
    { page: 5, direction: -1 as const, target: 2 },
    { page: 2, direction: -1 as const, target: undefined },
    { page: 10, direction: 1 as const, target: undefined },
  ])("finds the next cited passage from page $page in direction $direction", ({
    page, direction, target,
  }) => {
    const passages = passagesFromBounds([bound(10, 1), bound(2, 1)]);
    expect(neighboringPassage(passages, page, direction)?.pageNumber).toBe(target);
    expect(passages.map(passage => passage.pageNumber)).toEqual([2, 10]);
  });

  it("replaces only the chosen passage while retaining other bounds and their order", () => {
    const bounds = [bound(1, 1), bound(3, 1), bound(3, 2), bound(5, 1)];
    const original = structuredClone(bounds);
    const replacement = [bound(3, 4), bound(3, 5)];

    expect(replacePassageBounds(bounds, 3, replacement))
      .toEqual([bounds[0], ...replacement, bounds[3]]);
    expect(bounds).toEqual(original);
  });
});
