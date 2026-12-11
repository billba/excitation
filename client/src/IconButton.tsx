import type { MouseEventHandler } from "react";
import type { FluentIcon } from "@fluentui/react-icons";

interface Props {
  ariaLabel: string;
  className: string;
  disabled?: boolean;
  DefaultIcon: FluentIcon;
  HoverIcon: FluentIcon;
  MaskIcon?: FluentIcon;
  iconClassName?: string;
  onClick: MouseEventHandler<HTMLButtonElement> | undefined;
  onMouseDown?: MouseEventHandler<HTMLButtonElement>;
}

export const IconButton = ({
  ariaLabel,
  className,
  disabled,
  DefaultIcon,
  HoverIcon,
  MaskIcon,
  iconClassName = "",
  onClick,
  onMouseDown,
}: Props) => {
  const floating = MaskIcon ? "floating" : "";

  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      aria-label={ariaLabel}
      disabled={disabled}
      onMouseDown={onMouseDown}
      onClick={onClick}
    >
      <div className={`icon-container hoverable ${iconClassName}`}>
        {MaskIcon && <MaskIcon className="icon floating background" />}
        <DefaultIcon className={`icon default ${floating}`} />
        <HoverIcon className={`icon hover ${floating}`} />
      </div>
    </button>
  );
};
