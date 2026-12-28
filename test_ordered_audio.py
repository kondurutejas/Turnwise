import asyncio
import threading
import time
import unittest
from unittest.mock import Mock
import livekit_audio
import test_listening

class OrderedAudio(unittest.IsolatedAsyncioTestCase):
    async def test_parallel_but_ordered(self):
        ready=asyncio.Queue()
        released=[]
        second=threading.Event()
        listener=Mock()
        def check(key,revision,pcm,generation):
            if pcm==b'1':
                if not second.wait(2):
                    raise TimeoutError()
            else:
                second.set()
            return pcm
        listener.prepare_cloud.side_effect=check
        def publish(key,req,pcm,mode,block,prepared):
            released.append((pcm,prepared))
        listener.screen.side_effect=publish
        runner=asyncio.create_task(livekit_audio.ordered_cloud(listener,'phone',1,ready))
        try:
            for i in (1,2):
                await ready.put((time.monotonic(),'request',i,str(i).encode(),0))
            for _ in range(100):
                if len(released)==2:break
                await asyncio.sleep(0.01)
            self.assertEqual(released,[(b'1',(0,1,b'1')),(b'2',(0,1,b'2'))])
        finally:
            runner.cancel()
            await asyncio.gather(runner,return_exceptions=True)

    def test_pause_invalidates_inflight(self):
        t=test_listening.LiveTest()
        t.setUp()
        t.live.phone('phone','accept',t.request)
        monitor=t.live.staff.monitor
        old=monitor.generation
        monitor.manual(True)
        monitor.manual(False)
        decision={'segments':[{'text':'invoice'}]}
        t.live.screen('phone',None,t.pcm,'mixed','mic-1',prepared=(old,1,decision))
        self.assertIsNone(t.live.take_audio('phone',t.request['request']))
