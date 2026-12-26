"""One consent-bound stream per Mac. Only a fresh, screened block can be consumed."""
import base64
import secrets
import time
import threading
import engine
import transcription
import privacy


class Listening:
    def __init__(self, staff):
        self.staff = staff
        self.link = None

    def current(self):
        link = self.link
        if link:
            now = time.monotonic()
            session = self.staff.sessions.get(link['employee'])
            if (not session or session['revision'] != link['revision']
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
                    if (session['username']==data['username'] and session['state']=='active'
                            and session['expires']>now and (not department or department==session['department'])):
                        break
                else:
                    raise Problem('Employee offline or work session inactive.',409)
                generation = self.staff.monitor.generation
                if not self.staff.monitor.active(generation):
                    raise Problem('Mac privacy pause is on.',409)
                self.link = dict(employee=employee,owner=owner,login=login,revision=session['revision'],
                                 generation=generation,request=secrets.token_urlsafe(18),until=now+45,
                                 listener_until=now+6,accepted=False,state='Waiting for employee consent')
                return {'request':self.link['request']}
            if not link or link['owner']!=owner or data.get('request')!=link['request']:
                return dict(ended=True)
            if path=='/stop':
                self.link=None
                return dict(ended=True)
            link['listener_until']=now+6
            result=dict(state=link['state'])
            block=link.pop('block',None)
            if block and now < block[0]:
                result['audio']=base64.b64encode(block[1]).decode()
            return result

    def phone(self,key,action,data):
        with self.staff.guard:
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

    def expire(self, request, deadline):
        with self.staff.guard:
            link = self.current()
            if link and link['request']==request and link.get('block',(None,))[0]==deadline:
                link.pop('block',None)

    def screen(self,key,request,pcm,mode):
        from employee_api import Problem
        with self.staff.guard:
            link=self.current()
            if (not link or link['employee']!=key or not link['accepted']
                    or link['request']!=request or not 240000<=len(pcm)<=300000 or len(pcm)%2):
                raise Problem('Sharing ended.',409)
            if not self.staff.compute.acquire(False):
                link['state']='Mac busy · audio withheld'
                return {}
            link.pop('block',None)
        started=time.monotonic()
        state='Unclear · audio withheld'
        try:
            raw=transcription.run(pcm,mode,live=True)
            result=privacy.screen(raw,engine.ollama,engine.MODEL)
            if result.get('state')=='private':
                state='Personal conversation · listening blocked'
            elif result.get('segments') and not result.get('paused'):
                state='Work audio cleared'
        except (ValueError,OSError,TypeError,KeyError):
            pass
        finally:
            self.staff.compute.release()
        with self.staff.guard:
            if self.current() is link:
                if time.monotonic()-started>15:
                    state='Screening delayed · audio withheld'
                link['state']=state
                if state=='Work audio cleared':
                    deadline=time.monotonic()+2
                    link['block']=(deadline,pcm)
                    timer=threading.Timer(2,self.expire,args=(request,deadline))
                    timer.daemon=True
                    timer.start()
        return {}
