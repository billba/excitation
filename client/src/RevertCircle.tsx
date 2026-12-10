import { createFluentIcon, type FluentIcon } from "@fluentui/react-icons";

const circle = "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z";
const undo = "M7.2 5.5a.5.5 0 0 0-1 0v2.94c0 .309.251.56.56.56H9.7a.5.5 0 0 0 0-1H8.075l1.684-1.461a2.2 2.2 0 0 1 2.887 3.322l-4.902 4.26a.5.5 0 0 0 .656.754l4.902-4.26a3.2 3.2 0 0 0-4.198-4.832L7.2 7.439V5.5Z";

export const RevertCircleRegular = createFluentIcon("RevertCircleRegular", "1em", [
  `${circle}M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z`,
  undo,
], { flipInRtl: true });

const FilledIcon = createFluentIcon("RevertCircleFilled", "1em", [
  circle + undo,
], { flipInRtl: true });

export const RevertCircleFilled: FluentIcon = (props) => (
  <FilledIcon {...props} fillRule="evenodd" />
);
