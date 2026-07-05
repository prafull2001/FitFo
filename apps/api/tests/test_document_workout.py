from app.services import document_workout as dw


def test_extract_text_from_pdf_reads_plain_text():
    pdf_bytes = (
        b"%PDF-1.1\n"
        b"1 0 obj<<>>endobj\n"
        b"2 0 obj<</Length 44>>stream\n"
        b"BT /F1 12 Tf 72 720 Td (Bench Press 3x10) Tj ET\n"
        b"endstream\nendobj\n"
        b"3 0 obj<</Pages 4 0 R /Type /Catalog>>endobj\n"
        b"4 0 obj<</Count 1 /Kids [5 0 R] /Type /Pages>>endobj\n"
        b"5 0 obj<</Contents 2 0 R /MediaBox [0 0 612 792] /Parent 4 0 R /Type /Page>>endobj\n"
        b"xref\n0 6\n0000000000 65535 f \n"
        b"0000000009 00000 n \n"
        b"0000000028 00000 n \n"
        b"0000000120 00000 n \n"
        b"0000000179 00000 n \n"
        b"0000000244 00000 n \n"
        b"trailer<</Root 3 0 R /Size 6>>\nstartxref\n340\n%%EOF"
    )
    text = dw.extract_text_from_pdf(pdf_bytes)
    assert "Bench Press" in text
