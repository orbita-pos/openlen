/**
 * What the window of Len Desktop and OpenLen agree on in «Len, your pages»: the routes it asks, what it sends and what
 * it understands. Both are built from this same file, so an app that carries a lower number than the server's is too
 * old, and says so (`desktop/src/len-start.tsx`).
 *
 * Raise it only when a change here breaks the apps already installed, and once the version that carries the new number
 * is out: before that, everybody would be told to look for one that isn't there.
 */
export const DESKTOP_CONTRACT = 1;
