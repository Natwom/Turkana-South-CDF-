import { useState } from 'react'
import api from '../services/api'

// Turns any axios error into a readable message (handles Blob error bodies too)
async function extractError(err) {
  // Server responded with an error
  if (err.response) {
    const status = err.response.status
    let data = err.response.data

    // With responseType: 'blob', error bodies also arrive as a Blob
    if (data instanceof Blob) {
      const text = await data.text()
      try { data = JSON.parse(text) } catch { data = text }
    }

    let detail = ''
    if (typeof data === 'string') {
      detail = data
    } else if (data?.detail) {
      // FastAPI: detail is a string, or a list of validation errors
      detail = Array.isArray(data.detail)
        ? data.detail.map(d => `${(d.loc || []).join('.')}: ${d.msg}`).join('\n')
        : typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
    } else if (data) {
      detail = JSON.stringify(data)
    }

    const hints = {
      401: 'You are not logged in or your session expired. Log in again.',
      403: 'Your account does not have permission to do this.',
      404: 'Endpoint not found. Check the URL and the route order in admin.py.',
      422: 'The server rejected the request data.',
      429: 'Too many requests (limit is 10 exports per hour). Wait and try again.',
      500: 'Server error. Check the backend terminal for the traceback.',
    }
    return `Error ${status}${hints[status] ? ' - ' + hints[status] : ''}${detail ? '\n' + detail : ''}`
  }

  // Request timed out
  if (err.code === 'ECONNABORTED') {
    return 'The request timed out. The server is taking too long to build the file.'
  }

  // Request was sent but no response (backend down, CORS, wrong baseURL)
  if (err.request) {
    return 'No response from the server. Is the backend running? Check the API baseURL and CORS settings.'
  }

  return err.message || 'Unknown error'
}

// Escape a value for CSV (handles commas, quotes, newlines)
const csvCell = v => {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export default function Reports() {
  const [status, setStatus] = useState(null)   // { type: 'success' | 'error', text }
  const [busy, setBusy] = useState('')         // which action is running

  const showError = async (label, err) => {
    const msg = await extractError(err)
    console.error(`${label} failed:`, err)
    setStatus({ type: 'error', text: `${label} failed.\n${msg}` })
  }

  const saveBlob = (blob, name) => {
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = href
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(href)
  }

  const download = async (key, url, name) => {
    setStatus(null)
    setBusy(key)
    try {
      const r = await api.get(url, { responseType: 'blob', timeout: 120000 })
      // Some servers return 200 with an error page/JSON instead of a file
      const type = r.headers?.['content-type'] || ''
      if (type.includes('application/json') || type.includes('text/html')) {
        const text = await r.data.text()
        throw new Error(`Server did not return a file: ${text.slice(0, 300)}`)
      }
      saveBlob(new Blob([r.data]), name)
      setStatus({ type: 'success', text: `Downloaded ${name}` })
    } catch (err) {
      await showError('Export', err)
    } finally {
      setBusy('')
    }
  }

  const importAllocations = async e => {
    const input = e.target
    const file = input.files?.[0]
    if (!file) return
    setStatus(null)
    setBusy('import')
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api.post('/admin/import/allocations', fd, { timeout: 120000 })
      if (r.data.ok) {
        const note = r.data.errors?.length
          ? `\nSkipped:\n${r.data.errors.join('\n')}`
          : ''
        setStatus({
          type: r.data.errors?.length ? 'error' : 'success',
          text: `Imported ${r.data.imported} allocation(s).${note}`,
        })
      } else {
        setStatus({
          type: 'error',
          text: `Import had errors:\n${(r.data.errors || []).join('\n')}`,
        })
      }
    } catch (err) {
      await showError('Import', err)
    } finally {
      setBusy('')
      input.value = ''   // allows re-selecting the same file
    }
  }

  const downloadAuditLog = async () => {
    setStatus(null)
    setBusy('audit')
    try {
      const r = await api.get('/admin/audit-logs', { params: { size: 200 } })
      const header = ['Time', 'User', 'Action', 'Record', 'Detail', 'IP']
      const rows = r.data.items.map(l =>
        [l.at, l.user, l.action, l.record, l.detail, l.ip].map(csvCell).join(',')
      )
      const csv = [header.join(','), ...rows].join('\n')
      saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'audit_log.csv')
      setStatus({ type: 'success', text: 'Downloaded audit_log.csv (latest 200 entries)' })
    } catch (err) {
      await showError('Audit log download', err)
    } finally {
      setBusy('')
    }
  }

  const isBusy = key => busy === key

  return (
    <div className="space-y-6 max-w-3xl">
      <h2 className="text-2xl font-bold text-brand">Excel & Reports</h2>

      {status && (
        <div
          role="alert"
          className={`rounded-lg border p-3 text-sm whitespace-pre-wrap flex justify-between gap-3 ${
            status.type === 'error'
              ? 'bg-red-50 border-red-300 text-red-800'
              : 'bg-green-50 border-green-300 text-green-800'
          }`}
        >
          <span>{status.text}</span>
          <button onClick={() => setStatus(null)} className="font-bold" aria-label="Dismiss">×</button>
        </div>
      )}

      <div className="card space-y-3">
        <h3 className="font-bold">Exports</h3>
        <div className="flex flex-wrap gap-3">
          <button
            className="btn-primary"
            disabled={!!busy}
            onClick={() => download('apps', '/admin/export/applications', 'Turkana_South_Bursary_Applications.xlsx')}
          >
            {isBusy('apps') ? 'Exporting... (may take a few seconds)' : 'Export All Applications'}
          </button>
          <button
            className="btn-primary"
            disabled={!!busy}
            onClick={() => download('alloc', '/admin/export/allocations', 'Turkana_South_Bursary_Allocations.xlsx')}
          >
            {isBusy('alloc') ? 'Exporting...' : 'Export Allocation Report'}
          </button>
          <button
            className="btn-outline"
            disabled={!!busy}
            onClick={() => download('tpl', '/admin/export/template', 'Allocation_Template.xlsx')}
          >
            {isBusy('tpl') ? 'Generating...' : 'Generate Excel Template'}
          </button>
        </div>
      </div>

      <div className="card space-y-3">
        <h3 className="font-bold">Import Allocations (Excel)</h3>
        <p className="text-sm text-gray-600">
          Upload a completed template. Columns are validated, duplicates detected, and every import is audit-logged.
        </p>
        <input
          type="file"
          accept=".xlsx"
          className="text-sm"
          disabled={!!busy}
          onChange={importAllocations}
        />
        {isBusy('import') && <p className="text-sm text-gray-500">Importing...</p>}
      </div>

      <div className="card space-y-3">
        <h3 className="font-bold">Audit Log</h3>
        <button className="btn-outline" disabled={!!busy} onClick={downloadAuditLog}>
          {isBusy('audit') ? 'Preparing...' : 'Download Audit Log (CSV)'}
        </button>
      </div>
    </div>
  )
}