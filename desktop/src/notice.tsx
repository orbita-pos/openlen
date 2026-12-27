import type { ComponentType, KeyboardEventHandler, ReactNode, Ref } from "react";

/** What is said over a chat: who says it, what, and what can be done about it. The main thing to do goes last. */
export function Notice({ face: Face, title, busy = false, actions, below, inner, onKeyDown, children }: {
  readonly face: ComponentType<{ size: number }>;
  readonly title?: string;
  /** Something goes on elsewhere, and this waits for it. */
  readonly busy?: boolean;
  readonly actions?: ReactNode;
  /** Under all of it, inside. */
  readonly below?: ReactNode;
  readonly inner?: Ref<HTMLDivElement>;
  readonly onKeyDown?: KeyboardEventHandler;
  readonly children: ReactNode;
}) {
  return (
    <div className="notice" ref={inner} onKeyDown={onKeyDown}>
      <div className="notice-row">
        <span className="notice-face" aria-hidden><Face size={26} /></span>
        <div className="notice-says" role="status">
          {title && <strong>{title}</strong>}
          <span>{children}</span>
        </div>
        {(busy || actions) && (
          <div className="notice-do">
            {busy && <span className="nc-spin" aria-hidden />}
            {actions}
          </div>
        )}
      </div>
      {below}
    </div>
  );
}
