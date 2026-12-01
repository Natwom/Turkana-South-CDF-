import math
from io import BytesIO
from openpyxl import Workbook, load_workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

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


def _new_sheet(title, headers):
    """Create a write-only workbook (fast, streams rows to disk/memory) with a bold
    header row and sensible fixed column widths."""
    wb = Workbook(write_only=True)
    ws = wb.create_sheet(title)
    # Column widths must be set BEFORE the first row is appended in write-only mode.
    for i, h in enumerate(headers, start=1):
        ws.column_dimensions[get_column_letter(i)].width = min(max(len(h) + 2, 14), 30)
    header_cells = []
    for h in headers:
        c = WriteOnlyCell(ws, value=h)
        c.font = Font(bold=True)
        header_cells.append(c)
    ws.append(header_cells)
    return wb, ws


def _safe(ws, v):
    """Text starting with '=' is stored as plain text so Excel never runs it
    as a formula (formula injection). Other values are written as-is."""
    if isinstance(v, str) and v.startswith("="):
        c = WriteOnlyCell(ws, value=v)
        c.data_type = "s"
        return c
    return v


def _append(ws, row):
    ws.append([_safe(ws, v) for v in row])


def _to_bytes(wb) -> bytes:
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def export_applications(apps) -> bytes:
    wb, ws = _new_sheet("Applications", EXPORT_HEADERS)
    for app in apps:
        a, fam = app.applicant, app.family
        father = fam.father if fam else None
        mother = fam.mother if fam else None
        _append(ws, [app.application_number, a.full_name if a else "", a.reg_number if a else "",
            a.id_number if a else "", a.nemis_number if a else "", a.telephone if a else "",
            a.gender if a else "", str(a.dob) if a and a.dob else "",
            a.constituency if a else "", a.ward if a else "", a.location if a else "",
            a.sub_location if a else "", a.village if a else "", a.institution if a else "",
            a.school_paybill if a else "", a.school_account_number if a else "",
            a.campus if a else "", a.level_of_study if a else "", a.course if a else "",
            a.mode_of_study if a else "", a.class_year if a else "",
            a.expected_completion if a else "", app.family_status or "",
            father.name if father else "", father.occupation if father else "",
            mother.name if mother else "", mother.occupation if mother else "",
            len(app.siblings), float(app.amount_requested or 0), app.status,
            str(app.created_at)])
    return _to_bytes(wb)


def export_allocations(apps, period) -> bytes:
    wb, ws = _new_sheet("Allocations", ALLOC_HEADERS)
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
    return _to_bytes(wb)


def allocation_template() -> bytes:
    wb, ws = _new_sheet("Allocation Template",
                        ["Application Number", "Student Name", "Reg/Admission No", "Institution",
                         "Ward", "Course", "Amount Requested", "Amount Allocated", "Status", "Remarks"])
    return _to_bytes(wb)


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