import json
import tempfile
import threading
from pathlib import Path
from contextlib import closing
from unittest import TestCase
from unittest.mock import patch
import employee_api as a

class EmployeeTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder=tempfile.TemporaryDirectory()
        cls.state=patch.object(a,'STATE',Path(cls.folder.name))
        cls.state.start()
        cls.api=a.Employees(threading.Lock(),a.privacy.Monitor())
        cls.keys=[]
        for user in ['first','second']:
            a.provision(user,user,"Sales","fake test only")
            cls.keys.append(cls.api.login(dict(username=user,password="fake test only"))["token"])

    @classmethod
    def tearDownClass(cls):
        cls.state.stop()
        cls.folder.cleanup()

    def test_credentials(self):
        with self.assertRaises(a.Problem):
            self.api.login(dict(username="first",password="wrong"))
        with self.assertRaises(a.Problem):
            self.api.control("wrong","today")

    def test_flow(self):
        k,other=self.keys
        sample={"id":"0123456789123","text":"Employee: Test"}
        with self.assertRaises(a.Problem):
            self.api.analyze(k,"review",sample,None)
        self.api.control(k,"start")
        with patch.object(a.engine,"evaluate",return_value={"paused":True,"state":"private"}):
            self.assertTrue(self.api.analyze(k,"review",sample,None)["paused"])
        self.assertEqual(self.api.control(k,"today")["reviews"],0)
        self.api.control(k,"pause")
        with self.assertRaises(a.Problem):
            self.api.analyze(k,"review",sample,None)
        self.api.control(k,"resume")
        event=dict(rule="discovery",practice="Try a question",points=5,group="Technical savviness",evidence="SECRET")
        with patch.object(a.engine,"evaluate",return_value={"events":[event]}),patch.object(a.library,"coach"):
            self.api.analyze(k,"review",sample,None)
            with self.assertRaises(a.Problem):
                self.api.analyze(k,"review",sample,None)
        today=self.api.control(k,"end")
        self.assertEqual(today["scores"]["Technical savviness"],5)
        self.assertNotIn("SECRET",json.dumps(today))
        self.assertEqual(self.api.control(other,"today")["reviews"],0)

    def test_pause_in_flight(self):
        k=self.keys[1]
        self.api.control(k,"start")
        def pause(*args):
            self.api.control(k,"pause")
            return {"events":[]}
        with patch.object(a.engine,"evaluate",side_effect=pause),patch.object(a.library,"coach"):
            with self.assertRaises(a.Problem):
                self.api.analyze(k,"review",dict(id="987654321000",text="Employee: Test"),None)
        self.assertEqual(self.api.control(k,"today")["reviews"],0)
        self.api.control(k,"logout")
        with self.assertRaises(a.Problem):
            self.api.control(k,"today")

    def test_employee_reading(self):
        a.provision("reader","Reader","Sales","fake test only")
        key=self.api.login(dict(username="reader",password="fake test only"))["token"]
        events=[dict(rule=rule,group="Issues",points=a.engine.RULES[rule][1],
                     practice=a.engine.RULES[rule][3],evidence="SECRET") for rule in a.READING]
        self.api.save_review("reader","no-source",dict(events=events))
        self.assertEqual(self.api.control(key,"today")["reviews"],0)
        citation=dict(book="Test.pdf",document="abc",location="PDF page 2",
                      principle="Show respect.",improvement="Listen carefully.")
        for event in events:
            event["citation"]=citation
        self.api.save_review("reader","reading-test",dict(events=events))
        with patch.object(a.library,"books",return_value=[]):
            day=self.api.control(key,"today")
        self.assertEqual(day["scores"]["Issues"],-18)
        self.assertEqual(len(day["feedback"]),3)
        for e in day["feedback"]:
            self.assertTrue(e["why"] and e["example"] and e["citation"]==citation)
            self.assertNotIn("guide",e)
        self.assertNotIn("SECRET",json.dumps(day))
        self.assertNotIn("Test.pdf",json.dumps(self.api.control(self.keys[0],"today")))
