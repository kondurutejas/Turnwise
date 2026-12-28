"""LiveKit token grants and Mac-side screening relay for employee audio."""
import asyncio
import numpy as np
import hashlib
import secrets
import struct
import threading
import time
from datetime import timedelta

from livekit import rtc

import livekit_config
import cloud_models

TOPIC = "turnwise-audio-v1"
HEADER = struct.Struct("!4sQHH")
MAGIC = b"TWA1"
CHUNK_BYTES = 12000
BLOCK_BYTES = 256000
RATE = 16000
FRAME_BYTES = 640  # 20 ms, mono, 16-bit PCM at 16 kHz


def rooms(username, revision, key, request=""):
    label = hashlib.sha256(username.encode()).hexdigest()[:20]
    suffix = hashlib.sha256(f"{key}:{revision}".encode()).hexdigest()[:32]
    return "tw-in-" + label + "-" + suffix, "tw-out-" + label + "-" + suffix + "-" + request


def employee_token(staff, key):
    from employee_api import Problem

    with staff.guard:
        session = staff.session(key)
        if session["state"] != "active" or not session.get("sharing"):
            raise Problem("Start a work session first.", 409)
        username, name, revision = session["username"], session["name"], session["revision"]
    input_room, _ = rooms(username, revision, key)
    identity = "employee-" + hashlib.sha256(username.encode()).hexdigest()[:20]
    config = livekit_config.token(
        identity, name, input_room, publish=True, subscribe=False,
        ttl=timedelta(hours=8),
    )
    return {**config, "room": input_room}


def manager_token(staff, owner, login, request):
    from employee_api import Problem

    with staff.guard:
        link = staff.listening.current()
        if not link or link["owner"] != owner or link["request"] != request:
            raise Problem("Live listening request ended.", 409)
        session = staff.sessions.get(link["employee"])
        if not session or session["revision"] != link["revision"]:
            raise Problem("Employee session ended.", 409)
        _, output_room = rooms(session["username"], session["revision"], link["employee"], request)
        name = session["name"]
    identity = "manager-" + secrets.token_hex(12)
    config = livekit_config.token(
        identity, login, output_room, publish=False, subscribe=True,
        ttl=timedelta(minutes=10),
    )
    return {**config, "room": output_room}


async def ordered_cloud(listener,key,revision,ready):
    """Overlap at most two checks per phone and publish in capture order."""
    pending=asyncio.Queue()
    slots=asyncio.Semaphore(2)
    async def start_checks():
        while True:
            await slots.acquire()
            item=await ready.get()
            stamp,request,sequence,pcm,generation=item
            if time.monotonic()-stamp>8:
                slots.release()
                continue
            task=asyncio.create_task(asyncio.to_thread(
                listener.prepare_cloud,key,revision,pcm,generation))
            pending.put_nowait((item,task))
    producer=asyncio.create_task(start_checks())
    try:
        while True:
            (stamp,request,sequence,pcm,generation),task=await pending.get()
            try:
                result=await task
                if time.monotonic()-stamp>8:
                    result={"paused":True,"state":"unavailable"}
                await asyncio.to_thread(listener.screen,key,request,pcm,"mixed",
                                        "mic-"+str(sequence),prepared=(generation,revision,result))
            except Exception as exc:
                print("Screening withheld",type(exc).__name__,flush=True)
            finally:
                slots.release()
    finally:
        producer.cancel()
        tasks=[producer]
        while not pending.empty():
            _,task=pending.get_nowait()
            task.cancel()
            tasks.append(task)
        await asyncio.gather(*tasks,return_exceptions=True)


