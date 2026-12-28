import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:record/record.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'api.dart';
import 'speech_blocks.dart';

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

String signed(num n) => n > 0 ? '+$n' : '$n';

class Coach extends StatefulWidget {
  final EmployeeApi? api;
  const Coach({super.key, this.api});
  @override
  State<Coach> createState() => _CoachState();
}

class _CoachState extends State<Coach> with WidgetsBindingObserver {
  late final api = widget.api ?? EmployeeApi();
  final user = TextEditingController(), pass = TextEditingController();
  final blocks = SpeechBlocks();
  AudioRecorder? mic;
  StreamSubscription<Uint8List>? stream;
  LiveLink? link;
  Timer? tick;
  Data? today;
  DateTime? started;
  LinkState linkState = LinkState.closed;
  bool busy = false, hide = true, listening = false, closing = false;
  String message = '';

  bool get active => started != null;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (active && mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    tick?.cancel();
    closing = true;
    stop();
    user.dispose();
    pass.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (active && (state == AppLifecycleState.paused || state == AppLifecycleState.detached)) {
      stop('Session ended because you left Turnwise. Keep the app open while you work.');
    } else if (state == AppLifecycleState.resumed && today != null && !active) {
      refresh();
    }
  }

  void show(String text) {
    if (mounted) setState(() => message = text);
  }

  void failure(Object error) {
    if (error is ApiFailure && error.status == 401 && today != null) signedOut();
    show(error is ApiFailure ? error.message : 'Something went wrong. Please try again.');
  }

  void signedOut() {
    stop();
    api.token = '';
    pass.clear();
    if (mounted) setState(() => today = null);
  }

  Future<void> run(Future<void> Function() work) async {
    if (busy) return;
    setState(() {
      busy = true;
      message = '';
    });
    try {
      await work();
    } catch (error) {
      failure(error);
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> login() => run(() async {
    final d = await api.send('login', {'username': user.text.trim(), 'password': pass.text});
    pass.clear();
    if (mounted) setState(() => today = d);
  });

  Future<void> logout() => run(() async {
    stop();
    try {
      await api.send('logout');
    } finally {
      signedOut();
    }
  });

  Future<void> refresh() async {
    try {
      final d = await api.send('today');
      if (mounted) setState(() => today = d);
    } catch (error) {
      failure(error);
    }
  }

  Future<void> question(Data event) => run(() async {
    final d = await api.send('question', {'id': event['id']});
    if (mounted) setState(() => today = d);
  });

  Future<void> start() => run(() async {
    final recorder = mic = AudioRecorder();
    try {
      if (!await recorder.hasPermission()) {
        throw ApiFailure('Turnwise needs the microphone. Allow it in Settings, then try again.');
      }
      final audio = await recorder.startStream(
        const RecordConfig(
          encoder: AudioEncoder.pcm16bits,
          numChannels: 1,
          sampleRate: 16000,
          autoGain: true,
          echoCancel: true,
          noiseSuppress: true,
          // Come back after a phone call, and follow Bluetooth headsets on and off.
          audioInterruption: AudioInterruptionMode.pauseResume,
          audioRouteChange: AudioRouteChangeMode.follow,
        ),
      );
      if (!mounted || !identical(mic, recorder)) {
        await recorder.dispose();
        return;
      }
      blocks.clear();
      link = api.live(onServer, onLink);
      stream = audio.listen(
        (chunk) {
          for (final block in blocks.add(chunk)) {
            link?.send(block);
          }
        },
        onDone: () => stop('The microphone stopped. Start a new session.'),
        onError: (_) => stop('The microphone stopped. Start a new session.'),
      );
      setState(() => started = DateTime.now());
      // The session lasts only while the app is open, so stop the screen locking itself.
      WakelockPlus.enable().catchError((_) {});
    } catch (_) {
      stop();
      rethrow;
    }
  });

  void onServer(Data d) {
    if (!mounted) return;
    setState(() {
      switch (d['type']) {
        case 'ready' || 'today':
          today = d;
        case 'listening':
          listening = d['on'] == true;
        case 'notice':
          message = d['text'];
      }
    });
  }

  void onLink(LinkState state, String text) {
    if (!mounted) return;
    if (state == LinkState.closed) return stop(text);
    setState(() => linkState = state);
  }

  void stop([String text = '']) {
    final recorder = mic, sub = stream, ended = active;
    mic = null;
    stream = null;
    started = null;
    listening = false;
    link?.close();
    link = null;
    linkState = LinkState.closed;
    blocks.clear();
    sub?.cancel();
    () async {
      try {
        await recorder?.cancel();
        await recorder?.dispose();
      } catch (_) {}
    }();
    if (ended) WakelockPlus.disable().catchError((_) {});
    if (mounted && !closing) {
      setState(() {
        if (text.isNotEmpty) message = text;
      });
    }
  }

  Widget signIn() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      brand(),
      const SizedBox(height: 40),
      heading('Employee sign in', size: 32),
      const SizedBox(height: 8),
      note('Use the ID and passphrase from your admin.'),
      const SizedBox(height: 28),
      TextField(
        controller: user,
        autocorrect: false,
        enableSuggestions: false,
        textInputAction: TextInputAction.next,
        decoration: const InputDecoration(labelText: 'Employee ID', prefixIcon: Icon(Icons.badge_outlined)),
      ),
      gap,
      TextField(
        controller: pass,
        obscureText: hide,
        autocorrect: false,
        enableSuggestions: false,
        onSubmitted: (_) => login(),
        decoration: InputDecoration(
          labelText: 'Passphrase',
          prefixIcon: const Icon(Icons.lock_outline),
          suffixIcon: IconButton(
            tooltip: hide ? 'Show passphrase' : 'Hide passphrase',
            onPressed: () => setState(() => hide = !hide),
            icon: Icon(hide ? Icons.visibility_outlined : Icons.visibility_off_outlined),
          ),
        ),
      ),
      gap,
      FilledButton(onPressed: busy ? null : login, child: Text(busy ? 'Signing in…' : 'Sign in')),
      gap,
      if (message.isNotEmpty) note(message, color: Colors.brown),
    ],
  );

