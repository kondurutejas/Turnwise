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
    'seconds': 0,
    'day': '2026-12-25',
    'scores': {'Positive': 0, 'Issues': 0, 'Role skills': reviews * 5},
    'reviews': reviews,
    'feedback': [],
  };
  @override
  Future<Data> send(
    String action, {
    Data? data,
    Uint8List? audio,
    String? language,
  }) async {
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
  testWidgets('Session, privacy, draft and review', (tester) async {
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
    await tap('Start work session');
    await tester.enterText(find.byType(TextField), 'Employee: clear me');
    await tester.pumpAndSettle();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pumpAndSettle();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(api.state, 'paused');
    await tap('Resume work');
    await tap('Pause for privacy');
    expect(find.text('Privacy paused'), findsOneWidget);
    await tap('Resume work');
    expect(find.text('Employee: clear me'), findsNothing);
    await tester.enterText(
      find.byType(TextField),
      'Employee: What is the budget?',
    );
    await tester.pumpAndSettle();
    await tap('Review & save feedback');
    expect(find.text('+5'), findsOneWidget);
    await tap('Session');
    await tap('End session');
    expect(api.state, 'idle');
    await tester.pumpWidget(const SizedBox());
  });
}
