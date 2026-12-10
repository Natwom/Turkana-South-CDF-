import { useEffect, useState, useRef, useMemo } from 'react'
import { Link } from 'react-router-dom'
import api, { downloadFile } from '../services/api'
import { useAuth } from '../context/AuthContext'
import { statusLabel } from '../utils/statusLabel'
import {
  VERIFICATION_CHECKLIST, MIN_CHECKS, BULK_VERIFIABLE_STATUSES, BULK_VERIFY_ROLES,
  BULK_BATCH_SIZE, BULK_TYPE_CONFIRM_ABOVE,
} from '../utils/verification'

const STATUS_COLORS = {
  'Draft': 'bg-gray-200 text-gray-700', 'Submitted': 'bg-blue-100 text-blue-700',
  'Awaiting Physical Verification': 'bg-indigo-100 text-indigo-700',
  'Signed Form Uploaded': 'bg-purple-100 text-purple-700',
  'Under Admin Review': 'bg-cyan-100 text-cyan-700',
  'Correction Required': 'bg-amber-100 text-amber-800', 'Verified': 'bg-teal-100 text-teal-700',
  'Approved': 'bg-green-100 text-green-700', 'Rejected': 'bg-red-100 text-red-700',
  'Amount Allocated': 'bg-green-200 text-green-900',
  'Disbursed': 'bg-green-500 text-white'
}

const COLUMNS = [
  { key: 'application_number', label: 'App Number', type: 'text', get: a => a.application_number },
  { key: 'full_name', label: 'Student', type: 'text', get: a => a.applicant?.full_name || '' },
  { key: 'institution', label: 'Institution', type: 'text', get: a => a.applicant?.institution || '' },
  { key: 'ward', label: 'Ward', type: 'list', get: a => a.applicant?.ward || '' },
  { key: 'amount_requested', label: 'Requested (KSh)', type: 'numeric', get: a => Number(a.amount_requested || 0) },
  { key: 'status', label: 'Status', type: 'list', get: a => a.status || '' },
  { key: 'date', label: 'Date', type: 'text', get: a => a.created_at?.slice(0, 10) || '' },
]

const PAGE_SIZE = 25
const FETCH_PER_PAGE = 1000  // must be <= the backend's max page size (le=1000 in admin.py)
const FROZEN_COL_WIDTH = 130 // px — frozen "App Number" column
const CHECK_COL_WIDTH = 44   // px — frozen checkbox column

const apiError = (e, fallback) => {
  const d = e.response?.data?.detail
  return (Array.isArray(d) ? d.map(x => x.msg).join('; ') : d) || fallback
}

