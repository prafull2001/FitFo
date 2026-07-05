import unittest

from app.services.openvc_import import (
    classify_openvc_segment,
    domain_from_website,
    extract_embedded_email,
    parse_openvc_csv,
)


class OpenVCImportTests(unittest.TestCase):
    SAMPLE = (
        "Investor name,Website,Global HQ,Countries of investment,Stage of investment,"
        "Investment thesis,Investor type,First cheque minimum,First cheque maximum\n"
        'Creator Fund,https://creator.vc/,"San Francisco, CA",USA,"3. Early Revenue",'
        '"We invest in creator economy startups.",VC,"$100,000","$1,000,000"\n'
        'Angel Friends,https://angels.example.com,"Austin, TX",USA,"1. Idea or Patent",'
        '"Angel network for operators.",Angel network,"$25,000","$250,000"\n'
    )

    def test_parse_openvc_csv(self) -> None:
        rows = parse_openvc_csv(self.SAMPLE)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["Investor name"], "Creator Fund")

    def test_domain_from_website(self) -> None:
        self.assertEqual(domain_from_website("https://www.slow.co/ventures"), "slow.co")
        self.assertEqual(domain_from_website("creator.vc"), "creator.vc")

    def test_classify_openvc_segment(self) -> None:
        rows = parse_openvc_csv(self.SAMPLE)
        self.assertEqual(classify_openvc_segment(rows[0]), "creator_consumer")
        self.assertEqual(classify_openvc_segment(rows[1]), "warm")

    def test_extract_embedded_email(self) -> None:
        text = "Reach us at pitch@stratminds.vc for decks."
        self.assertEqual(extract_embedded_email(text), "pitch@stratminds.vc")


if __name__ == "__main__":
    unittest.main()
