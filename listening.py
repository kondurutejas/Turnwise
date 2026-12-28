from collections import deque
from concurrent.futures import ThreadPoolExecutor
"""One consent-bound stream per Mac. Only a fresh, screened block can be consumed."""
import numpy as np
import secrets
import time
import threading
import engine
import transcription
import privacy


class Listening:
    def __init__(self, staff):
        self.staff = staff
        self.scorer = ThreadPoolExecutor(max_workers=1)
        self.slots = threading.BoundedSemaphore(4)
        self.link = None

    @staticmethod
    def online(session, now):
        return (session['state']=='active' and now < session['expires']
                and now-session.get('last_seen',0)<10)

    def presence(self, department):
        with self.staff.guard:
            now=time.monotonic()
            available=self.staff.monitor.read()['state']!='paused'
            return {s['username']:bool(s.get('sharing') and available)
                    for s in self.staff.sessions.values()
                    if (not department or department==s['department']) and self.online(s,now)}

    def current(self):
        link = self.link
        if link:
            now = time.monotonic()
            session = self.staff.sessions.get(link['employee'])
            if (not session or not self.online(session,now) or not session.get('sharing') or session['revision'] != link['revision']
                    or now >= min(session['expires'],link['until'],link['listener_until'])
                    or not self.staff.monitor.active(link['generation'])
                    or (link['accepted'] and now >= link['phone_until'])):
                self.link = None
        return self.link

    def dashboard(self, path, owner, login, department, data):
        from employee_api import Problem
        with self.staff.guard:
            link = self.current()
            now = time.monotonic()
            if path == '/listen':
                if link:
                    raise Problem('A request is already open. Stop it first.',409)
                for employee, session in self.staff.sessions.items():
                    if (session['username']==data['username'] and self.online(session,now) and (not department or department==session['department'])):
                        break
                else:
                    raise Problem('Employee offline or work session inactive.',409)
                if not session.get('sharing'):
                    raise Problem('Live listening is off for this session.',403)
                generation = self.staff.monitor.generation
                if not self.staff.monitor.active(generation):
                    raise Problem('Mac privacy pause is on.',409)
                self.link = dict(employee=employee,owner=owner,login=login,revision=session['revision'],
                                 generation=generation,request=secrets.token_urlsafe(18),until=now+45,
                                 listener_until=now+6,accepted=False,state='Connecting to employee…')
                return {'request':self.link['request']}
            if not link or link['owner']!=owner or data.get('request')!=link['request']:
                return dict(ended=True)
            if path=='/stop':
                self.link=None
                return dict(ended=True)
            link['listener_until']=now+6
            return dict(state=link['state'],peak=link.get('peak'))

    def take_audio(self, employee, request):
        """Give the relay one screened block only while its manager request is live."""
        with self.staff.guard:
            link = self.current()
            if (not link or link['employee'] != employee or link['request'] != request
                    or not link.get('accepted')):
                return None
            pending = link.get('pending')
            while pending:
                deadline, audio = pending.popleft()
                if time.monotonic() < deadline:
                    return audio
            return None

    def phone(self,key,action,data):
        with self.staff.guard:
            if action=='invitation':
                self.staff.session(key)['last_seen']=time.monotonic()
            link=self.current()
            if not link or link['employee']!=key:
                return {}
            if action!='invitation' and data.get('request')!=link['request']:
                return {}
            if action=='decline':
                self.link=None
                return {}
            now=time.monotonic()
            if action=='accept' and not link['accepted']:
                link.update(accepted=True,until=now+300,state='Screening live audio')
            link['phone_until']=now+7
            return {k:link[k] for k in ('request','login','accepted','state')}

    def prepare_cloud(self,key,revision,pcm,generation):
        """Run independent cloud checks. Only screen() can release audio."""
        with self.staff.guard:
            session=self.staff.sessions.get(key)
            if (not session or session["revision"]!=revision or not session.get("sharing")
                    or not self.online(session,time.monotonic())
                    or not self.staff.monitor.active(generation)):
                return {"paused":True,"state":"uncertain"}
        try:
            raw=transcription.run(pcm,"mixed",live=True)
            raw["live"]=True
            return privacy.screen(raw,engine.ollama,engine.MODEL)
        except (ValueError,OSError,RuntimeError,KeyError,TypeError):
            return {"paused":True,"state":"unavailable"}

    def screen(self,key,request,pcm,mode,block_id=None,*,prepared=None):
        from employee_api import Problem
        staff=self.staff
        with staff.guard:
            session=staff.sessions.get(key)
            if (not session or not self.online(session,time.monotonic()) or not session.get('sharing')
                    or len(pcm) not in (*range(9600,64001,640),*range(115200,128001,640),*range(172800,192001,640),80000,256000) or len(pcm)%2):
                raise Problem('Sharing ended.',409)
            revision=session['revision']
            link=self.current()
            if not (link and link['employee']==key and link['accepted'] and link['request']==request):
                if not block_id:
                    raise Problem('Sharing ended.',409)
                link=None
            previous = link.pop("context",None) if link else None
            if prepared is None and not staff.compute.acquire(False):
                if link:
                    link['state']='Server busy · audio withheld'
                return {'busy':True}
            if link:
                link['peak']=int(np.max(np.abs(np.frombuffer(pcm,dtype='<i2').astype(np.int32))))
                link['state']='Screening live audio'
        started=time.monotonic()
        token=staff.monitor.begin()
        def active():
            return (staff.sessions.get(key) is session and session['revision']==revision
                    and self.online(session,time.monotonic()) and staff.monitor.active(token))
        try:
            if token is None:
                return {}
            if prepared is not None:
                generation,revision_at_capture,result=prepared
                if generation!=token or revision_at_capture!=revision:
                    return {}
            else:
                raw=transcription.run(pcm,mode,live=True)
                raw["live"]=True
                if previous and started-previous[0]<3.2:
                    raw['previous_work']=previous[1]
                result=privacy.screen(raw,engine.ollama,engine.MODEL)
            with staff.guard:
                if not active():
                    return {}
                result=staff.monitor.finish(token,result)
                work=result.get('segments') and not result.get('paused')
                if block_id:
                    staff.statuses[session['department']]='work' if work else result.get('state','uncertain')
                if link and self.current() is link:
                    if time.monotonic()-started>30:
                        link['state']='Screening delayed · audio withheld'
                    elif work:
                        link['state']='Work audio cleared'
                        link["context"]=(time.monotonic(),result["segments"][-1]["text"][-160:])
                        link.setdefault('pending',deque(maxlen=3)).append((time.monotonic()+6,pcm))
                    else:
                        # A quiet or ambiguous next block must never be sent, but
                        # should not truncate a previously cleared phrase.
                        if result.get('state')!='uncertain':
                            link['cutoff']=link.get('cutoff',0)+1
                            link.pop('pending',None)
                        link.pop('context',None)
                        link['state']=('Private audio' if result.get('state')=='private'
                                       else 'Screening unavailable · audio withheld' if result.get('state')=='unavailable'
                                       else 'Unclear audio · withheld')
            if work and block_id:
                segments=result['segments']
                if len({part['speaker'] for part in segments})!=1:
                    return {}
                words=' '.join(' '.join(part['text'].split()) for part in segments)
                def score_later():
                    try:
                        with staff.guard:
                            if not active():
                                return
                        review=engine.score_speech(session['role'],words)
                        with staff.guard:
                            if active() and review.get('events'):
                                staff.save_review(session['username'],block_id,review)
                    finally:
                        self.slots.release()
                if block_id.startswith('mic-'):
                    if self.slots.acquire(False):
                        self.scorer.submit(score_later)
                    return {}
                review=engine.score_speech(session['role'],words)
                with staff.guard:
                    if active() and review.get('events'):
                        staff.save_review(session['username'],block_id,review)
                        return {'scored':True}
        except (ValueError,OSError,TypeError,KeyError):
            with staff.guard:
                if link and self.current() is link:
                    link["state"]="Screening unavailable · audio withheld"
            return {'scored':False}
        finally:
            if token is not None and staff.monitor.read()['state']=='checking':
                staff.monitor.finish(token,{'paused':True})
            if prepared is None:
                staff.compute.release()
        return {}
