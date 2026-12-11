import { Routes, Route, Navigate } from 'react-router-dom'
import PublicLayout from './layouts/PublicLayout'
import Landing from './pages/Landing'
import Apply from './pages/Apply'
import ContinueApp from './pages/ContinueApp'
import Status from './pages/Status'
import Confirmation from './pages/Confirmation'
import { isClosed } from './config/deadline'

// After the deadline, /apply and /continue send people back to the home page
function OpenOnly({ children }) {
  return isClosed() ? <Navigate to="/" replace /> : children
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        <Route path="/apply" element={<OpenOnly><Apply /></OpenOnly>} />
        <Route path="/continue" element={<OpenOnly><ContinueApp /></OpenOnly>} />
        <Route path="/status" element={<Status />} />
        <Route path="/confirmation" element={<Confirmation />} />
      </Route>
    </Routes>
  )
}