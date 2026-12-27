import { Room, RoomEvent, Track } from 'livekit-client';

window.TurnwiseAudio = {
  async connect(url, token, onState) {
    const room = new Room({ adaptiveStream: true, dynacast: true });
    const sink = document.getElementById('audioSink');
    const attached = new Map();
    room.on(RoomEvent.TrackSubscribed, (track, publication) => {
      if (track.kind !== Track.Kind.Audio) return;
      const element = track.attach();
      element.autoplay = true;
      element.playsInline = true;
      element.setAttribute('aria-label', 'Screened employee audio');
      sink.append(element);
      attached.set(publication.trackSid, element);
      element.play().then(() => onState('Playing screened work audio'))
        .catch(() => onState('Tap Listen again to enable audio'));
    });
    room.on(RoomEvent.TrackUnsubscribed, (track, publication) => {
      track.detach().forEach(element => element.remove());
      attached.delete(publication.trackSid);
    });
    room.on(RoomEvent.Disconnected, () => onState('LiveKit connection ended'));
    await room.connect(url, token);
    return {
      async disconnect() {
        for (const element of attached.values()) element.remove();
        attached.clear();
        await room.disconnect();
      },
    };
  },
};
