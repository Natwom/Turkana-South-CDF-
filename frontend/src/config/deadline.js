// ── Change these two lines whenever the deadline moves ──
export const DEADLINE_LABEL = '15 December 2026'
export const DEADLINE_DATE = new Date('2026-12-15T23:59:59+03:00') // East Africa Time

export const isClosed = () => Date.now() > DEADLINE_DATE.getTime()