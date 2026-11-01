import { X } from "lucide-react";
import { useEffect } from "react";

import { dismissNotification, useNotificationStore, visibleNotification } from "../../features/notifications/notificationStore";
import { IconButton } from "../ui/IconButton";

const AUTO_DISMISS_MS = 5000;

/**
 * The floating pill at the top of the stage: the most severe message, and how many wait behind it.
 * It subscribes on its own, so raising a message never re-renders the map or the cards.
 */
export function NotificationPill() {
  const items = useNotificationStore((state) => state.items);
  const top = visibleNotification(items);

  // Counts from when a message shows: one waiting behind an urgent message must not expire unseen.
  useEffect(() => {
    if (!top || top.key !== undefined || top.level === "urgent") return;
    const timer = window.setTimeout(() => dismissNotification(top.id), AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [top]);

  if (!top) return null;
  return (
    <div className="notification-pill" role={top.level === "urgent" ? "alert" : "status"} data-level={top.level}>
      <span className="notification-dot" />
      <span className="notification-message" title={top.message}>
        {top.message}
      </span>
      {items.length > 1 && <span aria-label={`${items.length - 1} more waiting`}>+{items.length - 1}</span>}
      <IconButton label="Dismiss" onClick={() => dismissNotification(top.id)}>
        <X size={16} />
      </IconButton>
    </div>
  );
}
