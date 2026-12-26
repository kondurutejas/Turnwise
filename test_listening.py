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
        self.session=dict(username='demo',state='active',department='Sales',expires=time.monotonic()+90,revision=1)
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
        self.assertIn('Personal',result['state'])

    @patch('privacy.screen',return_value={'segments':[{'text':'work'}]})
    @patch('transcription.run',return_value={})
    def test_single_delivery_and_pause(self,run,screen):
        self.live.phone('phone','accept',self.request)
        self.send()
        self.assertNotIn('audio',self.poll('other'))
        self.assertIn('audio',self.poll())
        self.assertNotIn('audio',self.poll())
        self.send()
        self.session['revision']+=1
        self.assertTrue(self.poll()['ended'])
