import polygonClipping from "polygon-clipping";

export const multiple = 72;
const outlinePadding = 2 / multiple;
const cornerRadius = 3;

interface HighlightSvgProps {
  polygons: number[][];
  className?: string;
}

export const HighlightSvg = ({ polygons, className }: HighlightSvgProps) => {
  className = className || "highlight-svg";

  const ringToPath = (ring: number[][]) => {
    const points = ring
      .map(([x, y]) => [x * multiple, y * multiple])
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
    const rectangles: [number, number][][][] = polygons.map((poly) => {
      const x1 = poly[0] - padding;
      const y1 = poly[1] - padding;
      const x2 = poly[4] + padding;
      const y2 = poly[5] + padding;
      return [
        [
          [x1, y1],
          [x2, y1],
          [x2, y2],
          [x1, y2],
        ],
      ];
    });
    return polygonClipping.union(rectangles).flatMap((polygon) =>
      polygon.map((ring) =>
        padding === 0
          ? ring
              .map(([x, y], i) =>
                `${i === 0 ? "M" : "L"} ${x * multiple},${y * multiple}`
              )
              .join(" ") + " Z"
          : ringToPath(ring)
      )
    );
  };
  const areaPaths = pathsForPadding(0);
  const outlinePaths = pathsForPadding(outlinePadding);

  return (
    <svg className={className}>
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
          />
        ))}
      </g>
    </svg>
  );
};
