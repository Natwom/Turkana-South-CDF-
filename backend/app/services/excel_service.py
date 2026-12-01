import math
from io import BytesIO
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

EXPORT_HEADERS = ["Application Number", "Student Name", "Reg/Admission No", "ID Number",
    "NEMIS No", "Telephone", "Gender", "Date of Birth", "Constituency", "Ward",
    "Location", "Sub-Location", "Village", "Institution", "School Paybill", "School Account No",
    "Campus", "Level", "Course", "Mode of Study", "Class/Year", "Expected Completion",
    "Family Status", "Father Name", "Father Occupation", "Mother Name", "Mother Occupation",
    "Siblings Count", "Amount Requested", "Status", "Application Date"]

ALLOC_HEADERS = ["Application Number", "Student Name", "Reg/Admission No", "Institution",
    "School Paybill", "School Account No", "Course", "Education Level", "Ward", "Family Status",
    "Amount Requested", "Amount Allocated", "Allocation Status", "Allocation Date",
    "Approved By", "Remarks"]

MAX_IMPORT_ROWS = 5000


def _append(ws, row):
    """Append a row; force any text starting with '=' to plain text so Excel
    never runs it as a formula (formula injection). O(1) per row: avoids the
    ws.max_row scan, which made large exports extremely slow."""
    ws.append(row)
    r = ws._current_row            # index of the row we just appended
    for cell in ws[r]:
        if isinstance(cell.value, str) and cell.value.startswith("="):
            cell.data_type = "s"


def _autosize(ws, sample_rows=200):
    """Size columns from the header + first rows only (scanning everything is slow)."""
    widths = {}
    last = min(sample_rows, ws.max_row)
    for row in ws.iter_rows(min_row=1, max_row=last):
        for c in row:
            if c.value is not None:
                w = len(str(c.value)) + 2
                if w > widths.get(c.column_letter, 0):
                    widths[c.column_letter] = w
    for letter, w in widths.items():
        ws.column_dimensions[letter].width = min(w, 45)


def export_applications(apps) -> bytes:
    wb = Workbook(); ws = wb.active; ws.title = "Applications"
    ws.append(EXPORT_HEADERS)
    for c in ws[1]: c.font = Font(bold=True)
    for app in apps:
        a, fam = app.applicant, app.family
        _append(ws, [app.application_number, a.full_name if a else "", a.reg_number if a else "",
            a.id_number if a else "", a.nemis_number if a else "", a.telephone if a else "",
            a.gender if a else "", str(a.dob) if a and a.dob else "",
            a.constituency if a else "", a.ward if a else "", a.location if a else "",
            a.sub_location if a else "", a.village if a else "", a.institution if a else "",
            a.school_paybill if a else "", a.school_account_number if a else "",
            a.campus if a else "", a.level_of_study if a else "", a.course if a else "",
            a.mode_of_study if a else "", a.class_year if a else "",
            a.expected_completion if a else "", app.family_status or "",
            fam.father.name if fam and fam.father else "", fam.father.occupation if fam and fam.father else "",
            fam.mother.name if fam and fam.mother else "", fam.mother.occupation if fam and fam.mother else "",
            len(app.siblings), float(app.amount_requested or 0), app.status,
            str(app.created_at)])
    _autosize(ws)
    buf = BytesIO(); wb.save(buf); buf.seek(0)
    return buf.read()


def export_allocations(apps, period) -> bytes:
    wb = Workbook(); ws = wb.active; ws.title = "Allocations"
    ws.append(ALLOC_HEADERS)
    for c in ws[1]: c.font = Font(bold=True)
    total_req = total_alloc = 0.0
    for app in apps:
        a = app.applicant
        alloc = app.allocation
        total_req += float(app.amount_requested or 0)
        amt = float(alloc.amount) if alloc else 0
        total_alloc += amt
        _append(ws, [app.application_number, a.full_name if a else "", a.reg_number if a else "",
            a.institution if a else "", a.school_paybill if a else "", a.school_account_number if a else "",
            a.course if a else "", a.level_of_study if a else "",
            a.ward if a else "", app.family_status or "", float(app.amount_requested or 0), amt,
            "Allocated" if alloc else "Pending", str(alloc.created_at) if alloc else "",
            alloc.allocated_by if alloc else "", alloc.remarks if alloc else ""])
    remaining = (float(period.total_fund or 0) if period else 0) - total_alloc
    ws.append([])
    ws.append(["", "", "", "", "", "", "", "", "", "TOTAL REQUESTED", total_req])
    ws.append(["", "", "", "", "", "", "", "", "", "TOTAL ALLOCATED", total_alloc])
    ws.append(["", "", "", "", "", "", "", "", "", "REMAINING FUND", remaining])
    _autosize(ws)
    buf = BytesIO(); wb.save(buf); buf.seek(0)
    return buf.read()


def allocation_template() -> bytes:
    wb = Workbook(); ws = wb.active; ws.title = "Allocation Template"
    ws.append(["Application Number", "Student Name", "Reg/Admission No", "Institution",
               "Ward", "Course", "Amount Requested", "Amount Allocated", "Status", "Remarks"])
    for c in ws[1]: c.font = Font(bold=True)
    _autosize(ws)
    buf = BytesIO(); wb.save(buf); buf.seek(0)
    return buf.read()


def parse_allocation_import(content: bytes):
    errors, rows = [], []
    try:
        wb = load_workbook(BytesIO(content), data_only=True)
        ws = wb.active
        headers = [str(c.value).strip() if c.value else "" for c in ws[1]]
    except Exception:
        return ["The file is not a valid Excel workbook."], rows

    for e in ["Application Number", "Amount Allocated"]:
        if e not in headers:
            errors.append(f"Missing required column: {e}")
    if errors: return errors, rows

    i_app, i_amt = headers.index("Application Number"), headers.index("Amount Allocated")
    i_rem = headers.index("Remarks") if "Remarks" in headers else None
    seen = set()
    for idx, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        if idx > MAX_IMPORT_ROWS + 1:
            errors.append(f"Too many rows (maximum {MAX_IMPORT_ROWS}).")
            break
        if not row or not row[i_app]: continue
        app_no = str(row[i_app]).strip()[:40]
        if app_no in seen: errors.append(f"Row {idx}: duplicate application number {app_no}")
        seen.add(app_no)
        try:
            amt = float(row[i_amt])
            if not math.isfinite(amt) or amt < 0: raise ValueError
        except (TypeError, ValueError):
            errors.append(f"Row {idx}: invalid amount '{str(row[i_amt])[:30]}'"); continue
        remarks = str(row[i_rem] or "")[:500] if i_rem is not None else ""
        rows.append({"application_number": app_no, "amount": amt, "remarks": remarks})
    return errors, rows