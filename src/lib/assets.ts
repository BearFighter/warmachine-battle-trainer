/**
 * Resolve a file in public/ against the deployment base path, so the app
 * works both at the dev root and under a GitHub Pages project subpath.
 */
export function asset(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`
}
