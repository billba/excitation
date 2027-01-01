import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { HighlightSvg } from "./HighlightSvg";
import { getSelectionDetails } from "./DocumentIntelligence";
import { createPerPageRegions, type DocIntResponse } from "./di";
import pressRelease from "../public/files/PressReleaseFY24Q3.pdf.json";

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

  it("scales citation coordinates independently on each rendered page axis", () => {
    const svg = HighlightSvg({
      polygons: [rectangle(1, 1, 2, 2)],
      scaleX: 10,
      scaleY: 20,
    });
    const [areas, outlines] = svg.props.children.props.children;
    expect(bounds((areas as ReactElement<{ d: string }>[])[0].props.d))
      .toEqual([10, 20, 20, 40]);
    bounds((outlines as ReactElement<{ d: string }>[])[0].props.d)
      .forEach((value, index) =>
        expect(value).toBeCloseTo([8, 18, 22, 42][index])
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

  it("joins adjacent selected lines for either endpoint in the earnings list", () => {
    const di = structuredClone(pressRelease) as DocIntResponse;
    createPerPageRegions(di);
    const words = di.analyzeResult.pages[0].words;
    const start = words.findIndex(word => word.content === "Revenue");
    const share = words.findIndex((word, index) => index > start && word.content === "share");
    const point = (index: number) => ({
      x: (words[index].polygon[0] + words[index].polygon[4]) / 2,
      y: (words[index].polygon[1] + words[index].polygon[5]) / 2,
    });

    for (const end of [share, share + 1]) {
      const selection = getSelectionDetails(di, 1, point(start), point(end));
      expect(selection.excerpt.endsWith(words[end].content)).toBe(true);
      expect(paths(selection.bounds.map(bound => bound.polygon)).outlines).toHaveLength(1);
    }
    const quote = words.findIndex((word, index) => index > share && word.content === "orchestrating");
    const extended = getSelectionDetails(di, 1, point(start), point(quote));
    expect(paths(extended.bounds.map(bound => bound.polygon)).outlines).toHaveLength(2);
  });

  it("joins nearby overlapping lines without joining distant or side-by-side selections", () => {
    const first = rectangle(1, 1, 3, 1.16);
    const joined = paths([first, rectangle(1, 1.22, 2, 1.38)]);
    expect(joined.outlines).toHaveLength(1);
    expect(joined.areas).toHaveLength(2);
    expect(paths([first, rectangle(1, 1.3, 2, 1.46)]).outlines).toHaveLength(2);
    expect(paths([first, rectangle(4, 1.22, 5, 1.38)]).outlines).toHaveLength(2);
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

  it("renders a dashed outline when a passage is not current", () => {
    const svg = HighlightSvg({
      polygons: [rectangle(1, 1, 2, 2)],
      dashed: true,
    });
    const [, outlines] = svg.props.children.props.children;
    const outline = (outlines as ReactElement[])[0];

    expect(outline.props.strokeDasharray).toBe("5 3");
  });
});
