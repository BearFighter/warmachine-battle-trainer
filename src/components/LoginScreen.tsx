import { useState } from 'react'
import { LOGIN_PASSWORD_SHA256, LOGIN_USERNAME_SHA256, sameHex, sha256Hex } from '../loginConfig'

/**
 * Browser-side login gate for the static GitHub Pages build.
 * Credentials are checked in the browser against SHA-256 hashes from
 * src/loginConfig.ts. This is a keep-out sign for casual visitors, not
 * server-grade security (see the note in loginConfig.ts).
 */
export default function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const [u, p] = await Promise.all([sha256Hex(username.trim()), sha256Hex(password)])
      if (sameHex(u, LOGIN_USERNAME_SHA256) && sameHex(p, LOGIN_PASSWORD_SHA256)) {
        onLogin()
      } else {
        setError('Those credentials are not recognised at this table.')
      }
    } catch {
      setError('The login check could not run in this browser.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-root">
      <form className="login-card paper" onSubmit={submit}>
        <div className="eyebrow">Warmachine MK4 · HexMachine</div>
        <h1>Present your colours</h1>
        <p className="muted">
          This table is behind a username and password. Enter yours to take a seat.
        </p>
        <label className="field">
          <span>Username</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && <p className="login-error">{error}</p>}
        <button className="login-btn" type="submit" disabled={busy || !username || !password}>
          {busy ? 'Checking…' : 'Take your seat'}
        </button>
        <p className="login-note muted">
          Static-site gate: credentials are verified in your browser against a hash
          (see <code>src/loginConfig.ts</code>). Closing the tab logs you out.
          Change the default credentials there before sharing this link.
        </p>
      </form>
    </div>
  )
}
