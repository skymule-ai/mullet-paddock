// The app has two pages, so it needs no router: the URL hash picks the page, and links, the back
// button and deep links all work natively.

export const PAGES = ["fly", "plan"] as const;
export type Page = (typeof PAGES)[number];

export const ROUTES: Record<Page, string> = { fly: "#/", plan: "#/mission-builder" };

/**
 * The page a URL hash shows.
 *
 * @param hash - `window.location.hash`.
 * @returns The page; anything unknown opens Fly.
 */
export function pageFromHash(hash: string): Page {
  return hash === ROUTES.plan ? "plan" : "fly";
}