function ColumnFilterButton({ col, values, active, onChange }) {
  const [open, setOpen] = useState(false)
  const [textVal, setTextVal] = useState(active.text || '')
  const [checkedVals, setCheckedVals] = useState(active.list || new Set(values))
  const ref = useRef(null)

  useEffect(() => {
    const onClickOutside = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  useEffect(() => { setCheckedVals(active.list || new Set(values)) }, [values.join('|')])

  const isFiltered = col.type === 'list'
    ? checkedVals.size !== values.length
    : !!textVal

  const apply = () => {
    if (col.type === 'list') onChange(col.key, { list: checkedVals })
    else onChange(col.key, { text: textVal })
    setOpen(false)
  }
  const clear = () => {
    if (col.type === 'list') { setCheckedVals(new Set(values)); onChange(col.key, null) }
    else { setTextVal(''); onChange(col.key, null) }
    setOpen(false)
  }

  return (
    <span className="relative inline-block ml-1" ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        className={`text-xs px-1 rounded ${isFiltered ? 'text-brand font-bold' : 'text-gray-400'} hover:bg-gray-200`}
        title="Filter"
      >▾</button>
      {open && (
        <div className="absolute z-30 top-6 left-0 bg-white border border-gray-300 rounded-lg shadow-xl w-56 p-3 text-xs">
          {col.type === 'list' ? (
            <>
              <div className="flex justify-between mb-2">
                <button className="text-brand font-semibold" onClick={() => setCheckedVals(new Set(values))}>Select All</button>
                <button className="text-gray-500" onClick={() => setCheckedVals(new Set())}>Clear</button>
              </div>
              <div className="max-h-48 overflow-y-auto space-y-1 border-t border-b py-2">
                {values.map(v => (
                  <label key={v} className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={checkedVals.has(v)}
                      onChange={e => {
                        const next = new Set(checkedVals)
                        e.target.checked ? next.add(v) : next.delete(v)
                        setCheckedVals(next)
                      }} />
                    <span className="truncate">{(col.key === 'status' ? statusLabel(v) : v) || '(blank)'}</span>
                  </label>
                ))}
              </div>
            </>
          ) : (
            <input
              autoFocus
              className="input !py-1.5 !text-xs"
              placeholder={`Search ${col.label}…`}
              value={textVal}
              onChange={e => setTextVal(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && apply()}
            />
          )}
          <div className="flex justify-between mt-3 pt-2 border-t">
            <button className="text-gray-500" onClick={clear}>Clear filter</button>
            <button className="text-brand font-semibold" onClick={apply}>Apply</button>
          </div>
        </div>
      )}
    </span>
  )
}

function BulkVerifyModal({ items, busy, progress, onCancel, onConfirm }) {
  const [checks, setChecks] = useState([])
  const [text, setText] = useState('')

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !busy) onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const eligible = items.filter(a => BULK_VERIFIABLE_STATUSES.includes(a.status))
  const notEligible = items.filter(a => !BULK_VERIFIABLE_STATUSES.includes(a.status))
  const skippedByStatus = {}
  notEligible.forEach(a => { skippedByStatus[a.status] = (skippedByStatus[a.status] || 0) + 1 })

  const preview = eligible.slice(0, 5)
  const needsTyping = eligible.length > BULK_TYPE_CONFIRM_ABOVE
  const canConfirm =
    !busy && eligible.length > 0 && checks.length >= MIN_CHECKS &&
    (!needsTyping || text.trim() === 'VERIFY')

  const toggleCheck = c =>
    setChecks(prev => (prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div>
          <h3 className="text-lg font-bold text-brand">
            Verify {eligible.length} application{eligible.length === 1 ? '' : 's'}?
          </h3>
          <p className="text-sm text-gray-600 mt-1">
            Each application will be marked <strong>Verified</strong> with the checklist below,
            and the student will be notified. Only confirm if these applications have actually been reviewed.
          </p>
        </div>

        {eligible.length > 0 ? (
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs space-y-1">
            {preview.map(a => (
              <div key={a.id} className="flex justify-between gap-3">
                <span className="font-mono">{a.application_number}</span>
                <span className="text-gray-600 truncate">{a.applicant?.full_name || '—'}</span>
              </div>
            ))}
            {eligible.length > preview.length && (
              <p className="text-gray-500 pt-1">…and {eligible.length - preview.length} more</p>
            )}
          </div>
        ) : (
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-xs text-amber-800">
            None of the selected applications are ready for verification.
          </div>
        )}

        {notEligible.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-xs text-amber-800">
            <strong>{notEligible.length}</strong> selected application{notEligible.length === 1 ? '' : 's'} will be
            skipped because {notEligible.length === 1 ? 'it is' : 'they are'} not ready for verification:
            <ul className="list-disc list-inside mt-1">
              {Object.entries(skippedByStatus).map(([s, n]) => (
                <li key={s}>{n} × {statusLabel(s)}</li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <p className="font-semibold text-sm mb-1">
            Verification checklist <span className="font-normal text-gray-500">(tick at least {MIN_CHECKS})</span>
          </p>
          {VERIFICATION_CHECKLIST.map(c => (
            <label key={c} className="flex items-center gap-2 text-sm py-0.5">
              <input type="checkbox" checked={checks.includes(c)} onChange={() => toggleCheck(c)} disabled={busy} />
              {c}
            </label>
          ))}
        </div>

        {needsTyping && (
          <div>
            <label className="label">Type <strong>VERIFY</strong> to confirm {eligible.length} applications</label>
            <input
              className="input"
              value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && canConfirm && onConfirm(checks)}
              placeholder="VERIFY"
              disabled={busy}
            />
          </div>
        )}

        {busy && progress && (
          <p className="text-sm text-gray-600">
            Verifying… {progress.done} of {progress.total} done. Please keep this page open.
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button className="btn-outline" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn-primary disabled:opacity-50" onClick={() => onConfirm(checks)} disabled={!canConfirm}>
            {busy ? 'Verifying…' : `Verify ${eligible.length} application${eligible.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  )
}

function BulkDeleteModal({ items, busy, onCancel, onConfirm }) {
  const [text, setText] = useState('')

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !busy) onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const preview = items.slice(0, 5)
  const withAllocation = items.filter(a => a.allocation)
  const allocatedTotal = withAllocation.reduce((s, a) => s + Number(a.allocation.amount || 0), 0)
  const canConfirm = text.trim() === 'DELETE' && !busy

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
        <div>
          <h3 className="text-lg font-bold text-red-700">
            Delete {items.length} application{items.length === 1 ? '' : 's'}?
          </h3>
          <p className="text-sm text-gray-600 mt-1">
            You are about to <strong>permanently delete</strong> the applications below, including
            their uploaded documents, family details, status history and allocation records.
            <strong> This cannot be undone.</strong>
          </p>
        </div>

        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs space-y-1 max-h-40 overflow-y-auto">
          {preview.map(a => (
            <div key={a.id} className="flex justify-between gap-3">
              <span className="font-mono">{a.application_number}</span>
              <span className="text-gray-600 truncate">{a.applicant?.full_name || '—'}</span>
            </div>
          ))}
          {items.length > preview.length && (
            <p className="text-gray-500 pt-1">…and {items.length - preview.length} more</p>
          )}
        </div>

        {withAllocation.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-xs text-amber-800">
            <strong>Warning:</strong> {withAllocation.length} of these application(s) already have funds
            allocated (KSh {allocatedTotal.toLocaleString()} in total). Deleting them removes those
            allocations from your funding totals.
          </div>
        )}

        <div>
          <label className="label">Type <strong>DELETE</strong> to confirm</label>
          <input
            className="input"
            autoFocus
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && canConfirm && onConfirm()}
            placeholder="DELETE"
            disabled={busy}
          />
        </div>

        <div className="flex justify-end gap-2">
          <button className="btn-outline" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn-primary !bg-red-600 disabled:opacity-50" onClick={onConfirm} disabled={!canConfirm}>
            {busy ? 'Deleting…' : `Delete ${items.length} application${items.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  )
}

function Skeleton() {
  // Render's free tier sleeps when idle; after a few seconds, tell the user why it's slow.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 6000)
    return () => clearTimeout(t)
  }, [])

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center justify-center py-10">
        <div className="w-10 h-10 border-4 border-brand/20 border-t-brand rounded-full animate-spin mb-4" />
        <p className="text-gray-600 font-medium">Loading applications…</p>
        <p className="text-xs text-gray-400 mt-1">
          {slow
            ? 'The server is waking up after being idle — this can take up to a minute the first time.'
            : 'Fetching the latest data from the server'}
        </p>
      </div>
      <div className="animate-pulse space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-20 bg-gray-200 rounded-xl" />)}
        </div>
        <div className="h-96 bg-gray-200 rounded-2xl" />
      </div>
    </div>
  )
}

export default function Applications() {
  const { user } = useAuth()
  const isSuper = user?.role === 'SUPER_ADMIN'
  const canVerify = BULK_VERIFY_ROLES.includes(user?.role)
  const canSelect = isSuper || canVerify

  const [allItems, setAllItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [colFilters, setColFilters] = useState({})
  const [quickSearch, setQuickSearch] = useState('')
  const [sortKey, setSortKey] = useState('date')
  const [sortDir, setSortDir] = useState('desc')
  const [page, setPage] = useState(1)

  const [selected, setSelected] = useState(new Set())

  // bulk delete
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [result, setResult] = useState(null)

  // bulk verify
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyProgress, setVerifyProgress] = useState(null)
  const [verifyResult, setVerifyResult] = useState(null)

  // Loads every application using the COMPACT list format (only the fields the table needs).
  // With up to FETCH_PER_PAGE rows per request this is normally a single request.
  const load = async () => {
    setLoading(true)
    setLoadError('')
    try {
      let items = []
      let pageNo = 1
      let total = 0
      do {
        const { data } = await api.get('/admin/applications', {
          params: { size: FETCH_PER_PAGE, page: pageNo, compact: true },
        })
        const batch = data.items || []
        items = items.concat(batch)
        total = data.total || 0
        if (batch.length === 0) break
        pageNo += 1
      } while (items.length < total && pageNo <= 100)
      setAllItems(items)
    } catch (e) {
      setLoadError(apiError(e, e.message || 'Failed to load applications.'))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  // Computed ONCE per data change (previously recomputed for every column on every render).
  const columnValues = useMemo(() => {
    const out = {}
    for (const col of COLUMNS) {
      out[col.key] = [...new Set(allItems.map(col.get))].sort()
    }
    return out
  }, [allItems])

  const setColFilter = (key, value) => {
    setColFilters(prev => {
      const next = { ...prev }
      if (value === null) delete next[key]
      else next[key] = value
      return next
    })
    setPage(1)
  }

  const summary = useMemo(() => {
    const total = allItems.length
    const totalRequested = allItems.reduce((s, a) => s + Number(a.amount_requested || 0), 0)
    const needsReview = allItems.filter(a =>
      ['Submitted', 'Awaiting Physical Verification', 'Signed Form Uploaded', 'Under Admin Review'].includes(a.status)
    ).length
    const approved = allItems.filter(a =>
      ['Approved', 'Amount Allocated', 'Disbursed'].includes(a.status)
    ).length
    return { total, totalRequested, needsReview, approved }
  }, [allItems])

  const filtered = useMemo(() => allItems.filter(a => {
    for (const col of COLUMNS) {
      const f = colFilters[col.key]
      if (!f) continue
      const v = col.get(a)
      if (col.type === 'list') {
        if (f.list && !f.list.has(v)) return false
      } else {
        if (f.text && !String(v).toLowerCase().includes(f.text.toLowerCase())) return false
      }
    }
    if (quickSearch) {
      const haystack = [
        a.application_number, a.applicant?.full_name, a.applicant?.institution,
        a.applicant?.reg_number, a.applicant?.id_number, a.applicant?.ward
      ].join(' ').toLowerCase()
      if (!haystack.includes(quickSearch.toLowerCase())) return false
    }
    return true
  }), [allItems, colFilters, quickSearch])

  const sorted = useMemo(() => {
    const sortCol = COLUMNS.find(c => c.key === sortKey)
    return [...filtered].sort((a, b) => {
      const va = sortCol.get(a), vb = sortCol.get(b)
      const cmp = sortCol.type === 'numeric' ? va - vb : String(va).localeCompare(String(vb))
      return sortDir === 'asc' ? cmp : -cmp
    })
  }, [filtered, sortKey, sortDir])

  // Keep the selection safe: only rows that are still loaded AND visible under the
  // current filters can stay selected, so nothing hidden can be acted on by accident.
  useEffect(() => {
    setSelected(prev => {
      if (prev.size === 0) return prev
      const visible = new Set(filtered.map(a => a.id))
      const next = new Set([...prev].filter(id => visible.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [filtered])

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const pageItems = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const pageIds = pageItems.map(a => a.id)
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selected.has(id))
  const somePageSelected = pageIds.some(id => selected.has(id))

  const togglePage = () => {
    setSelected(prev => {
      const next = new Set(prev)
      if (allPageSelected) pageIds.forEach(id => next.delete(id))
      else pageIds.forEach(id => next.add(id))
      return next
    })
  }
  const toggleOne = id => {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }
  const selectAllFiltered = () => setSelected(new Set(sorted.map(a => a.id)))

  const selectedItems = allItems.filter(a => selected.has(a.id))
  const verifiableSelected = selectedItems.filter(a => BULK_VERIFIABLE_STATUSES.includes(a.status))

  const runBulkDelete = async () => {
    setDeleting(true)
    try {
      const { data } = await api.post('/admin/applications/bulk-delete', { ids: [...selected] })
      setResult({ deleted: data.deleted, failed: data.failed || [] })
      setSelected(new Set())
      setConfirmOpen(false)
      load()
    } catch (e) {
      setResult({ deleted: 0, failed: [], error: apiError(e, 'Bulk delete failed.') })
      setConfirmOpen(false)
    } finally {
      setDeleting(false)
    }
  }

  // Sends the eligible applications to the server in batches of BULK_BATCH_SIZE.
  // Each batch is its own all-or-nothing transaction on the server.
  const runBulkVerify = async (checklist) => {
    const eligible = selectedItems.filter(a => BULK_VERIFIABLE_STATUSES.includes(a.status))
    const skippedClient = selectedItems.length - eligible.length
    setVerifying(true)
    setVerifyProgress({ done: 0, total: eligible.length })

    let verified = 0
    let skipped = []
    let error = ''
    for (let i = 0; i < eligible.length; i += BULK_BATCH_SIZE) {
      const ids = eligible.slice(i, i + BULK_BATCH_SIZE).map(a => a.id)
      try {
        const { data } = await api.post('/admin/applications/bulk-verify', { ids, checklist })
        verified += data.verified || 0
        skipped = skipped.concat(data.skipped || [])
        setVerifyProgress({ done: Math.min(i + BULK_BATCH_SIZE, eligible.length), total: eligible.length })
      } catch (e) {
        error = apiError(e, 'Bulk verification failed.')
        break
      }
    }

    setVerifyResult({ verified, skipped, skippedClient, error })
    if (!error) setSelected(new Set())
    setVerifyOpen(false)
    setVerifying(false)
    setVerifyProgress(null)
    load()
  }

  const toggleSort = key => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
    setPage(1)
  }

  const clearAllFilters = () => { setColFilters({}); setQuickSearch(''); setPage(1) }
  const activeFilterCount = Object.keys(colFilters).length + (quickSearch ? 1 : 0)

  const frozenLeft = canSelect ? CHECK_COL_WIDTH : 0

  if (loading && allItems.length === 0) return <Skeleton />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-bold text-brand">Applications</h2>
        <div className="flex gap-2">
          <button className="btn-outline !py-1.5 !px-4 text-sm" onClick={load}>
            Refresh
          </button>
          <button
            className="btn-outline !py-1.5 !px-4 text-sm"
            onClick={() => downloadFile('/admin/export/applications', 'Turkana_South_Bursary_Applications.xlsx')}
          >
            Export to Excel
          </button>
        </div>
      </div>

      {/* Load error */}
      {loadError && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 flex justify-between gap-4">
          <span><strong>Could not load applications:</strong> {loadError}</span>
          <button className="underline shrink-0" onClick={load}>Retry</button>
        </div>
      )}

      {/* Result of the last bulk verify */}
      {verifyResult && (
        <div className={`rounded-xl border px-4 py-3 text-sm flex items-start justify-between gap-4 ${
          verifyResult.error || verifyResult.skipped.length > 0 || verifyResult.skippedClient > 0
            ? 'bg-amber-50 border-amber-300 text-amber-900'
            : 'bg-green-50 border-green-300 text-green-800'
        }`}>
          <div className="space-y-1">
            <p>
              <strong>{verifyResult.verified}</strong> application{verifyResult.verified === 1 ? '' : 's'} verified
              {(verifyResult.skipped.length + verifyResult.skippedClient) > 0 && (
                <>, <strong>{verifyResult.skipped.length + verifyResult.skippedClient}</strong> skipped</>
              )}.
            </p>
            {verifyResult.error && (
              <p><strong>Stopped early:</strong> {verifyResult.error} Applications not yet verified are still selected, so you can retry.</p>
            )}
            {verifyResult.skippedClient > 0 && (
              <p className="text-xs">{verifyResult.skippedClient} were not in a verifiable status.</p>
            )}
            {verifyResult.skipped.length > 0 && (
              <ul className="list-disc list-inside text-xs">
                {verifyResult.skipped.slice(0, 20).map((f, i) => (
                  <li key={i}>{f.application_number || `ID ${f.id}`}: {f.reason}</li>
                ))}
                {verifyResult.skipped.length > 20 && <li>…and {verifyResult.skipped.length - 20} more</li>}
              </ul>
            )}
          </div>
          <button className="text-xs underline shrink-0" onClick={() => setVerifyResult(null)}>Dismiss</button>
        </div>
      )}

      {/* Result of the last bulk delete */}
      {result && (
        <div className={`rounded-xl border px-4 py-3 text-sm flex items-start justify-between gap-4 ${
          result.error || result.failed.length > 0
            ? 'bg-amber-50 border-amber-300 text-amber-900'
            : 'bg-green-50 border-green-300 text-green-800'
        }`}>
          <div className="space-y-1">
            {result.error ? (
              <p><strong>Bulk delete failed:</strong> {result.error}</p>
            ) : (
              <p>
                <strong>{result.deleted}</strong> application{result.deleted === 1 ? '' : 's'} deleted
                {result.failed.length > 0 && <>, <strong>{result.failed.length}</strong> could not be deleted</>}.
              </p>
            )}
            {result.failed.length > 0 && (
              <ul className="list-disc list-inside text-xs">
                {result.failed.map((f, i) => (
                  <li key={i}>{f.application_number || `ID ${f.id}`}: {f.reason}</li>
                ))}
              </ul>
            )}
          </div>
          <button className="text-xs underline shrink-0" onClick={() => setResult(null)}>Dismiss</button>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="card">
          <p className="text-xs text-gray-500">Total Applications</p>
          <p className="text-xl font-bold text-brand">{summary.total}</p>
        </div>
        <div className="card">
          <p className="text-xs text-gray-500">Total Amount Requested</p>
          <p className="text-xl font-bold text-gray-800">KSh {summary.totalRequested.toLocaleString()}</p>
        </div>
        <div className="card">
          <p className="text-xs text-gray-500">Awaiting Review</p>
          <p className="text-xl font-bold text-amber-600">{summary.needsReview}</p>
        </div>
        <div className="card">
          <p className="text-xs text-gray-500">Approved or Further</p>
          <p className="text-xl font-bold text-green-700">{summary.approved}</p>
        </div>
      </div>

      {/* Quick search + filter status */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          className="input flex-1 min-w-[240px]"
          placeholder="Quick search: name, app number, reg no, ID, ward…"
          value={quickSearch}
          onChange={e => { setQuickSearch(e.target.value); setPage(1) }}
        />
        {activeFilterCount > 0 && (
          <button className="btn-outline !py-1.5 !px-4 text-sm whitespace-nowrap" onClick={clearAllFilters}>
            Clear all filters ({activeFilterCount})
          </button>
        )}
      </div>

      {/* Selection bar (Super Admin, Bursary Admin, Verification Officer) */}
      {canSelect && selected.size > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-blue-900">
            <strong>{selected.size}</strong> application{selected.size === 1 ? '' : 's'} selected
            {canVerify && (
              <span className="ml-2 text-xs text-blue-700">
                ({verifiableSelected.length} ready to verify)
              </span>
            )}
            {allPageSelected && sorted.length > pageItems.length && selected.size < sorted.length && (
              <button className="ml-3 underline font-semibold" onClick={selectAllFiltered}>
                Select all {sorted.length} matching applications
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button className="btn-outline !py-1.5 !px-4 text-sm" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
            {canVerify && (
              <button
                className="btn-primary !py-1.5 !px-4 text-sm disabled:opacity-50"
                disabled={verifiableSelected.length === 0}
                title={verifiableSelected.length === 0 ? 'None of the selected applications are ready for verification' : ''}
                onClick={() => setVerifyOpen(true)}
              >
                Verify Selected ({verifiableSelected.length})
              </button>
            )}
            {isSuper && (
              <button
                className="btn-primary !bg-red-600 !py-1.5 !px-4 text-sm"
                onClick={() => setConfirmOpen(true)}
              >
                Delete Selected ({selected.size})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Freeze-panes table: header row frozen (sticky top) + checkbox and App Number columns frozen (sticky left) */}
      <div className="card !p-0">
        <div className="overflow-auto rounded-xl" style={{ maxHeight: '70vh' }}>
          <table className="w-full text-sm border-separate border-spacing-0">
            <thead>
              <tr>
                {canSelect && (
                  <th
                    className="px-3 py-3 bg-gray-100 sticky top-0 left-0 z-30 border-b border-gray-200"
                    style={{ minWidth: CHECK_COL_WIDTH, width: CHECK_COL_WIDTH }}
                  >
                    <input
                      type="checkbox"
                      title="Select all on this page"
                      checked={allPageSelected}
                      ref={el => { if (el) el.indeterminate = somePageSelected && !allPageSelected }}
                      onChange={togglePage}
                    />
                  </th>
                )}
                <th
                  className="px-4 py-3 font-semibold whitespace-nowrap text-left bg-gray-100 sticky top-0 z-30 border-b border-r border-gray-200"
                  style={{ left: frozenLeft, minWidth: FROZEN_COL_WIDTH, width: FROZEN_COL_WIDTH }}
                >
                  <span className="cursor-pointer hover:text-brand" onClick={() => toggleSort('application_number')}>
                    App Number
                    {sortKey === 'application_number' && (sortDir === 'asc' ? ' ▲' : ' ▼')}
                  </span>
                  <ColumnFilterButton
                    col={COLUMNS[0]}
                    values={columnValues['application_number'] || []}
                    active={colFilters['application_number'] || {}}
                    onChange={setColFilter}
                  />
                </th>
                {COLUMNS.slice(1).map(col => (
                  <th
                    key={col.key}
                    className="px-4 py-3 font-semibold whitespace-nowrap text-left bg-gray-50 sticky top-0 z-20 border-b border-gray-200"
                  >
                    <span className="cursor-pointer hover:text-brand" onClick={() => toggleSort(col.key)}>
                      {col.label}
                      {sortKey === col.key && (sortDir === 'asc' ? ' ▲' : ' ▼')}
                    </span>
                    <ColumnFilterButton
                      col={col}
                      values={columnValues[col.key] || []}
                      active={colFilters[col.key] || {}}
                      onChange={setColFilter}
                    />
                  </th>
                ))}
                <th className="px-4 py-3 font-semibold whitespace-nowrap text-left bg-gray-50 sticky top-0 z-20 border-b border-gray-200">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map(a => {
                const isSel = selected.has(a.id)
                const frozenBg = isSel ? 'bg-blue-50' : 'bg-white group-hover:bg-gray-50'
                return (
                  <tr key={a.application_number} className={`group ${isSel ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                    {canSelect && (
                      <td
                        className={`px-3 py-3 sticky left-0 z-10 border-b border-gray-100 ${frozenBg}`}
                        style={{ minWidth: CHECK_COL_WIDTH, width: CHECK_COL_WIDTH }}
                      >
                        <input type="checkbox" checked={isSel} onChange={() => toggleOne(a.id)} />
                      </td>
                    )}
                    <td
                      className={`px-4 py-3 font-mono text-xs sticky z-10 border-r border-b border-gray-100 ${frozenBg}`}
                      style={{ left: frozenLeft, minWidth: FROZEN_COL_WIDTH, width: FROZEN_COL_WIDTH }}
                    >
                      {a.application_number}
                    </td>
                    <td className="px-4 py-3 font-medium border-b border-gray-100">{a.applicant?.full_name}</td>
                    <td className="px-4 py-3 border-b border-gray-100">{a.applicant?.institution}</td>
                    <td className="px-4 py-3 border-b border-gray-100">{a.applicant?.ward}</td>
                    <td className="px-4 py-3 border-b border-gray-100">{Number(a.amount_requested || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 border-b border-gray-100">
                      <span className={`badge ${STATUS_COLORS[a.status] || 'bg-gray-100'}`}>{statusLabel(a.status)}</span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs border-b border-gray-100">
                      {a.created_at?.slice(0, 10)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap border-b border-gray-100">
                      <Link to={`/applications/${a.id}`} className="text-brand font-semibold hover:underline mr-3">View</Link>
                      <button
                        className="text-gray-500 hover:text-brand text-xs"
                        onClick={() => downloadFile(`/admin/applications/${a.id}/pdf`, `${a.application_number}.pdf`)}
                      >
                        PDF
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!loading && !loadError && sorted.length === 0 && (
          <p className="text-center text-gray-500 py-10">No applications match the current filters.</p>
        )}
      </div>

      {/* Pagination */}
      {sorted.length > 0 && (
        <div className="flex items-center justify-between text-sm">
          <p className="text-gray-500">
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, sorted.length)} of {sorted.length}
            {sorted.length !== allItems.length && ` (filtered from ${allItems.length})`}
          </p>
          <div className="flex gap-2">
            <button
              className="btn-outline !py-1 !px-3 text-sm"
              disabled={page === 1}
              onClick={() => setPage(p => p - 1)}
            >
              Previous
            </button>
            <span className="px-2 py-1 text-gray-600">Page {page} of {totalPages}</span>
            <button
              className="btn-outline !py-1 !px-3 text-sm"
              disabled={page === totalPages}
              onClick={() => setPage(p => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {verifyOpen && (
        <BulkVerifyModal
          items={selectedItems}
          busy={verifying}
          progress={verifyProgress}
          onCancel={() => setVerifyOpen(false)}
          onConfirm={runBulkVerify}
        />
      )}

      {confirmOpen && (
        <BulkDeleteModal
          items={selectedItems}
          busy={deleting}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={runBulkDelete}
        />
      )}
    </div>
  )
}