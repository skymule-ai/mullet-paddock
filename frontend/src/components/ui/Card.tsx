import type { ReactNode } from "react";

interface CardProps {
  /** The visible heading; it also names the region unless `label` says otherwise. */
  title?: string;
  label?: string;
  className?: string;
  /** A button beside the title. */
  action?: ReactNode;
  children: ReactNode;
}

/**
 * A floating panel over the map.
 */
export function Card({ title, label, className = "", action, children }: CardProps) {
  return (
    <section className={`card ${className}`} aria-label={label ?? title}>
      {title && (
        <div className="card-header">
          <h2 className="card-title">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
