import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:livekit_client/livekit_client.dart';
import 'package:record/record.dart';

import 'api.dart';
import 'cloud_pin.dart';

const ink = Color(0xff142e39),
    teal = Color(0xff006e61),
    paper = Color(0xfff2f6f5),
    muted = Color(0xff56706f);
const gap = SizedBox(height: 16);
void main() => runApp(const Turnwise());

class Turnwise extends StatelessWidget {
  final EmployeeApi? api;
  const Turnwise({super.key, this.api});
  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false,
    title: 'Turnwise',
    theme: ThemeData(
      useMaterial3: true,
      scaffoldBackgroundColor: paper,
      colorScheme: ColorScheme.fromSeed(
        seedColor: teal,
        primary: teal,
        surface: Colors.white,
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, 52),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: Color(0xffcedcda)),
        ),
      ),
    ),
    home: Coach(api: api),
  );
}

Widget heading(String s, {double size = 23, Color color = ink}) => Text(
  s,
  style: TextStyle(
    fontSize: size,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.6,
    color: color,
  ),
);
Widget note(String s, {Color color = muted}) =>
    Text(s, style: TextStyle(height: 1.5, color: color, fontSize: 14));
Widget box(List<Widget> items, {Color color = Colors.white}) => Container(
  decoration: BoxDecoration(
    color: color,
    borderRadius: BorderRadius.circular(22),
  ),
  padding: const EdgeInsets.all(19),
  child: Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: items,
  ),
);
Widget brand() => Row(
  children: [
    const CircleAvatar(
      backgroundColor: teal,
      foregroundColor: Colors.white,
      child: Icon(Icons.graphic_eq_rounded),
    ),
    const SizedBox(width: 10),
    heading('Turnwise', size: 21),
  ],
);
String clock(int n) => [
  n ~/ 3600,
  n ~/ 60 % 60,
  n % 60,
].map((v) => '$v'.padLeft(2, '0')).join(':');

class Coach extends StatefulWidget {
  final EmployeeApi? api;
  const Coach({super.key, this.api});
  @override
  State<Coach> createState() => _CoachState();
}

