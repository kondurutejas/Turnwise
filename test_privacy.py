import json
import unittest
from unittest.mock import Mock
import privacy
from diarization import boundaries


def response(topic,scope):
    return {"done_reason":"stop","message":{"content":json.dumps(dict(topic=topic,scope=scope))}}


class PrivacyTests(unittest.TestCase):
    def test_multilingual_private(self):
        for text in ["My mother is fine.","అమ్మకు జ్వరం వచ్చింది.","Meeting taruvata maa amma tho matladali."]:
            call=Mock()
            self.assertEqual(privacy.classify(["We sell books.",text],call,"test"),"private")
            call.assert_not_called()

    def test_no_content_when_blocked(self):
        data={"segments":[dict(speaker="Speaker 1",text="Unclear speech")]}
        for value in [response("unknown","work"),response("business","uncertain"),{},response("both","work")]:
            result=privacy.screen(data,Mock(return_value=value),"test")
            self.assertEqual(set(result),{"paused","state"})
            self.assertTrue(result["paused"])

    def test_all_parts(self):
        call=Mock(side_effect=[response("business","work"),response("personal","private")])
        self.assertEqual(privacy.classify(["a"*2100],call,"test"),"private")
        self.assertEqual(call.call_count,2)

    def test_outage(self):
        self.assertEqual(privacy.classify(["Hello"],Mock(side_effect=OSError()),"test"),"uncertain")

    def test_unclear_audio(self):
        for data in [{},{"blocked":"uncertain"},{"segments":[dict(speaker="Speaker 1",text="x",flagged=True)]}]:
            self.assertEqual(privacy.screen(data,Mock(),"test"),{"paused":True,"state":"uncertain"})

    def test_late_response(self):
        monitor=privacy.Monitor()
        first=monitor.begin()
        monitor.manual(True)
        self.assertIsNone(monitor.begin())
        monitor.manual(False)
        self.assertTrue(monitor.finish(first,{"text":"discard"})["paused"])
        self.assertEqual(monitor.read(),{"state":"idle"})

    def test_returning_voice(self):
        turns=boundaries([(0,2,8),(2.5,4,1),(4,7,8)],7)
        self.assertEqual([name for _,_,name in turns],["Speaker 1","Speaker 2","Speaker 1"])
        self.assertEqual(turns[0][1],turns[1][0])

    def test_overlap(self):
        self.assertFalse(boundaries([(0,2,1),(1,3,2)],3))
        self.assertFalse(boundaries([],10))
