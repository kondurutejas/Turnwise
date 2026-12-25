import json
import tempfile
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
import finetune as ft


class PipelineTests(TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(directory)
        self.enterContext(patch.object(ft,"RUNS",self.root))
        self.enterContext(patch.object(ft.dataset,"DB",self.root/"test.db"))

    def test_drafts_do_not_train(self):
        with self.assertRaisesRegex(ValueError,"No approved training"):
            ft.prepare(ft.dataset.export(),"train",1)

    def test_smoke_is_isolated(self):
        self.assertEqual(len(ft.demo()["train"]),2)
        self.assertFalse(ft.dataset.DB.exists())

    @patch("finetune.check_lengths")
    def test_approved_data(self, token_check):
        rows=ft.dataset.listing()["rows"]
        for split in ["train","validation","test"]:
            row=next(r for r in rows if r["split"]==split and r["language"]=="Telugu")
            ft.dataset.change(dict(row,approved=True,confirmed=True,revision=0))
        folder=ft.prepare(ft.dataset.export(),"train",2)
        settings=json.loads((folder/"config.json").read_text())
        self.assertEqual(settings["iters"],2)
        self.assertTrue(settings["mask_prompt"])
        for split in ["train","valid","test"]:
            messages=json.loads((folder/"data"/(split+".jsonl")).read_text())["messages"]
            self.assertEqual(messages[-1]["role"],"assistant")
            self.assertTrue(any("\u0c00" <= c <= "\u0c7f" for c in messages[1]["content"]))
