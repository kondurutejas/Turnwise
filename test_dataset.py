import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from unittest.mock import patch
import dataset as d


class DataTests(unittest.TestCase):
    def setUp(self):
        root=self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(d,"DB",Path(root)/"db"))
        self.rows=d.listing()["rows"]
        self.row=dict(role="Sales",language="Mixed",group="new-case",split="train",
            text="Customer: I need a quote.\nEmployee: Enni licenses kavali?",
            approved=False,events=[dict(rule="discovery",turn="2",reason="Checks quantity.",suggestion="Confirm the number of users.")])

    def test_balance(self):
        self.assertEqual(Counter(r['language'] for r in self.rows),dict(English=30,Telugu=30,Mixed=30))
        self.assertEqual(Counter(r['split'] for r in self.rows),dict(train=72,validation=9,test=9))
        self.assertEqual(len({d.key(r['text']) for r in self.rows}),90)
        self.assertEqual({e['rule'] for r in self.rows for e in r['events']},set(d.RULES))
        for group in {r['group'] for r in self.rows}:
            members=[r for r in self.rows if r['group']==group]
            self.assertEqual(len({r['split'] for r in members}),1)
            self.assertEqual({r['language'] for r in members},set(d.LANGS))
        for row in self.rows:
            answer=json.loads(d.chat(row)['messages'][-1]['content'])
            self.assertEqual(answer['events'],row['events'])

    def test_review_lifecycle(self):
        r=d.change(self.row)
        self.assertFalse(any(d.export().values()))
        with self.assertRaises(ValueError):
            d.change(dict(r,approved=True))
        approved=d.change(dict(r,approved=True,confirmed=True))
        export=d.export()
        self.assertEqual(export['train'],[d.chat(r)])
        self.assertFalse(export['test'] or export['validation'])
        with self.assertRaises(ValueError):
            d.change(r)
        draft=d.change(dict(approved,approved=False))
        self.assertFalse(any(d.export().values()))
        d.change(dict(draft,action='delete'))
        self.assertEqual(len(d.listing()['rows']),90)

    def test_rejections(self):
        for data in [dict(self.row,group='sales-10'),dict(self.row,text=self.rows[0]['text']),
                     dict(self.row,events=[]),dict(self.row,role='Engineering'),
                     dict(self.row,events=[dict(self.row['events'][0],turn='1')])]:
            with self.assertRaises(ValueError):
                d.change(data)

    def test_neutral(self):
        row=d.change(dict(self.row,events=[],neutral=True,approved=True,confirmed=True,split="test"))
        self.assertEqual(d.export()['test'],[d.chat(row)])
