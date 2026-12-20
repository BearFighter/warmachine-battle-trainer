/**
 * Login gate credentials (SHA-256 hashes, hex).
 *
 * GitHub Pages is static hosting with no server-side auth, so this gate is
 * browser-side only: it stops casual visitors, but anyone who reads the page
 * source can see the hashes and brute-force a weak password offline. Treat it
 * as a "keep out" sign, not a vault. Use a password you would not mind being
 * guessable, and change these defaults before sharing the link widely.
 *
 * To change credentials: replace the hashes below with
 *   SHA-256(username) and SHA-256(password)
 * e.g.  node -e "console.log(require('crypto').createHash('sha256').update('my-password').digest('hex'))"
 *
 * Default (change me): username `warmachine`, password `ironkingdoms`.
 */
export const LOGIN_USERNAME_SHA256 = '29599995d2c6257aae482d29df96d104117fdfd0ff1e9a7de97a55a9f55f0a88'
export const LOGIN_PASSWORD_SHA256 = '1c029b330bb382e8db2e52cde262c84132f2db0be9a7cae45cd783b9866f8591'

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time-ish compare for hex digests (both sides are fixed-length hashes). */
export function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
