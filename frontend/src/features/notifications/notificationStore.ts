// The operator's notifications: raise one from anywhere, inside or outside React, with notify().
// NotificationPill shows the most severe. A message with a key stays until clearNotification();
// one without goes by itself a few seconds after it shows, unless it is urgent.

import { create } from "zustand";

import { useDroneStore } from "../drones/droneStore";

/** Least to most severe. */
export const NOTIFICATION_LEVELS = ["neutral", "positive", "warning", "urgent"] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];

export interface Notification {
  id: number;
  level: NotificationLevel;
  message: string;
  key?: string;
}

interface NotifyOptions {
  level: NotificationLevel;
  message: string;
  /** Raising the same key again updates that message instead of adding another. */
  key?: string;
  /** Leave an urgent message out of the event log, because the gateway already logs its cause. */
  unlogged?: boolean;
}

/** Oldest first. */
export const useNotificationStore = create<{ items: Notification[] }>(() => ({ items: [] }));

let nextId = 1;

/**
 * Raises a message. An urgent one also goes to the event log, so dismissing it loses nothing.
 *
 * @param options - Level, message, the optional key, and whether to keep it out of the log.
 */
export function notify({ level, message, key, unlogged = false }: NotifyOptions): void {
  const { items } = useNotificationStore.getState();
  const current = key === undefined ? undefined : items.find((item) => item.key === key);
  if (current?.level === level && current.message === message) return;
  const id = nextId++;
  useNotificationStore.setState({ items: [...items.filter((item) => item !== current), { id, level, message, ...(key === undefined ? {} : { key }) }] });
  if (level === "urgent" && !unlogged) {
    useDroneStore.getState().ingestMessage({
      type: "drone_event",
      data: { id: `notification-${id}`, drone_id: "", timestamp: new Date().toISOString(), severity: "error", source: "paddock", message }
    });
  }
}

/**
 * Takes down a keyed message because its cause went away. Costs nothing when none is up, so
 * telemetry can call it freely.
 *
 * @param key - The key it was raised with.
 */
export function clearNotification(key: string): void {
  const { items } = useNotificationStore.getState();
  if (items.some((item) => item.key === key)) useNotificationStore.setState({ items: items.filter((item) => item.key !== key) });
}

/**
 * Takes down one message, by the operator or its timeout.
 *
 * @param id - The message's id.
 */
export function dismissNotification(id: number): void {
  const { items } = useNotificationStore.getState();
  if (items.some((item) => item.id === id)) useNotificationStore.setState({ items: items.filter((item) => item.id !== id) });
}

/**
 * The message to show: the most severe, the newest within a level.
 *
 * @param items - Messages, oldest first.
 * @returns The message, or `null` when there are none.
 */
export function visibleNotification(items: Notification[]): Notification | null {
  const severity = (item: Notification) => NOTIFICATION_LEVELS.indexOf(item.level);
  return items.reduce<Notification | null>((top, item) => (top === null || severity(item) >= severity(top) ? item : top), null);
}
