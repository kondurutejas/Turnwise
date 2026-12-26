import unittest
from unittest.mock import patch
from engine import RULES, evaluate, parse, score


class Tests(unittest.TestCase):
    turns = parse("Sales","Customer: What?\nEmployee: Which systems need to integrate?")

    def event(self, rule="discovery", turn="2"):
        return dict(rule=rule,turn=turn,reason="example",suggestion="example")

    def review(self,*events):
        return score(dict(scope="work",events=events),self.turns,RULES)

    def test_duplicate(self):
        r = self.review(self.event(),self.event())
        self.assertEqual(r["scores"]["Technical savviness"],5)
        self.assertEqual(r["events"][0]["evidence"],"Which systems need to integrate?")

    def test_customer(self):
        with self.assertRaises(ValueError):
            self.review(self.event(turn="1"))

    def test_ownership(self):
        self.assertEqual(self.review(self.event("ownership"))["events"],[])

    def test_comparison_is_not_deadline(self):
        from samples import cases
        turns = parse(*cases[2])
        result = score(dict(scope="work",events=[self.event("ownership")]),turns,RULES)
        self.assertFalse(result["events"])

    def test_unknown_rule(self):
        with self.assertRaises(ValueError):
            self.review(self.event("fake"))

    def test_no_stacked_issues(self):
        self.assertEqual(self.review(self.event("impatience"),self.event("dismissal"))["scores"]["Issues"],-3)

    def test_label(self):
        for s in ("Customer: Hello","No labels","Employee: ","Employee: "+"a"*3500):
            with self.assertRaises(ValueError):
                parse("Support",s)

    @patch("engine.ollama")
    def test_gate(self,m):
        for scope in ("uncertain","private"):
            m.return_value={"done_reason":"stop","message":{"content":'{"scope":"'+scope+'"}'}}
            self.assertEqual(evaluate("Sales","Employee: Hello"),{"paused":True,"state":scope})
        self.assertEqual(m.call_count,2)
