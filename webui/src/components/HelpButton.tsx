import type { ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Link } from "react-router-dom";

export function HelpButton({
  children = "?",
  className = "pl-help-button"
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Tooltip.Provider delayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <Link
            aria-label="打开系统手册"
            className={className}
            title="系统手册（新标签页）"
            to="/help" target="_blank" rel="noopener noreferrer" aria-description="在新标签页打开"
          >
            {children}
          </Link>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="pl-tooltip-content" side="right" sideOffset={8}>
            系统手册
            <Tooltip.Arrow className="pl-tooltip-arrow" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
