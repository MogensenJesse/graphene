import type { InputHTMLAttributes } from "react";

interface SwitchProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "type" | "role" | "checked"
  > {
  checked: boolean;
}

/** An on/off switch for a setting that takes effect at once, drawn in CSS (see _Switch.scss). It is a real input: wrap it in a label and the label, the row and the keyboard work as usual. */
function Switch({ checked, className, ...rest }: SwitchProps) {
  return (
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      aria-checked={checked}
      className={`switch${className ? ` ${className}` : ""}`}
      {...rest}
    />
  );
}

export default Switch;
