import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:turnwise_employee/main.dart';
import 'package:turnwise_employee/api.dart';

import 'dart:typed_data';

class MockApi extends EmployeeApi {
  String state = 'idle';
  int reviews = 0;
  Data summary() => {
    'name': 'Demo',
    'role': 'Sales',
    'state': state,
    'sharing': state == 'active',
    'seconds': 0,
    'day': '2026-12-25',
    'scores': {'Positive': 0, 'Issues': 0, 'Technical savviness': reviews * 5},
    'reviews': reviews,
    'feedback': [
      <String, dynamic>{
        'title': 'Impatience',
        'rule': 'impatience',
        'points': -3,
        'time': '10:30',
        'why': 'Frustration',
        'example': 'Let’s try again',
        'citation': {
          'book': 'Guide.pdf',
          'location': 'PDF page 2',
          'principle': 'Avoid counting repetitions.',
          'improvement': 'Try an example.',
        },
      },
    ],
  };
  @override
  Future<Data> send(
    String action, {
    Data? data,
    Uint8List? audio,
    String? language,
  }) async {
    if (action == 'start') expect(data?['sharing'], true);
    if (action == 'start' || action == 'resume') state = 'active';
    if (action == 'pause') state = 'paused';
    if (action == 'end') state = 'idle';
    if (action == 'review') {
      reviews++;
      return {
        'today': summary(),
        'report': {
          'events': [
            {
              'rule': 'discovery',
              'reason': 'Asked about needs.',
              'suggestion': 'Ask about constraints.',
            },
          ],
        },
      };
    }
    return summary();
  }
}

void main() {
  test('WAV header for mono PCM', () {
    final data = wav(Uint8List(32000));
    expect(data.length, 32044);
    expect(ByteData.sublistView(data).getUint32(24, Endian.little), 16000);
  });
  testWidgets('Start and end with automatic background stop', (tester) async {
    const channel = MethodChannel('com.llfbandit.record/messages');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (
      call,
    ) async {
      if (call.method == 'create') {
        final id = call.arguments['recorderId'];
        for (final type in ['events', 'eventsRecord']) {
          tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            MethodChannel('com.llfbandit.record/$type/$id'),
            (_) async => null,
          );
        }
      }
      return call.method == 'hasPermission' ? true : null;
    });
    final api = MockApi();
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(Turnwise(api: api));
    Future<void> tap(String label) async {
      final item = find.text(label);
      await tester.ensureVisible(item);
      await tester.pumpAndSettle();
      await tester.tap(item);
      await tester.pumpAndSettle();
    }

    await tap('Sign in');
    expect(find.text('Feedback & books'), findsOneWidget);
    expect(find.text('Guide.pdf · PDF page 2'), findsOneWidget);
    expect(find.text('“Avoid counting repetitions.”'), findsOneWidget);
    expect(find.text('“Try an example.”'), findsOneWidget);
    expect(find.text('10:30 · -3 points'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect(find.byType(DropdownButton<String>), findsNothing);
    expect(find.byType(Checkbox), findsNothing);
    await tap('Start session');
    expect(find.textContaining('Microphone on'), findsOneWidget);
    expect(find.text('End session'), findsOneWidget);
    expect(find.text('Pause for privacy'), findsNothing);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pumpAndSettle();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(api.state, 'idle');
    await tap('Start session');
    expect(find.textContaining('Microphone on'), findsOneWidget);
    await tap('End session');
    expect(api.state, 'idle');
    await tester.pumpWidget(const SizedBox());
  });
}
