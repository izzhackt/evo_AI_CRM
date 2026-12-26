import type { ComponentProps } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

import { FIELD_BOX } from "./lead-field-styles";

/**
 * Выбор в строке карточки. Мышью стрелка видна только при наведении и фокусе; на сенсорном экране — всегда (наведения
 * там нет).
 */
export function LeadSelect({ wrapperClassName, className, ...props }: ComponentProps<"select"> & { wrapperClassName?: string }) {
  return (
    <div className={cn("min-w-0 pointer-fine:[&:not(:hover):not(:focus-within)_svg]:invisible [&_svg]:right-1.5 [&_svg]:size-3.5", wrapperClassName)}>
      <NativeSelect className={cn(FIELD_BOX, "h-8 pr-6", className)} {...props} />
    </div>
  );
}
