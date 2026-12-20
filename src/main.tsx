import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/oswald/400.css'
import '@fontsource/oswald/500.css'
import '@fontsource/eb-garamond/400.css'
import '@fontsource/eb-garamond/400-italic.css'
import '@fontsource/eb-garamond/600.css'
import '@fontsource/grenze-gotisch/700.css'
import '@fontsource/grenze-gotisch/900.css'
import '@fontsource/im-fell-english/400.css'
import '@fontsource/im-fell-english/400-italic.css'
import '@fontsource/special-elite/400.css'
import './index.css'
import LoginScreen from './components/LoginScreen'
import BattleScreen from './battle/BattleScreen'

const AUTH_KEY = 'warmachine-battle-trainer-auth'

function App() {
  const [authed, setAuthed] = useState(() => sessionStorage.getItem(AUTH_KEY) === '1')
  if (!authed) {
    return (
      <LoginScreen
        onLogin={() => {
          sessionStorage.setItem(AUTH_KEY, '1')
          setAuthed(true)
        }}
      />
    )
  }
  return <BattleScreen />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
