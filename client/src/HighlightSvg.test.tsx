import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { HighlightSvg } from "./HighlightSvg";

const rectangle = (left: number, top: number, right: number, bottom: number) =>
  [left, top, right, top, right, bottom, left, bottom];

const paths = (polygons: number[][]) => {
  const svg = HighlightSvg({ polygons });
  const [areas, outlines] = svg.props.children.props.children;
  const pathData = (elements: ReactElement<{ d: string }>[]) =>
    elements.map((element) => element.props.d);
  return { areas: pathData(areas), outlines: pathData(outlines) };
};

const bounds = (path: string) => {
  const numbers = [...path.matchAll(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)]
    .map((match) => Number(match[0]));
  const xs = numbers.filter((_, index) => index % 2 === 0);
  const ys = numbers.filter((_, index) => index % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

describe("HighlightSvg", () => {
  it("pads the outline on every side without changing the interaction area or input", () => {
    const polygons = [rectangle(1, 1, 2, 2)];
    const original = structuredClone(polygons);
    const { areas, outlines } = paths(polygons);

    expect(polygons).toEqual(original);
    expect(areas).toHaveLength(1);
    expect(outlines).toHaveLength(1);
    expect(bounds(areas[0])).toEqual([72, 72, 144, 144]);
    bounds(outlines[0]).forEach((value, index) =>
      expect(value).toBeCloseTo([70, 70, 146, 146][index])
    );
  });

  it("unions nearby padded rectangles without an internal seam", () => {
    const { areas, outlines } = paths([
      rectangle(1, 1, 2, 2),
      rectangle(2.04, 1, 3, 2),
    ]);

    expect(areas).toHaveLength(2);
    expect(outlines).toHaveLength(1);
    expect(outlines[0].match(/[ML]/g)).toHaveLength(5);
    bounds(outlines[0]).forEach((value, index) =>
      expect(value).toBeCloseTo([70, 70, 218, 146][index])
    );
  });

  it("keeps well-separated outlines separate and handles no polygons", () => {
    const separated = paths([rectangle(1, 1, 2, 2), rectangle(1, 3, 2, 4)]);
    expect(separated.areas).toHaveLength(2);
    expect(separated.outlines).toHaveLength(2);
    expect(paths([])).toEqual({ areas: [], outlines: [] });
  });

  it("renders outline joins and line caps with rounded corners", () => {
    const svg = HighlightSvg({ polygons: [rectangle(1, 1, 2, 2)] });
    const [, outlines] = svg.props.children.props.children;
    const outline = (outlines as ReactElement[])[0];

    expect(outline.props.strokeLinejoin).toBe("round");
    expect(outline.props.strokeLinecap).toBe("round");
    expect(outline.props.d).toContain("Q ");
  });
});
