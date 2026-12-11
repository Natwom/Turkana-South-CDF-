import { Routes, Route, Navigate } from 'react-router-dom'
import PublicLayout from './layouts/PublicLayout'
import Landing from './pages/Landing'
import Status from './pages/Status'
import Confirmation from './pages/Confirmation'

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        {/* Applications closed 10 December 2026 — send these back to the home page */}
        <Route path="/apply" element={<Navigate to="/" replace />} />
        <Route path="/continue" element={<Navigate to="/" replace />} />
        <Route path="/status" element={<Status />} />
        <Route path="/confirmation" element={<Confirmation />} />
      </Route>
    </Routes>
  )
}