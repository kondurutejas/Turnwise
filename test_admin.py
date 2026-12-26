import json
import tempfile
import threading
from contextlib import closing
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

import admin
import employee_api as mobile
import privacy


class DashboardTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = patch.object(mobile, "STATE", Path(cls.tmp.name))
        cls.patch.start()
        admin.setup()
        cls.staff = mobile.Employees(threading.Lock(), privacy.Monitor())
        cls.dashboard = admin.Dashboard(cls.staff)
        cls.keys = {}
        for role in admin.ACCESS:
            password = (mobile.STATE / (role.title()+" login.txt")).read_text().split()[-1]
            cls.keys[role] = cls.dashboard.login(dict(login=role, password=password))["token"]

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_access(self):
        for path in ["/edit","/create","/enable","/disable"]:
            with self.assertRaises(mobile.Problem) as err:
                self.dashboard.run(path, self.keys["manager.sales"], {})
            self.assertEqual(err.exception.status,403)
        for path in ["/status","/report"]:
            with self.assertRaises(mobile.Problem) as err:
                self.dashboard.run(path, "fake", {})
            self.assertEqual(err.exception.status,401)

    def test_disable_and_reset(self):
        key = self.keys["admin"]
        person = dict(name="Example", username="demo", password="fake password", role="Sales")
        self.dashboard.run("/create",key,person)
        session = self.staff.login(person)["token"]
        self.staff.control(session,"start")
        self.dashboard.run("/disable",key,person)
        with self.assertRaises(mobile.Problem):
            self.staff.control(session,"today")
        with self.assertRaises(mobile.Problem):
            self.staff.login(person)
        self.dashboard.run("/enable",key,person)
        changed = dict(person,department="Support",role="Support",password="changed password")
        self.dashboard.run("/edit",key,changed)
        with self.assertRaises(mobile.Problem):
            self.staff.login(person)
        self.assertEqual(self.staff.login(changed)["role"],"Support")

    def test_boundaries_and_minimization(self):
        mobile.provision("report","Example","Sales","fake password")
        results = json.dumps([dict(group="Issues",points=-3,practice="sensitive")])
        with closing(mobile.connect()) as db, db:
            for day in ["01","02","08","09"]:
                db.execute("INSERT INTO reviews VALUES(?,?,?,?)",("report",day,"2026-01-"+day+"T00:00:00",results))
        data = self.dashboard.run("/report",self.keys["manager.sales"],dict(day="2026-01-08"))
        person = next(p for p in data["people"] if p["username"]=="report")
        self.assertEqual(person["counts"],[1,0,0,0,0,0,1])
        self.assertEqual(person["points"],[0,-3,0])
        self.assertEqual(set(person),{"name","role","department","username","disabled","counts","points"})
        self.assertNotIn("sensitive",json.dumps(data))

    def test_private(self):
        monitor = self.staff.monitor
        monitor.finish(monitor.begin(),dict(paused=True,state="private",text="secret"))
        self.assertEqual(self.dashboard.run("/status",self.keys["admin"],{}),dict(state="private"))
        self.assertEqual(self.dashboard.run("/status",self.keys["manager.sales"],{}),dict(state="idle"))

    def test_manager_cannot_escalate_or_read_another_team(self):
        sales=self.keys["manager.sales"]
        support=self.keys["manager.support"]
        account=dict(username="transfer",name="Worker",role="Engineering",department="Sales",password="fake password")
        self.dashboard.run("/create",self.keys["admin"],account)
        with closing(mobile.connect()) as db, db:
            db.execute("INSERT INTO reviews VALUES (?,?,?,?)",("transfer","historic","2026-02-02T04:20:00","[]"))
        def matches(key):
            report=self.dashboard.run("/report",key,dict(day="2026-02-02",department="Sales",access="admin"))
            return [p for p in report["people"] if p["username"]=="transfer"]
        self.assertEqual(matches(sales)[0]["counts"][-1],1)
        self.assertEqual(matches(support),[])
        self.dashboard.run("/edit",self.keys["admin"],dict(account,department="Support"))
        self.assertEqual(matches(sales),[])
        self.assertEqual(matches(support)[0]["counts"][-1],0)
        self.assertEqual(matches(self.keys["admin"])[0]["counts"][-1],1)
        with self.assertRaises(mobile.Problem):
            self.dashboard.run("/report",self.keys["admin"],{},remote=True)
        with self.assertRaises(mobile.Problem):
            self.dashboard.login(dict(login="admin",password=(mobile.STATE/"Admin login.txt").read_text().split()[-1]),remote=True)

    def test_department_status(self):
        mobile.provision("team","Team","Sales","fake password","Support")
        token=self.staff.login(dict(username="team",password="fake password"))["token"]
        self.staff.control(token,"start")
        with patch("engine.evaluate",return_value=dict(paused=True,state="private",text="secret")):
            self.staff.analyze(token,"review",dict(id="team-review-000",text="secret"),"mixed")
        self.assertEqual(self.dashboard.run("/status",self.keys["manager.support"],{}),dict(state="private"))
        self.assertEqual(self.dashboard.run("/status",self.keys["manager.sales"],{}),dict(state="idle"))

    def test_new_password_revokes_sessions(self):
        login = "manager.engineering"
        old = self.keys[login]
        admin.rotate("Engineering")
        with self.assertRaises(mobile.Problem):
            self.dashboard.run("/report",old,{})
        password = (mobile.STATE/"Manager.Engineering login.txt").read_text().split()[-1]
        self.assertIn("token",self.dashboard.login(dict(login=login,password=password),remote=True))
