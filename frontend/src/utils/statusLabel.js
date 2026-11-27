// Display names shown to applicants on the public site.
// The value stored in the database ("Awaiting Physical Verification") is NOT changed,
// so the admin app, filters, reports and existing applications keep working.
const LABELS = {
  'Awaiting Physical Verification': 'Upload the Signed Form',
}

export const statusLabel = (status) => LABELS[status] || status