// Shared by the single-verify page and the bulk-verify dialog so both use the same checklist.
export const VERIFICATION_CHECKLIST = [
  'Application information checked', 'Academic documents checked',
  'Admission letter checked', 'Fee structure checked', 'Fee balance checked',
  'Parent/guardian information checked', 'Signed/stamped form checked', 'Recommendation checked',
]

export const MIN_CHECKS = 3

// Must match BULK_VERIFIABLE_STATUSES in backend/app/routes/admin.py
export const BULK_VERIFIABLE_STATUSES = ['Signed Form Uploaded', 'Under Admin Review']

// Roles allowed to bulk verify (SUPER_ADMIN is also allowed by the backend)
export const BULK_VERIFY_ROLES = ['SUPER_ADMIN', 'BURSARY_ADMIN', 'VERIFICATION_OFFICER']

// Must be <= BULK_VERIFY_MAX on the backend
export const BULK_BATCH_SIZE = 500

// Above this many applications, the admin must type VERIFY to confirm
export const BULK_TYPE_CONFIRM_ABOVE = 50