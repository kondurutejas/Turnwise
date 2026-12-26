import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:record/record.dart';

import 'api.dart';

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
      pass = TextEditingController(),
      text = TextEditingController();
  AudioRecorder? mic;
  StreamSubscription<Uint8List>? stream;
  BytesBuilder bytes = BytesBuilder();
  Timer? tick;
  Data? today, report;
  int tab = 0, generation = 0, seconds = 0;
  String liveId = '', listener = '', liveState = '';
  bool polling = false, sending = false;
  bool recording = false,
      waiting = false,
      changing = false,
      hide = true,
      localPause = false,
      pausePending = false,
      background = false;
  String mode = 'mixed', message = '', job = '', reviewId = '';
  List<Data> turns = [];
  List<String> roles = [];
  bool get active => today?['state'] == 'active' && !localPause;
  bool get paused => today?['state'] == 'paused' || localPause;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (active && mounted) {
        setState(() => seconds++);
        if (!background &&
            !changing &&
            !waiting &&
            (!recording || liveId.isNotEmpty) &&
            seconds.isEven)
          checkInvitation();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    tick?.cancel();
    stream?.cancel();
    mic?.dispose();
    vpn.dispose();
    user.dispose();
    pass.dispose();
    text.dispose();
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
          pausePending = true;
          discard();
        } else {
          control('pause');
        }
      }
    } else if (state == AppLifecycleState.resumed) {
      background = false;
      if (today != null && !changing && !localPause && !waiting && !recording)
        control('today');
    }
  }

  void clearDraft() {
    turns = [];
    roles = [];
    text.clear();
    report = null;
    reviewId = '';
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
          await discard();
          if (mounted) setState(() => message = 'Live sharing ended.');
        } else {
          setState(() => liveState = d['state']);
        }
      } else if (d['request'] != null &&
          !recording &&
          !waiting &&
          tab == 0 &&
          turns.isEmpty &&
          text.text.isEmpty) {
        await startRecording(invite: d);
      }
    } catch (_) {
      if (mounted && liveId.isNotEmpty && ticket == generation) {
        await discard();
        if (mounted)
          setState(() => message = 'Connection interrupted. Sharing stopped.');
      }
    } finally {
      polling = false;
    }
  }

  Future<void> shareBlock(Uint8List block, int ticket) async {
    if (sending) return;
    sending = true;
    try {
      await api.send('stream', audio: block, language: mode);
    } catch (_) {
      if (mounted && ticket == generation) {
        await discard();
        if (mounted)
          setState(() => message = 'Live connection lost. Sharing stopped.');
      }
    } finally {
      sending = false;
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
    bytes.clear();
    clearDraft();
    final sub = stream;
    stream = null;
    if (sub != null) {
      try {
        await sub.cancel();
      } catch (_) {}
    }
    try {
      await mic?.cancel();
    } catch (_) {}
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
    seconds = d['seconds'];
  }

  Future<void> control(String action) async {
    if (changing) return;
    final stop = ['pause', 'end', 'logout'].contains(action);
    setState(() {
      changing = true;
      message = '';
      if (stop) localPause = true;
    });
    if (stop) {
      final cleanup = discard();
      if (mounted) setState(() {});
      await cleanup;
    }
    try {
      if (action == 'login') {
        api.server = vpn.text.trim();
      }
      final d = await api.send(
        action,
        data: action == 'login'
            ? {'username': user.text.trim(), 'password': pass.text}
            : null,
      );
      if (!mounted) return;
      if (action == 'logout') {
        today = null;
        tab = 0;
        user.clear();
        pass.clear();
      } else {
        sync(d);
        if (action == 'login') {
          pass.clear();
          tab = 0;
        }
      }
      localPause = false;
    } catch (e) {
      failure(e);
      if (stop && today != null) {
        message = 'Capture stopped on this device. Reconnect and tap Sync to confirm the session state.';
      }
    } finally {
      if (mounted) setState(() => changing = false);
    }
    final mustPause = pausePending || background;
    pausePending = false;
    if (mounted && mustPause && active && action != 'pause') {
      await control('pause');
    }
  }

  Future<void> startRecording({Data? invite}) async {
    final initial = generation;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          invite == null
              ? 'Record a work excerpt?'
              : 'Allow ${invite['login']} to listen live?',
        ),
        content: Text(
          invite != null
              ? 'Only agree if everyone consents. The Mac checks eight seconds at a time before sharing. Screening can miss private speech. Stop at any time. Sharing expires after five minutes.'
              : 'Only record with everyone’s permission. Capture stops when you leave the app or pause. Stop & check sends the complete clip to your Mac for private screening.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(invite == null ? 'Cancel' : 'Decline'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(
              invite == null
                  ? 'Everyone agreed'
                  : 'Everyone agrees · Share live',
            ),
          ),
        ],
      ),
    );
    if (!mounted ||
        initial != generation ||
        ok != true ||
        !active ||
        background ||
        changing) {
      if (invite != null) await decline(invite['request']);
      return;
    }
    final ticket = ++generation;
    setState(() {
      waiting = true;
      job = 'Opening microphone';
      message = '';
    });
    try {
      final recorder = mic ??= AudioRecorder();
      if (!await recorder.hasPermission()) {
        throw ApiFailure('Allow microphone access in Settings or use text.');
      }
      if (!active || background || ticket != generation) return;
      if (invite != null) {
        final approved = await api.send(
          'accept',
          data: {'request': invite['request']},
        );
        if (ticket != generation ||
            !active ||
            background ||
            approved['accepted'] != true) {
          await decline(invite['request']);
          return;
        }
        liveId = api.liveRequest = invite['request'];
        listener = invite['login'];
        liveState = 'Screening live audio';
      }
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
      bytes.clear();
      recording = true;
      stream = audio.listen(
        (chunk) {
          if (ticket != generation || !recording) return;
          bytes.add(chunk);
          if (liveId.isNotEmpty) {
            if (bytes.length >= 256000) {
              shareBlock(bytes.takeBytes(), ticket);
            }
            return;
          }
          if (bytes.length >= 32000 * 120) {
            discard();
            setState(
              () => message = 'Two-minute limit reached. Clip discarded. Try a shorter excerpt.',
            );
          }
        },
        onError: (_) {
          if (mounted && ticket == generation) {
            discard();
            setState(() => message = 'Microphone interrupted. Clip discarded.');
          }
        },
      );
    } catch (e) {
      if (invite != null) {
        decline(invite['request']);
      }
      if (mounted && ticket == generation) {
        liveId = '';
        failure(e);
      }
    } finally {
      if (mounted && ticket == generation) setState(() => waiting = false);
    }
  }

  Future<void> analyze(bool audio) async {
    if (background || waiting || changing || !active) return;
    if (!audio && text.text.trim().isEmpty) {
      setState(() => message = 'Enter a speaker-labeled conversation first.');
      return;
    }
    final ticket = ++generation;
    setState(() {
      waiting = true;
      message = '';
      job = audio ? 'Checking voices and privacy' : 'Reviewing on your Mac';
      report = null;
    });
    try {
      Uint8List? clip;
      if (audio) {
        recording = false;
        await mic!.stop();
        await stream?.cancel();
        stream = null;
        if (bytes.length < 16000) {
          throw ApiFailure('Clip too short. Record at least one second.');
        }
        clip = wav(bytes.takeBytes());
      }
      if (ticket != generation || !active) return;
      if (reviewId.isEmpty) {
        reviewId = 'review-${DateTime.now().microsecondsSinceEpoch}';
      }
      final result = await api.send(
        audio ? 'audio' : 'review',
        audio: clip,
        language: mode,
        data: audio ? null : {'id': reviewId, 'text': text.text},
      );
      if (!mounted || ticket != generation) return;
      if (result['paused'] == true) {
        clearDraft();
        message = result['state'] == 'private'
            ? 'Personal conversation detected. Review blocked.'
            : 'Review blocked for privacy. No points recorded.';
      } else if (audio) {
        turns = List<Data>.from(result['segments']);
        roles = List.filled(turns.length, '');
        text.clear();
      } else {
        clearDraft();
        sync(result['today']);
        report = result['report'];
        tab = 1;
      }
    } catch (e) {
      if (mounted && ticket == generation) failure(e);
    } finally {
      if (mounted && ticket == generation) {
        bytes.clear();
        setState(() => waiting = false);
      }
    }
  }

  void transfer() {
    if (roles.contains('') || !roles.contains('Employee')) {
      setState(
        () => message =
            'Label every turn and confirm which speaker is the employee.',
      );
      return;
    }
    final lines = [
      for (int i = 0; i < roles.length; i++)
        if (roles[i] != 'Skip') '${roles[i]}: ${turns[i]['text']}',
    ];
    if (lines.length > 40 || lines.join('\n').length > 3500) {
      setState(
        () => message = 'Skip some turns to fit 40 turns and 3,500 characters.',
      );
      return;
    }
    setState(() {
      text.text = lines.join('\n');
      turns = [];
      roles = [];
      reviewId = '';
      message = '';
    });
  }

  Widget login() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      brand(),
      const SizedBox(height: 24),
      heading('Employee sign in', size: 32),
      const SizedBox(height: 8),
      note('Connect to your team’s Turnwise Mac.'),
      gap,
      TextField(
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
          'For remote access, connect NetBird and enter the IP provided by your admin. The microphone stays off until you choose Record.',
        ),
      ]),
    ],
  );
  Widget work() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      heading('Work session', size: 30),
      gap,
      box([
        Row(
          children: [
            Icon(
              paused ? Icons.lock_outline : Icons.timelapse,
              color: Colors.white,
            ),
            const SizedBox(width: 8),
            heading(
              paused
                  ? 'Privacy paused'
                  : active
                  ? 'In session'
                  : 'Off session',
              size: 19,
              color: Colors.white,
            ),
          ],
        ),
        gap,
        heading(clock(seconds), size: 39, color: Colors.white),
        note(
          liveId.isNotEmpty
              ? 'LIVE · Sharing with $listener'
              : recording
              ? 'Recording · ${bytes.length ~/ 32000}s of 120s'
              : paused
              ? 'Microphone off · draft discarded'
              : 'Microphone off',
          color: Colors.white,
        ),
        gap,
        FilledButton.icon(
          style: FilledButton.styleFrom(
            backgroundColor: Colors.white,
            foregroundColor: teal,
          ),
          onPressed: changing
              ? null
              : () => control(
                  localPause
                      ? 'today'
                      : paused
                      ? 'resume'
                      : active
                      ? 'pause'
                      : 'start',
                ),
          icon: Icon(
            localPause
                ? Icons.sync
                : active
                ? Icons.lock_outline
                : Icons.play_arrow_rounded,
          ),
          label: Text(
            localPause
                ? 'Sync'
                : paused
                ? 'Resume work'
                : active
                ? 'Pause for privacy'
                : 'Start work session',
          ),
        ),
        if (paused || active)
          TextButton(
            onPressed: changing ? null : () => control('end'),
            child: const Text(
              'End session',
              style: TextStyle(color: Colors.white),
            ),
          ),
      ], color: paused ? const Color(0xff634c37) : const Color(0xff075b52)),
      gap,
      if (!active)
        box([
          heading(
            paused ? 'Your work is paused' : 'You control each recording',
            size: 18,
          ),
          gap,
          note(
            'Starting a session tracks time only. You choose which approved clips or text to review. Admin listening is disabled.',
          ),
        ]),
      if (active && waiting)
        box([
          const LinearProgressIndicator(),
          gap,
          heading(job, size: 18),
          note('Pause for privacy to discard the result.'),
        ]),
      if (active && !waiting)
        box([
          if (turns.isNotEmpty) ...[
            heading('Confirm speakers', size: 19),
            note(
              'Voice labels are estimates. Correct the transcript after assigning roles.',
            ),
            for (int i = 0; i < turns.length; i++) ...[
              gap,
              heading(
                '${turns[i]['speaker']} · ${turns[i]['start']}s',
                size: 16,
              ),
              Text(turns[i]['text']),
              DropdownButton<String>(
                isExpanded: true,
                value: roles[i],
                items: [
                  for (final r in [
                    '',
                    'Employee',
                    'Customer',
                    'Colleague',
                    'Manager',
                    'Skip',
                  ])
                    DropdownMenuItem(
                      value: r,
                      child: Text(r.isEmpty ? 'Choose role' : r),
                    ),
                ],
                onChanged: (v) => setState(() {
                  roles[i] = v!;
                  if (v != 'Skip' && v != '') {
                    for (int j = 0; j < roles.length; j++) {
                      if (roles[j].isEmpty &&
                          turns[i]['speaker'] == turns[j]['speaker']) {
                        roles[j] = v;
                      }
                    }
                  }
                }),
              ),
            ],
            FilledButton(
              onPressed: transfer,
              child: const Text('Use selected turns'),
            ),
          ] else if (liveId.isNotEmpty) ...[
            heading('Live · $listener', size: 18),
            note(liveState),
            gap,
            FilledButton(
              onPressed: () => control('pause'),
              child: const Text('Stop live sharing'),
            ),
          ] else if (recording) ...[
            heading('Recording work excerpt', size: 18),
            gap,
            FilledButton.icon(
              onPressed: () => analyze(true),
              icon: const Icon(Icons.stop),
              label: const Text('Stop & check privacy'),
            ),
          ] else ...[
            heading('Review a conversation', size: 19),
            if (text.text.isEmpty) ...[
              DropdownButton<String>(
                isExpanded: true,
                value: mode,
                items: [
                  for (final item in {
                    'mixed': 'Telugu + English',
                    'te': 'Telugu',
                    'en': 'English',
                    'auto': 'Auto-detect',
                  }.entries)
                    DropdownMenuItem(value: item.key, child: Text(item.value)),
                ],
                onChanged: (v) => setState(() => mode = v!),
              ),
              gap,
              FilledButton.icon(
                onPressed: startRecording,
                icon: const Icon(Icons.mic_none),
                label: const Text('Record work excerpt'),
              ),
              gap,
            ],
            note(
              'Use authorized work text only. Label each line with Employee, Customer, Colleague or Manager followed by a colon.',
            ),
            gap,
            TextField(
              controller: text,
              maxLines: 6,
              minLines: 3,
              maxLength: 3500,
              autocorrect: false,
              enableSuggestions: false,
              onChanged: (_) => setState(() => reviewId = ''),
              decoration: const InputDecoration(
                labelText: 'Transcript',
                hintText: 'Customer: Which plan fits?\nEmployee: What is your budget?',
              ),
            ),
            FilledButton(
              onPressed: () => analyze(false),
              child: const Text('Review & save feedback'),
            ),
          ],
          if (recording || turns.isNotEmpty || text.text.isNotEmpty)
            TextButton(
              onPressed: () async {
                await discard();
                if (mounted) setState(() => message = 'Draft discarded.');
              },
              child: const Text('Discard draft'),
            ),
        ]),
      gap,
      note(
        'Only reviewed points and practice tips are saved. Backgrounding pauses work and clears drafts.',
      ),
    ],
  );
  Widget feedback() {
    final d = today!, scores = d['scores'] as Data;
    final items = d['feedback'] as List;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        heading('Today’s feedback', size: 29),
        note('${d['day']} · Mac time · ${d['reviews']} reviews'),
        gap,
        box([
          for (final item in scores.entries)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: Row(
                children: [
                  Expanded(child: heading(item.key, size: 17)),
                  heading(
                    '${item.value > 0 ? '+' : ''}${item.value}',
                    color: item.value < 0 ? Colors.brown : teal,
                  ),
                ],
              ),
            ),
        ]),
        gap,
        if (report != null) ...[
          heading('Latest review', size: 20),
          gap,
          for (final e in report!['events']) ...[
            box([
              heading(e['rule'], size: 18),
              note(e['reason']),
              gap,
              Text(e['suggestion']),
            ]),
            gap,
          ],
          if (report!['reading']?['source'] != null) ...[
            box([
              heading('From your library', size: 17),
              note(report!['reading']['answer']),
              Text(report!['reading']['source']['name']),
            ]),
            gap,
          ],
        ],
        heading('Practice log', size: 20),
        gap,
        if (items.isEmpty)
          box([
            note(
              'No matching behaviors yet. Reviewed work examples will appear here.',
            ),
          ]),
        for (final e in items) ...[
          box([
            heading(
              "${e['time']} · ${e['rule']}   ${e['points'] > 0 ? '+' : ''}${e['points']}",
              size: 16,
            ),
            note(e['practice']),
          ]),
          gap,
        ],
        note(
          'AI feedback is provisional. Check the wording and speaker before using it.',
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600),
          child: ListView(
            key: ValueKey(today == null ? -1 : tab),
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 36),
            children: today == null
                ? [login()]
                : [
                    Row(
                      children: [
                        Expanded(child: brand()),
                        IconButton(
                          tooltip: 'Refresh',
                          onPressed:
                              changing || recording || waiting || localPause
                              ? null
                              : () => control('today'),
                          icon: const Icon(Icons.sync),
                        ),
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
                    tab == 0 ? work() : feedback(),
                  ],
          ),
        ),
      ),
    ),
    bottomNavigationBar: today == null
        ? null
        : NavigationBar(
            selectedIndex: tab,
            onDestinationSelected: (i) {
              if (!recording && !waiting) {
                setState(() => tab = i);
                if (i == 1 && !localPause) control('today');
              }
            },
            destinations: const [
              NavigationDestination(
                icon: Icon(Icons.graphic_eq),
                label: 'Session',
              ),
              NavigationDestination(
                icon: Icon(Icons.insights_rounded),
                label: 'Feedback',
              ),
            ],
          ),
  );
}