  Widget session() {
    final seconds = started == null ? 0 : DateTime.now().difference(started!).inSeconds;
    final reconnecting = active && linkState != LinkState.live;
    return box([
      Row(
        children: [
          Icon(active ? Icons.mic : Icons.mic_off, color: Colors.white),
          const SizedBox(width: 10),
          Expanded(child: heading(active ? 'Session active' : 'Work session', size: 21, color: Colors.white)),
        ],
      ),
      gap,
      heading(clock(seconds), size: 42, color: Colors.white),
      gap,
      note(
        !active
            ? 'Microphone off'
            : reconnecting
            ? 'Connecting…'
            : listening
            ? 'Microphone on · A manager is listening now'
            : 'Microphone on · Automatic scoring',
        color: Colors.white,
      ),
      gap,
      FilledButton(
        style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: teal),
        onPressed: busy ? null : active ? stop : start,
        child: Text(active ? 'End session' : 'Start session'),
      ),
      gap,
      note(
        active
            ? 'Keep Turnwise open. End the session before personal conversations.'
            : 'Start only with the consent of everyone nearby. While a session is on, Cloudflare turns all speech into text, including personal speech, to screen it. Managers can hear only speech cleared as work, but screening can make mistakes. Audio and transcripts are not saved.',
        color: Colors.white,
      ),
    ], color: teal);
  }

  Widget scoreCard() {
    final scores = today!['scores'] as Data;
    final trend = (today!['trend'] as List).cast<Data>();
    final most = trend.fold<int>(1, (m, d) => (d['net'] as int).abs() > m ? (d['net'] as int).abs() : m);
    Widget value(String name, Color color) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          heading(signed(scores[name] as num), size: 27, color: color),
          note(name == 'Positive' ? 'Positive points' : name),
        ],
      ),
    );
    return box([
      heading("Today's performance", size: 21),
      gap,
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [value('Positive', teal), value('Issues', Colors.brown), value('Technical savviness', ink)],
      ),
      gap,
      note('Net points this week'),
      const SizedBox(height: 8),
      SizedBox(
        height: 96,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            for (final d in trend)
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    Text('${d['net']}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 3),
                    Container(
                      height: 3 + 48 * (d['net'] as int).abs() / most,
                      margin: const EdgeInsets.symmetric(horizontal: 7),
                      decoration: BoxDecoration(
                        color: (d['net'] as int) < 0
                            ? const Color(0xffd9a98a)
                            : identical(d, trend.last)
                            ? teal
                            : const Color(0xff9fd3c0),
                        borderRadius: BorderRadius.circular(5),
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][DateTime.parse(d['day']).weekday - 1],
                      style: const TextStyle(fontSize: 12, color: muted),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    ]);
  }

  Widget eventTile(Data e, bool open) {
    final citation = e['citation'] as Data?;
    final status = e['status'];
    return Material(
      color: Colors.transparent,
      child: ExpansionTile(
        key: ValueKey(e['id']),
        tilePadding: EdgeInsets.zero,
        shape: const Border(),
        expandedCrossAxisAlignment: CrossAxisAlignment.start,
        expandedAlignment: Alignment.centerLeft,
        initiallyExpanded: open,
        title: Text(e['title'], style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(
          "${e['time']} · ${signed(e['points'])} points${status == 'removed'
              ? ' · Removed'
              : status == 'questioned'
              ? ' · Being checked'
              : status == 'kept'
              ? ' · Checked'
              : ''}",
          style: TextStyle(color: e['points'] < 0 ? Colors.brown : teal),
        ),
        children: [
          if (citation != null) ...[
            heading('Why points were deducted', size: 16),
            note('“${citation['principle']}”'),
            note("${citation['book']} · ${citation['location']}", color: teal),
            if ((citation['improvement'] ?? '').isNotEmpty) ...[
              gap,
              heading('How to improve', size: 16),
              note('“${citation['improvement']}”'),
            ],
            gap,
          ],
          heading(e['points'] < 0 ? 'Try this' : 'Keep doing this', size: 16),
          note(e['practice']),
          note('Example: “${e['example']}”'),
          if (status == '')
            TextButton(
              style: TextButton.styleFrom(padding: EdgeInsets.zero),
              onPressed: busy ? null : () => question(e),
              child: const Text('This looks wrong. Ask for a check'),
            )
          else
            gap,
        ],
      ),
    );
  }

  Widget feedback() {
    final events = (today!['events'] as List).cast<Data>();
    final issues = events.where((e) => e['points'] < 0).toList();
    final good = events.where((e) => e['points'] > 0).toList();
    final reading = <String>{
      for (final e in issues)
        if (e['citation'] != null) "${e['citation']['book']} · ${e['citation']['location']}",
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        box([
          heading('Areas to improve', size: 21),
          const SizedBox(height: 6),
          if (issues.isEmpty) note('Nothing today. If you lose points, you’ll see why and what to read here.'),
          for (final e in issues) eventTile(e, identical(e, issues.first)),
          if (reading.isNotEmpty) ...[
            heading('Recommended reading', size: 16),
            for (final r in reading) note(r, color: teal),
          ],
        ]),
        gap,
        box([
          heading("Today's strengths", size: 21),
          const SizedBox(height: 6),
          if (good.isEmpty) note('Points you earn during a session appear here.'),
          for (final e in good) eventTile(e, false),
        ]),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600),
          child: RefreshIndicator(
            onRefresh: () async {
              if (today != null) await refresh();
            },
            child: ListView(
              key: ValueKey(today == null),
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 36),
              children: today == null
                  ? [signIn()]
                  : [
                      Row(
                        children: [
                          Expanded(child: brand()),
                          IconButton(
                            tooltip: 'Sign out',
                            onPressed: busy ? null : logout,
                            icon: const Icon(Icons.logout),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      note("${today!['name']} · ${today!['username']} · ${today!['department']}"),
                      gap,
                      if (message.isNotEmpty) ...[
                        box([note(message, color: Colors.brown)], color: const Color(0xffffecdb)),
                        gap,
                      ],
                      session(),
                      gap,
                      scoreCard(),
                      gap,
                      feedback(),
                    ],
            ),
          ),
        ),
      ),
    ),
  );
}
