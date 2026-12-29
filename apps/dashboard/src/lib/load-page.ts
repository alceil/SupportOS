/**
 * Navigates with a full page load. Used whenever the signed-in person changes, because
 * the client router keeps pages it has already rendered, including the last person's.
 */
export function loadPage(path: string): void {
  window.location.assign(path);
}
