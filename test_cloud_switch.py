import unittest
from unittest.mock import patch
import privacy, cloud_models
import test_listening
class SwitchTests(unittest.TestCase):
    def test_switch(self):
        for text in ("Invoice ready. Our daughter is ill", "meeting done. మన పాప ఇంట్లో ఉంది", "refund done मना डाटर"):
            self.assertEqual(privacy.guard(text),"private")

    @patch.object(cloud_models,'ACTIVE',True)
    def test_unclear(self):
        with patch.object(cloud_models,'infer',return_value={"response":"WORK."}):
            self.assertEqual(privacy.cloud_scope("ticket detail",None),"uncertain")
        self.assertEqual(privacy.cloud_scope("please check stock","my husband is sick"),"private")

    def test_queue(self):
        t=test_listening.LiveTest()
        t.setUp()
        t.live.phone('phone','accept',t.request)
        with patch('transcription.run',side_effect=[{},{}]),patch('privacy.screen',side_effect=[{'segments':[{'text':'client'}]},{'paused':True,'state':'private'}]):
            t.send()
            t.send()
        self.assertIsNone(t.live.take_audio('phone',t.request['request']))

    @patch.object(cloud_models,'request_model')
    def test_second_reading(self,request):
        import threading
        both=threading.Barrier(2,timeout=3)
        def backend(model,content,mime):
            both.wait()
            if model==cloud_models.SPEECH:
                return {'text':'కస్టమర్ మాట్లాడండి'}
            return {'channels':[{'alternatives':[{'transcript':'customer మాట్లాడండి'}]}]}
        request.side_effect=backend
        result=cloud_models.transcribe(bytes(64000),'mixed',True)
        self.assertIn("alternate",result)
        self.assertEqual(result['model'],cloud_models.SPEECH)

    def test_mixed_tail(self):
        for tail in ("अम्मा tablets", "exam results గురించి tension", "అమ్మా మందులు వేసుకున్నావా"):
            self.assertEqual(privacy.guard("Please update the admissions file. "+tail),"private")
        self.assertEqual(privacy.guard("Yes. Send it tomorrow."),"uncertain")
        self.assertIsNone(privacy.guard("Publish exam results to the college portal."))

    def test_telugu_household(self):
        self.assertEqual(privacy.guard("కళాశాల సమావేశం. మా ఆయన జీతం ఇంటి ఖర్చులకే సరిపోతుంది."),"private")
        self.assertEqual(privacy.guard("సరే రేపు పంపండి."),"uncertain")

    def test_social_invitation(self):
        self.assertEqual(privacy.guard("ఫిర్యాదు చూడండి తర్వాత మనిద్దరం సరదాగా బయటికి వెళ్దాం"),"private")
