from app.services import document_workout as dw


def test_extract_text_from_pdf_reads_plain_text():
    # Minimal but well-formed PDF: correct stream /Length, real xref offsets,
    # and a /Font resource — pypdf 6+ extracts no text without one.
    pdf_bytes = (
        b"%PDF-1.1\n"
        b"1 0 obj<</BaseFont /Helvetica /Subtype /Type1 /Type /Font>>endobj\n"
        b"2 0 obj<</Length 48>>stream\n"
        b"BT /F1 12 Tf 72 720 Td (Bench Press 3x10) Tj ET\n"
        b"endstream\nendobj\n"
        b"3 0 obj<</Pages 4 0 R /Type /Catalog>>endobj\n"
        b"4 0 obj<</Count 1 /Kids [5 0 R] /Type /Pages>>endobj\n"
        b"5 0 obj<</Contents 2 0 R /MediaBox [0 0 612 792] /Parent 4 0 R "
        b"/Resources <</Font <</F1 1 0 R>>>> /Type /Page>>endobj\n"
        b"xref\n0 6\n0000000000 65535 f \n"
        b"0000000009 00000 n \n"
        b"0000000075 00000 n \n"
        b"0000000168 00000 n \n"
        b"0000000213 00000 n \n"
        b"0000000266 00000 n \n"
        b"trailer<</Root 3 0 R /Size 6>>\nstartxref\n384\n%%EOF"
    )
    text = dw.extract_text_from_pdf(pdf_bytes)
    assert "Bench Press" in text
