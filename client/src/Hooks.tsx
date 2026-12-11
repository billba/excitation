import { FluentIcon } from "@fluentui/react-icons";

interface Props {
  DefaultIcon: FluentIcon;
  HoverIcon: FluentIcon;
  MaskIcon?: FluentIcon;
  classes: string;
  onClick: ((event: React.MouseEvent) => void) | undefined;
}

export const HoverableIcon = ({
  DefaultIcon,
  HoverIcon,
  MaskIcon,
  classes,
  onClick,
}: Props) => {
  const floating = MaskIcon ? "floating" : "";
  return (
    <div
      className={`icon-container hoverable ${classes}`}
      onMouseDown={onClick}
    >
      {MaskIcon && <MaskIcon className="icon floating background" />}
      <DefaultIcon className={`icon default ${floating}`} />
      <HoverIcon className={`icon hover ${floating}`} />
    </div>
  );
};