class _CoachState extends State<Coach> with WidgetsBindingObserver {
  late final api = widget.api ?? EmployeeApi();
  final vpn = TextEditingController(),
      user = TextEditingController(),
      pass = TextEditingController();
  AudioRecorder? mic;
  Room? liveRoom;
  StreamSubscription<Uint8List>? stream;
  BytesBuilder bytes = BytesBuilder();
  Timer? tick;
  Data? today;
  int generation = 0, seconds = 0;
  String liveId = '';
  bool allowLive = false;
  bool polling = false, sending = false;
  bool recording = false,
      waiting = false,
      changing = false,
      hide = true,
      localPause = false,
      endPending = false,
      background = false;
  String message = '';
  bool get active => today?['state'] == 'active' && !localPause;
  bool get paused => today?['state'] == 'paused' || localPause;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (active && mounted) {
        setState(() => seconds++);
        if (!background && !changing && !waiting && seconds.isEven)
          checkInvitation();
        if (recording && seconds % 10 == 0) refreshToday();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    tick?.cancel();
    stream?.cancel();
    mic?.dispose();
    liveRoom?.disconnect();
    liveRoom?.dispose();
    vpn.dispose();
    user.dispose();
    pass.dispose();

    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.detached) {
      background = true;
      if (active) {
        if (changing) {
          endPending = true;
          discard();
        } else {
          control('end');
        }
      }
    } else if (state == AppLifecycleState.resumed) {
      background = false;
      if (today != null && !changing && !localPause && !waiting && !recording)
        control('today');
    }
  }

  Future<void> decline(String id) async {
    try {
      await api.send('decline', data: {'request': id});
    } catch (_) {}
  }

  Future<void> checkInvitation() async {
    if (polling) return;
    polling = true;
    final ticket = generation;
    try {
      final d = await api
          .send('invitation')
          .timeout(const Duration(seconds: 4));
      if (!mounted || ticket != generation || !active || background || changing)
        return;
      if (liveId.isNotEmpty) {
        if (d['request'] != liveId || d['accepted'] != true) {
          pendingBlocks.clear();
          bytes.clear();
          setState(() => liveId = api.liveRequest = '');
        }
      } else if (d['request'] != null && recording && allowLive) {
        final approved = await api.send(
          'accept',
          data: {'request': d['request']},
        );
        if (!mounted ||
            ticket != generation ||
            background ||
            !active ||
            approved['accepted'] != true)
          return;
        pendingBlocks.clear();
        bytes.clear();
        setState(() {
          liveId = api.liveRequest = d['request'];
        });
      }
    } catch (_) {
      if (mounted && ticket == generation) await control('end');
    } finally {
      polling = false;
    }
  }

  final pendingBlocks = <Uint8List>[];
  Future<void> shareBlock(Uint8List block, int ticket) async {
    if (sending) {
      if (pendingBlocks.length >= 4) {
        await control('end');
        if (mounted) setState(() => message = 'Network too slow for live sharing. Please reconnect.');
        return;
      }
      pendingBlocks.add(block);
      return;
    }
    sending = true;
    try {
      final room = liveRoom;
      if (room == null) throw ApiFailure('Live audio connection is closed.');
      final participant = room.localParticipant;
      if (participant == null) throw ApiFailure('LiveKit room is not ready.');
      const chunkSize = 12000;
      final sequence = DateTime.now().microsecondsSinceEpoch;
      final count = (block.length + chunkSize - 1) ~/ chunkSize;
      for (var index = 0; index < count; index++) {
        if (ticket != generation || !recording) return;
        final start = index * chunkSize;
        final end = start + chunkSize < block.length
            ? start + chunkSize
            : block.length;
        final header = ByteData(16)
          ..setUint32(0, 0x54574131, Endian.big)
          ..setUint64(4, sequence, Endian.big)
          ..setUint16(12, index, Endian.big)
          ..setUint16(14, count, Endian.big);
        final packet = Uint8List(16 + end - start)
          ..setRange(0, 16, header.buffer.asUint8List())
          ..setRange(16, 16 + end - start, block, start);
        await participant.publishData(
          packet,
          reliable: true,
          topic: 'turnwise-audio-v1',
        );
      }
    } catch (_) {
      if (mounted && ticket == generation) {
        await control('end');
        if (mounted)
          setState(() => message = 'Connection lost. Sharing stopped.');
      }
    } finally {
      sending = false;
      if (pendingBlocks.isNotEmpty && recording && mounted && !background) {
        shareBlock(pendingBlocks.removeAt(0), generation);
      }
    }
  }

  Future<void> discard() async {
    if (liveId.isNotEmpty) {
      decline(liveId);
      liveId = '';
      api.liveRequest = '';
    }
    generation++;
    waiting = false;
    recording = false;
    pendingBlocks.clear();
    bytes.clear();

    final recorder = mic;
    mic = null;
    final sub = stream;
    stream = null;
    if (sub != null) {
      try {
        await sub.cancel();
      } catch (_) {}
    }
    try {
      await recorder?.cancel();
      await recorder?.dispose();
    } catch (_) {}
    final room = liveRoom;
    liveRoom = null;
    if (room != null) {
      try {
        await room.disconnect();
        await room.dispose();
      } catch (_) {}
    }
  }

  void failure(Object e) {
    if (e is ApiFailure && e.status == 401) {
      discard();
      today = null;
      api.token = '';
      pass.clear();
    }
    message = e is ApiFailure
        ? e.message
        : 'Could not complete the action. Please try again.';
  }

  void sync(Data d) {
    today = d;
    allowLive = d['sharing'] == true;
    seconds = d['seconds'];
  }

  Future<void> refreshToday() async {
    if (!recording || changing || background) return;
    try {
      final d = await api.send('today');
      if (mounted && recording && active && !changing) setState(() => sync(d));
    } catch (_) {}
  }

  Future<void> control(String action) async {
    if (changing) return;
    final stop = ['end', 'logout'].contains(action);
    setState(() {
      changing = true;
      message = '';
      if (stop) localPause = true;
    });
    if (stop) {
      discard();
      if (mounted) setState(() {});
    }
    try {
      if (action == 'login') {
        api.server = vpn.text.trim();
      }
      final starting = action == 'start' || action == 'resume';
      if (starting) {
        final recorder = mic ??= AudioRecorder();
        if (!await recorder.hasPermission()) {
          allowLive = false;
          throw ApiFailure(
            'Microphone permission is required for live sharing.',
          );
        }
        if (!mounted || background) return;
      }
      final d = await api.send(
        action,
        data: action == 'login'
            ? {'username': user.text.trim(), 'password': pass.text}
            : starting
            ? {'sharing': true}
            : null,
      );
      if (!mounted) return;
      if (action == 'logout') {
        today = null;

        user.clear();
        pass.clear();
      } else {
        sync(d);
        if (action == 'login') {
          pass.clear();
        }
      }
      localPause = false;
      if (starting && active && !background) await startRecording();
    } catch (e) {
      failure(e);
      if (stop && today != null) {
        message = 'Capture stopped on this device. Reconnect and tap End session again.';
      }
    } finally {
      if (mounted) setState(() => changing = false);
    }
    final mustEnd = endPending || background;
    endPending = false;
    if (mounted && mustEnd && active && action != 'end') {
      await control('end');
    }
  }

  Future<void> startRecording() async {
    if (!allowLive || !active || background) {
      endPending = true;
      return;
    }
    final ticket = ++generation;
    setState(() {
      waiting = true;

      message = '';
    });
    try {
      final recorder = mic ??= AudioRecorder();
      if (!await recorder.hasPermission()) {
        throw ApiFailure('Allow microphone access in Settings.');
      }
      if (!active || background || ticket != generation) return;
      final credentials = await api.send('livekit-token');
      final room = Room();
      await room.connect(credentials['url'] as String, credentials['token'] as String);
      if (!active || background || ticket != generation) {
        await room.disconnect();
        await room.dispose();
        return;
      }
      liveRoom = room;
      final audio = await recorder.startStream(
        const RecordConfig(
          encoder: AudioEncoder.pcm16bits,
          numChannels: 1,
          sampleRate: 16000,
        ),
      );
      if (ticket != generation || !active || background) {
        await recorder.cancel();
        return;
      }
      pendingBlocks.clear();
      bytes.clear();
      recording = true;
      stream = audio.listen(
        (chunk) {
          if (ticket != generation || !recording) return;
          bytes.add(chunk);
          // Prefer a quiet 20 ms frame near the end of each two-second window.
          while (bytes.length >= 64000) {
            final buffered = bytes.takeBytes();
            final pcm = ByteData.sublistView(buffered);
            var blockSize = 64000;
            var minimum = double.infinity;
            for (var end = 64000; end >= 57600; end -= 640) {
              var energy = 0;
              for (var i = end - 640; i < end; i += 2) {
                final sample = pcm.getInt16(i, Endian.little);
                energy += sample * sample;
              }
              if (energy < minimum) {
                minimum = energy.toDouble();
                blockSize = end;
              }
            }
            bytes.add(Uint8List.sublistView(buffered, blockSize));
            shareBlock(Uint8List.sublistView(buffered, 0, blockSize), ticket);
          }
        },
        onDone: () {
          if (mounted && ticket == generation && recording) control('end');
        },
        onError: (_) {
          if (mounted && ticket == generation) {
            control('end');
          }
        },
      );
    } catch (e) {
      endPending = true;
      if (mounted && ticket == generation) {
        liveId = '';
        failure(e);
      }
    } finally {
      if (mounted && ticket == generation) setState(() => waiting = false);
    }
  }

  Widget login() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      brand(),
      const SizedBox(height: 24),
      heading('Employee sign in', size: 32),
      const SizedBox(height: 8),
      note(cloudHost.isEmpty ? 'Connect to your team’s Turnwise Mac.' : 'Connect to your team’s Turnwise server.'),
      gap,
      if (cloudHost.isEmpty) TextField(
        controller: vpn,
        enabled: !changing,
        autocorrect: false,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: const InputDecoration(
          labelText: 'Mac NetBird IP (remote only)',
          helperText: 'Leave blank for simulator or USB.',
          prefixIcon: Icon(Icons.vpn_lock_outlined),
        ),
      ),
      const SizedBox(height: 28),
      TextField(
        controller: user,
        autocorrect: false,
        enableSuggestions: false,
        decoration: const InputDecoration(
          labelText: 'Employee ID',
          prefixIcon: Icon(Icons.badge_outlined),
        ),
      ),
      gap,
      TextField(
        controller: pass,
        obscureText: hide,
        autocorrect: false,
        enableSuggestions: false,
        decoration: InputDecoration(
          labelText: 'Passphrase',
          prefixIcon: const Icon(Icons.lock_outline),
          suffixIcon: IconButton(
            onPressed: () => setState(() => hide = !hide),
            icon: Icon(
              hide ? Icons.visibility_outlined : Icons.visibility_off_outlined,
            ),
          ),
        ),
      ),
      gap,
      FilledButton(
        onPressed: changing ? null : () => control('login'),
        child: Text(changing ? 'Connecting…' : 'Sign in'),
      ),
      gap,
      if (message.isNotEmpty) note(message, color: Colors.brown),
      gap,
      box([
        heading('Private connection', size: 17),
        note(
          cloudHost.isNotEmpty ? 'LiveKit carries audio to Turnwise. Cloudflare transcribes it before privacy screening.' : 'For remote access, connect NetBird and enter the IP provided by your admin. Start session enables automatic scoring and live listening.',
        ),
      ]),
    ],
  );
  Widget feedbackCard() {
    final issues = (today!['feedback'] as List? ?? [])
        .whereType<Data>()
        .where((e) => (e['points'] as num? ?? 0) < 0)
        .toList();
    return box([
      heading('Feedback & books', size: 21),
      const SizedBox(height: 6),
      if (issues.isEmpty)
        note(
          'No deductions today. If you lose points, you’ll see why and what to read here.',
        )
      else ...[
        note(
          'Today · ${issues.length} ${issues.length == 1 ? "deduction" : "deductions"} · ${issues.fold<int>(0, (n, e) => n + (e['points'] as int))} points',
        ),
        note(
          'New deductions require a matching library principle. Turnwise sets the point values. Nearby voices can affect the assessment.',
        ),
        for (final e in issues)
          Material(
            color: Colors.transparent,
            child: ExpansionTile(
              key: ValueKey(
                "${e['time']}-${e['rule']}-${issues.length - issues.indexOf(e)}",
              ),
              tilePadding: EdgeInsets.zero,
              expandedCrossAxisAlignment: CrossAxisAlignment.start,
              expandedAlignment: Alignment.centerLeft,
              initiallyExpanded: identical(e, issues.first),
              title: Text(
                "${e['title'] ?? e['rule']}",
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
              subtitle: Text(
                "${e['time']} · ${e['points']} points",
                style: const TextStyle(color: Colors.brown),
              ),
              children: [
                heading('Why points were deducted', size: 16),
                note(e['why'] ?? e['practice']),
                gap,
                if (e['citation'] != null) ...[
                  heading('Source', size: 16),
                  note(
                    "${e['citation']['book']} · ${e['citation']['location']}",
                    color: teal,
                  ),
                  gap,
                  heading('Principle from the source', size: 16),
                  note("“${e['citation']['principle']}”"),
                  if ((e['citation']['improvement'] ?? '').isNotEmpty) ...[
                    gap,
                    heading('How to improve', size: 16),
                    note("“${e['citation']['improvement']}”"),
                  ],
                ] else ...[
                  note(
                    'Earlier deduction · No source was verified at the time.',
                  ),
                ],
                gap,
                heading('Turnwise practice example', size: 16),
                note(e['example'] ?? e['practice']),
                gap,
              ],
            ),
          ),
      ],
    ]);
  }

  Widget work() {
    final ending = active || localPause;
    return box([
      Row(
        children: [
          Icon(
            recording ? Icons.mic : Icons.timer_outlined,
            color: Colors.white,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: heading(
              active ? 'Session active' : 'Work session',
              size: 21,
              color: Colors.white,
            ),
          ),
        ],
      ),
      gap,
      heading(clock(active ? seconds : 0), size: 42, color: Colors.white),
      gap,
      note(
        waiting
            ? 'Opening microphone…'
            : recording
            ? 'Microphone on · Automatic scoring'
            : 'Microphone off',
        color: Colors.white,
      ),
      if (!ending)
        note(
          cloudHost.isNotEmpty ? 'Start only with everyone’s consent. LiveKit and Cloudflare process microphone audio, including private speech, before screening. Managers can hear cleared work audio. End session stops sharing.' : 'Start only with everyone’s consent. Your microphone sends speech for automatic scoring and lets your admin or department manager listen live. End session stops sharing.',
          color: Colors.white,
        ),
      gap,
      FilledButton(
        style: FilledButton.styleFrom(
          backgroundColor: Colors.white,
          foregroundColor: teal,
        ),
        onPressed: changing
            ? null
            : () => control(
                ending
                    ? 'end'
                    : paused
                    ? 'resume'
                    : 'start',
              ),
        child: Text(ending ? 'End session' : 'Start session'),
      ),
    ], color: teal);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600),
          child: ListView(
            key: ValueKey(today == null),
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 36),
            children: today == null
                ? [login()]
                : [
                    Row(
                      children: [
                        Expanded(child: brand()),
                        IconButton(
                          tooltip: 'Sign out',
                          onPressed: changing ? null : () => control('logout'),
                          icon: const Icon(Icons.logout),
                        ),
                      ],
                    ),
                    note("${today!['name']} · ${today!['role']}"),
                    gap,
                    if (message.isNotEmpty) ...[
                      box([
                        note(message, color: Colors.brown),
                      ], color: const Color(0xffffecdb)),
                      gap,
                    ],
                    work(),
                    gap,
                    feedbackCard(),
                  ],
          ),
        ),
      ),
    ),
  );
}
