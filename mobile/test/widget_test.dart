import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:turnwise_employee/api.dart';
import 'package:turnwise_employee/main.dart';
import 'package:turnwise_employee/speech_blocks.dart';

class FakeLink extends LiveLink {
  bool closed = false;
  FakeLink(super.token, super.onMessage, super.onState);
  @override
  Future<void> open() async => onState(LinkState.live, '');
  @override
  void send(Uint8List block) {}
  @override
  void close() => closed = true;
}

class FakeApi extends EmployeeApi {
  FakeLink? link;
  String asked = '', status = '';
  Data summary() => {
    'username': 'demo01', 'name': 'Rahul', 'role': 'Sales', 'department': 'Sales', 'day': '2026-12-27', 'minutes': 0,
    'scores': {'Positive': 5, 'Issues': -3, 'Technical savviness': 7},
    'trend': [for (var i = 21; i < 28; i++) {'day': '2026-12-$i', 'net': i == 27 ? 9 : 0}],
    'events': [
      {'id': 4, 'title': 'Impatience', 'rule': 'impatience', 'points': -3, 'time': '10:30', 'status': status,
       'practice': 'Offer another explanation.', 'example': 'Let’s try again.',
       'citation': {'book': 'Guide.pdf', 'location': 'PDF page 2', 'principle': 'Avoid counting repetitions.', 'improvement': 'Try an example.'}},
      {'id': 5, 'title': 'Showed empathy', 'rule': 'empathy', 'points': 5, 'time': '10:20', 'status': '', 'practice': 'Name the concern.', 'example': 'I see.', 'citation': null},
    ],
  };
  @override
  Future<Data> send(String action, [Data data = const {}]) async {
    if (action == 'question') {
      asked = '${data['id']}';
      status = 'questioned';
    }
    return summary();
  }
  @override
  LiveLink live(void Function(Data) onMessage, void Function(LinkState, String) onState) =>
      link = FakeLink('t', onMessage, onState)..open();
}

Uint8List tone(int ms, double volume, [int seed = 1]) {
  final random = Random(seed), data = ByteData(ms * 32);
  for (var i = 0; i < data.lengthInBytes; i += 2) {
    data.setInt16(i, ((random.nextDouble() * 2 - 1) * volume).round(), Endian.little);
  }
  return data.buffer.asUint8List();
}

List<int> split(List<Uint8List> parts, {int chunk = 1000}) {
  final all = BytesBuilder();
  parts.forEach(all.add);
  final data = all.takeBytes(), blocks = SpeechBlocks(), out = <int>[];
  for (var i = 0; i < data.length; i += chunk) {
    for (final b in blocks.add(Uint8List.sublistView(data, i, min(i + chunk, data.length)))) {
      out.add(b.length ~/ 32);
    }
  }
  return out;
}

void main() {
  test('silence and room noise are never sent', () {
    expect(split([tone(8000, 20)]), isEmpty);
    expect(split([tone(8000, 120)]), isEmpty);
  });
  test('a phrase keeps its first syllable and ends at a pause', () {
    final found = split([tone(1000, 20), tone(1500, 4000), tone(1000, 20)]);
    expect(found, hasLength(1));
    expect(found.first, inInclusiveRange(1650, 2000));
  });
  test('two sentences with a short pause become two blocks', () {
    expect(split([tone(600, 20), tone(1540, 4000), tone(260, 20), tone(1500, 4000), tone(800, 20)]), hasLength(2));
  });
  test('a single short word is kept', () {
    expect(split([tone(500, 20), tone(300, 3000), tone(800, 20)]), hasLength(1));
  });
  test('non-stop speech is cut without losing any', () {
    final found = split([tone(400, 20), tone(12000, 4000), tone(800, 20)]);
    expect(found.every((ms) => ms <= 4000), isTrue);
    expect(found.fold<int>(0, (a, b) => a + b), greaterThanOrEqualTo(12200));
  });

  testWidgets('sign in, run a session, leave the app, question a score', (tester) async {
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(const MethodChannel('com.llfbandit.record/messages'), (call) async {
      if (call.method == 'create') {
        for (final type in ['events', 'eventsRecord', 'eventsConfig']) {
          messenger.setMockMethodCallHandler(
            MethodChannel('com.llfbandit.record/$type/${call.arguments['recorderId']}'), (_) async => null);
        }
      }
      return call.method == 'hasPermission' ? true : null;
    });
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = FakeApi();
    await tester.pumpWidget(Turnwise(api: api));
    expect(find.textContaining('NetBird'), findsNothing);
    expect(find.byType(TextField), findsNWidgets(2));
    Future<void> settle() async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }
    Future<void> top() async {
      tester.state<ScrollableState>(find.byType(Scrollable).first).position.jumpTo(0);
      await settle();
    }
    Future<void> tap(String label) async {
      await tester.scrollUntilVisible(find.text(label), 200, scrollable: find.byType(Scrollable).first);
      await settle();
      await tester.tap(find.text(label));
      await settle();
    }

    await tap('Sign in');
    expect(find.text('Rahul · demo01 · Sales'), findsOneWidget);
    await tap('Start session');
    await top();
    expect(find.text('Session active'), findsOneWidget);
    expect(find.text('Microphone on · Automatic scoring'), findsOneWidget);
    api.link!.onMessage({'type': 'listening', 'on': true});
    await settle();
    expect(find.textContaining('A manager is listening now'), findsOneWidget);

    for (final s in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused]) {
      tester.binding.handleAppLifecycleStateChanged(s);
    }
    expect(api.link!.closed, isTrue);
    for (final s in [AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
      tester.binding.handleAppLifecycleStateChanged(s);
    }
    await settle();
    expect(find.text('Session active'), findsNothing);
    expect(find.textContaining('Session ended because you left'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Areas to improve'), 200, scrollable: find.byType(Scrollable).first);
    await tester.scrollUntilVisible(find.text('This looks wrong. Ask for a check'), 100, scrollable: find.byType(Scrollable).first);
    expect(find.text('Guide.pdf · PDF page 2'), findsWidgets);
    await tap('This looks wrong. Ask for a check');
    expect(api.asked, '4');
    expect(find.textContaining('Being checked'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