class Relay:
    def __init__(self, staff):
        self.staff = staff
        self.thread = None

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.thread = threading.Thread(target=self._thread_main, daemon=True)
        self.thread.start()

    def _thread_main(self):
        try:
            asyncio.run(self._watch())
        except Exception as exc:
            print("LiveKit relay stopped (" + type(exc).__name__ + ").", flush=True)

    async def _watch(self):
        tasks = {}
        print("LiveKit screened-audio relay ready.", flush=True)
        while True:
            with self.staff.guard:
                active = {
                    key: (session["username"], session["revision"])
                    for key, session in self.staff.sessions.items()
                    if self.staff.listening.online(session,time.monotonic()) and session.get("sharing")
                }
            for key, identity in active.items():
                existing = tasks.get(key)
                if existing and existing[0] != identity:
                    existing[1].cancel()
                    tasks.pop(key, None)
                    existing = None
                if not existing:
                    task = asyncio.create_task(self._employee(key, *identity))
                    tasks[key] = (identity, task)
            for key, (_, task) in list(tasks.items()):
                if key not in active:
                    task.cancel()
                    tasks.pop(key, None)
                elif task.done():
                    tasks.pop(key, None)
            await asyncio.sleep(0.5)

    async def _employee(self, key, username, revision):
        input_room, output_room = rooms(username, revision, key)
        label = hashlib.sha256(username.encode()).hexdigest()[:20]
        relay_identity = "turnwise-relay-" + label
        url, api_key, secret = livekit_config.load()
        incoming_jwt = livekit_config.token(
            relay_identity, "Turnwise screening relay", input_room,
            publish=False, subscribe=True, ttl=timedelta(hours=8),
        )["token"]
        incoming = rtc.Room()
        packets = asyncio.Queue(maxsize=256)

        def on_data(packet):
            participant = packet.participant
            expected = "employee-" + label
            if participant and participant.identity == expected and packet.topic == TOPIC:
                try:
                    packets.put_nowait((time.monotonic(), packet.data))
                except asyncio.QueueFull:
                    pass

        incoming.on("data_received", on_data)
        async def playback():
            outgoing = source = published_request = None
            try:
                while True:
                    await asyncio.sleep(0.025)
                    with self.staff.guard:
                        link = self.staff.listening.current()
                        if not link or link["employee"] != key or not link["accepted"]:
                            continue
                        request = link["request"]
                    if request != published_request:
                        if source:
                            source.clear_queue()
                            await source.aclose()
                        if outgoing:
                            await outgoing.disconnect()
                        published_request = request
                        outgoing_jwt = livekit_config.token(
                            relay_identity, "Turnwise screening relay", output_room + request,
                            publish=True, subscribe=False, ttl=timedelta(minutes=2)
                        )["token"]
                        outgoing = rtc.Room()
                        await outgoing.connect(url, outgoing_jwt)
                        source = rtc.AudioSource(RATE, 1, queue_size_ms=100)
                        track = rtc.LocalAudioTrack.create_audio_track("screened-work-audio", source)
                        publication = await outgoing.local_participant.publish_track(track)
    
                    with self.staff.guard:
                        current = self.staff.listening.current()
                        if not current or current["request"] != request:
                            continue
                        cutoff = current.get("cutoff", 0)
                    safe = self.staff.listening.take_audio(key, request)
                    if not safe:
                        continue
                    # Leave normal speech linear and limit only the loudest peaks.
                    samples = np.frombuffer(safe, dtype="<i2").astype(np.float32)
                    gain = min(4.0, 23000 / max(1, float(np.percentile(np.abs(samples), 99.9))))
                    amplified = samples * gain
                    level = np.abs(amplified)
                    limited = np.where(level <= 24000, level, 24000+8000*np.tanh((level-24000)/8000))
                    safe = (np.sign(amplified)*limited).astype("<i2").tobytes()
                    for at in range(0, len(safe), FRAME_BYTES):
                        with self.staff.guard:
                            current = self.staff.listening.current()
                            if (not current or current["request"] != request or not current["accepted"]
                                    or current.get("cutoff", 0) != cutoff):
                                source.clear_queue()
                                break
                        frame_data = safe[at:at + FRAME_BYTES]
                        if len(frame_data) != FRAME_BYTES:
                            break
                        frame = rtc.AudioFrame(frame_data, RATE, 1, FRAME_BYTES // 2)
                        await source.capture_frame(frame)
            finally:
                if source:
                    source.clear_queue()
                    await source.aclose()
                if outgoing:
                    await outgoing.disconnect()

        ready = asyncio.Queue(maxsize=6)

        async def screen_ready():
            if cloud_models.ACTIVE:
                await ordered_cloud(self.staff.listening,key,revision,ready)
                return
            while True:
                stamp,request,sequence,pcm,generation=await ready.get()
                if time.monotonic()-stamp>8 or not self.staff.monitor.active(generation):
                    continue
                with self.staff.guard:
                    session=self.staff.sessions.get(key)
                    if not session or session["revision"]!=revision:
                        return
                try:
                    await asyncio.to_thread(self.staff.listening.screen,key,request,pcm,
                                            "mixed","mic-"+str(sequence))
                except Exception as exc:
                    print("Live screening failed",type(exc).__name__,flush=True)

        processor = asyncio.create_task(screen_ready())
        writer = asyncio.create_task(playback())
        writer.add_done_callback(lambda task: packets.put_nowait((0,None)) if not task.cancelled() and not packets.full() else None)
        try:
            await incoming.connect(url, incoming_jwt)
            chunks = {}
            started = {}
            while True:
                received, payload = await packets.get()
                if writer.done():
                    await writer
                    return
                if time.monotonic()-received > 6:
                    continue
                now = time.monotonic()
                for sequence, stamp in list(started.items()):
                    if now - stamp > 12:
                        started.pop(sequence, None)
                        chunks.pop(sequence, None)
                if len(payload) <= HEADER.size:
                    continue
                try:
                    magic, sequence, index, count = HEADER.unpack_from(payload)
                except struct.error:
                    continue
                if magic != MAGIC or not 1 <= count <= 32 or index >= count:
                    continue
                group = chunks.setdefault(sequence, {})
                started.setdefault(sequence, now)
                if len(group) >= count and index not in group:
                    continue
                group[index] = payload[HEADER.size:]
                if len(group) != count:
                    continue
                pcm = b"".join(group[i] for i in range(count))
                chunks.pop(sequence, None)
                started.pop(sequence, None)
                if len(pcm) not in (*range(9600,64001,640),80000, 128000, BLOCK_BYTES):
                    continue

                with self.staff.guard:
                    link = self.staff.listening.current()
                    request = (link["request"] if link and link["employee"] == key
                               and link.get("accepted") else "")
                await ready.put((received,request,sequence,pcm,self.staff.monitor.generation))
        finally:
            processor.cancel()
            await asyncio.gather(processor,return_exceptions=True)
            writer.cancel()
            await asyncio.gather(writer, return_exceptions=True)
            await incoming.disconnect()


def start(staff):
    relay = Relay(staff)
    relay.start()
    return relay
