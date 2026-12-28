import unittest
from unittest.mock import patch
from types import SimpleNamespace
import time
import threading
import privacy
from listening import Listening
from employee_api import Problem


class LiveTest(unittest.TestCase):
    def setUp(self):
        self.session=dict(last_seen=time.monotonic(),sharing=True,username='demo',state='active',department='Sales',expires=time.monotonic()+90,revision=1)
        self.live=Listening(SimpleNamespace(guard=threading.RLock(),sessions={'phone':self.session},
                                            compute=threading.Lock(),monitor=privacy.Monitor()))
        self.request=self.live.dashboard('/listen','owner','admin',None,dict(username='demo'))
        self.pcm=bytes(256000)

    def poll(self,owner='owner'):
        return self.live.dashboard('/poll',owner,'admin',None,self.request)

    def send(self):
        self.live.screen('phone',self.request['request'],self.pcm,'en')

    def test_consent_and_scope(self):
        with self.assertRaises(Problem):
            self.send()
        self.live.phone('phone','decline',self.request)
        self.assertTrue(self.poll()['ended'])
        with self.assertRaises(Problem):
            self.live.dashboard('/listen','other','manager.support','Support',dict(username='demo'))

    @patch('transcription.run',return_value={'segments':[{'text':'My mother','speaker':'A'}]})
    def test_private(self,run):
        self.live.phone('phone','accept',self.request)
        self.send()
        result=self.poll()
        self.assertNotIn('audio',result)
        self.assertEqual(result['state'],'Private audio')

    @patch('privacy.screen',return_value={'segments':[{'text':'work'}]})
    @patch('transcription.run',return_value={})
    def test_single_delivery_and_pause(self,run,screen):
        self.live.phone('phone','accept',self.request)
        self.send()
        self.assertNotIn('audio',self.poll('other'))
        self.assertEqual(self.live.take_audio('phone',self.request['request']),self.pcm)
        self.assertIsNone(self.live.take_audio('phone',self.request['request']))
        self.assertNotIn('audio',self.poll())
        self.send()
        self.session['revision']+=1
        self.assertTrue(self.poll()['ended'])

    def test_presence_and_session_permission(self):
        self.live.phone('phone','decline',self.request)
        self.session['sharing']=False
        self.assertEqual(self.live.presence('Sales'),{'demo':False})
        self.assertEqual(self.live.presence('Support'),{})
        with self.assertRaises(Problem):
            self.live.dashboard('/listen','owner','admin',None,dict(username='demo'))
        self.assertIsNone(self.live.link)
        self.session['sharing']=True
        self.assertEqual(self.live.presence(None),{'demo':True})
        self.session['last_seen']-=15
        self.assertEqual(self.live.presence(None),{})

    @patch('engine.score_speech',return_value={'events':[{'rule':'ownership'}]})
    @patch('privacy.screen')
    @patch('transcription.run',return_value={})
    def test_auto_review_without_listener(self,run,screen,score):
        from unittest.mock import Mock
        self.live.link=None
        self.session['role']='Sales'
        self.live.staff.statuses={}
        self.live.staff.save_review=Mock()
        def send():
            return self.live.screen('phone',None,self.pcm,'mixed','mic-123456789012')
        for state in ('private','uncertain'):
            screen.return_value=dict(paused=True,state=state)
            send()
        score.assert_not_called()
        screen.return_value=dict(segments=[dict(speaker='Excerpt',text='I will email you today.')])
        send()
        self.live.scorer.submit(lambda: None).result(timeout=3)
        self.live.staff.save_review.assert_called_once_with('demo','mic-123456789012',score.return_value)
        self.live.staff.save_review.reset_mock()
        def end(*args):
            self.session['revision']+=1
            return score.return_value
        score.side_effect=end
        send()
        self.live.scorer.submit(lambda: None).result(timeout=3)
        self.live.staff.save_review.assert_not_called()
        self.session['sharing']=False
        with self.assertRaises(Problem):
            send()
