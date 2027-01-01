import polygonClipping from "polygon-clipping";
import { isValidCitationPolygon } from "./viewerGeometry";

const defaultScale = 72;
const outlinePadding = 2;
const cornerRadius = 3;

interface HighlightSvgProps {
  polygons: number[][];
  className?: string;
  scaleX?: number;
  scaleY?: number;
  outlineOnly?: boolean;
  dashed?: boolean;
}

export const HighlightSvg = ({
  polygons,
  className = "highlight-svg",
  scaleX = defaultScale,
  scaleY = defaultScale,
  outlineOnly = false,
  dashed = false,
}: HighlightSvgProps) => {
  const scaledPolygons = polygons
    .filter(isValidCitationPolygon)
    .map((polygon) => polygon.flatMap((coordinate, index) => [
      coordinate * (index % 2 === 0 ? scaleX : scaleY),
    ]));

  const ringToPath = (ring: number[][]) => {
    const points = ring
      .map(([x, y]) => [x, y])
      .filter((point, i, all) => {
        const previous = all[(i - 1 + all.length) % all.length];
        return point[0] !== previous[0] || point[1] !== previous[1];
      });
    if (points.length > 1 &&
      points[0][0] === points[points.length - 1][0] &&
      points[0][1] === points[points.length - 1][1]) {
      points.pop();
    }
    if (points.length < 3) return "";

    const rounded = points.map((point, i) => {
      const previous = points[(i - 1 + points.length) % points.length];
      const next = points[(i + 1) % points.length];
      const incoming = [point[0] - previous[0], point[1] - previous[1]];
      const outgoing = [next[0] - point[0], next[1] - point[1]];
      const incomingLength = Math.hypot(incoming[0], incoming[1]);
      const outgoingLength = Math.hypot(outgoing[0], outgoing[1]);
      if (incomingLength === 0 || outgoingLength === 0) {
        return { before: point, after: point };
      }
      const cross = incoming[0] * outgoing[1] - incoming[1] * outgoing[0];
      if (Math.abs(cross) < 0.0001) {
        return { before: point, after: point };
      }
      const toPrevious = incomingLength;
      const toNext = outgoingLength;
      const radius = Math.min(cornerRadius, toPrevious / 2, toNext / 2);

      const before = [
        point[0] - (incoming[0] / toPrevious) * radius,
        point[1] - (incoming[1] / toPrevious) * radius,
      ];
      const after = [
        point[0] + (outgoing[0] / toNext) * radius,
        point[1] + (outgoing[1] / toNext) * radius,
      ];
      return { before, after };
    });

    return [
      `M ${rounded[0].before[0]},${rounded[0].before[1]}`,
      ...points.flatMap((_, i) => {
        return [
          `Q ${points[i][0]},${points[i][1]} ${rounded[i].after[0]},${rounded[i].after[1]}`,
          `L ${rounded[(i + 1) % points.length].before[0]},${rounded[(i + 1) % points.length].before[1]}`,
        ];
      }),
      "Z",
    ].join(" ");
  };
  const pathsForPadding = (padding: number) => {
    const edges = scaledPolygons.map(poly => ({
      left: poly[0] - padding,
      top: poly[1] - padding,
      right: poly[4] + padding,
      bottom: poly[5] + padding,
    }));
    if (padding > 0) {
      // Bridge small inter-line gaps in the outline without changing hit areas.
      scaledPolygons.forEach((upper, upperIndex) => {
        scaledPolygons.forEach((lower, lowerIndex) => {
          const gap = lower[1] - upper[5];
          const maxGap = Math.min(upper[5] - upper[1], lower[5] - lower[1]) / 2;
          if (gap <= 2 * padding || gap > maxGap ||
            upper[0] >= lower[4] || lower[0] >= upper[4]) return;
          const middle = (upper[5] + lower[1]) / 2;
          edges[upperIndex].bottom = Math.max(edges[upperIndex].bottom, middle + padding);
          edges[lowerIndex].top = Math.min(edges[lowerIndex].top, middle - padding);
        });
      });
    }
    const rectangles: [number, number][][][] = edges.map(({ left, top, right, bottom }) => [[
      [left, top], [right, top], [right, bottom], [left, bottom],
    ]]);
    return polygonClipping.union(rectangles).flatMap((polygon) =>
      polygon.map((ring) =>
        padding === 0
          ? ring
              .map(([x, y], i) =>
                `${i === 0 ? "M" : "L"} ${x},${y}`
              )
              .join(" ") + " Z"
          : ringToPath(ring)
      )
    );
  };
  const areaPaths = pathsForPadding(0);
  const outlinePaths = pathsForPadding(outlinePadding);

  return (
    <svg className={[className, outlineOnly && "outline-only"].filter(Boolean).join(" ")}>
      <g className="citation-group">
        {/* First render all the fill areas that capture hover events */}
        {areaPaths.map((d, i) => (
          <path
            key={`area-${i}`}
            d={d}
            className="citation-area-highlight"
          />
        ))}
        {/* Then render all the visible outlines */}
        {outlinePaths.map((d, i) => (
          <path
            key={`outline-${i}`}
            d={d}
            className="citation-path-highlight"
            pointerEvents="none"
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={dashed ? "5 3" : undefined}
          />
        ))}
      </g>
    </svg>
  );
};
