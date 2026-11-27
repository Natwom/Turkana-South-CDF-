// Display names shown on screen. The value stored in the database
// ("Awaiting Physical Verification") is NOT changed, so filters, reports and
// existing applications keep working.
const LABELS = {
  'Awaiting Physical Verification': 'Upload the Signed Form',
}

export const statusLabel = (status) => LABELS[status] || status