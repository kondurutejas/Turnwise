from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import library as lib


class LibraryTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.enterContext(patch.object(lib, "DB", Path(home.name)/"library.db"))
        self.embedding=self.enterContext(patch.object(lib, "embed", side_effect=lambda texts:
            np.eye(1,1024,dtype="<f4").repeat(len(texts),axis=0)))

    def test_pdf(self):
        f=Path(__file__).with_name("examples")/"Coaching field guide.pdf"
        lib.ingest(f.name,f.read_bytes())
        self.assertEqual(lib.books()[0]["pages"],2)
        hit=next(r for r in lib.retrieve("repeat") if r["location"]=="PDF page 2")
        self.assertIn("repeat an explanation",hit["passage"])

    def test_duplicate_and_remove(self):
        lib.ingest("a.md",b"one")
        lib.ingest("b.md",b"one")
        self.assertEqual(len(lib.books()),1)
        lib.remove(lib.books()[0]["id"])
        self.assertEqual(lib.retrieve("one"),[])

    def test_atomic(self):
        self.embedding.side_effect=OSError()
        with self.assertRaises(OSError):
            lib.ingest("book.txt",b"hello")
        self.assertEqual(lib.books(),[])

    def test_no_text(self):
        with self.assertRaisesRegex(ValueError,"OCR"):
            lib.ingest("book.txt",b"   ")

    def test_scope(self):
        result=lib.coach({"paused":True},"Sales","private")
        self.assertEqual(result,{"paused":True})
        self.embedding.assert_not_called()

    @patch("library.ollama")
    def test_unverified_source(self,m):
        lib.ingest("a.md",b"passage")
        m.return_value={"done_reason":"stop","message":{"content":'{"source":"99","answer":"fabricated"}'}}
        self.assertNotIn("source",lib.answer("question"))
