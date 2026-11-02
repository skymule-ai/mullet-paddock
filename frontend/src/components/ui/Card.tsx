import type { ReactNode } from "react";

interface CardProps {
  /** The visible heading; it also names the region unless `label` says otherwise. */
  title?: string;
  label?: string;
  className?: string;
  children: ReactNode;
}

/**
 * A floating panel over the map.
 */
export function Card({ title, label, className = "", children }: CardProps) {
  return (
    <section className={`card ${className}`} aria-label={label ?? title}>
      {title && <h2 className="card-title">{title}</h2>}
      {children}
    </section>
  );
}
