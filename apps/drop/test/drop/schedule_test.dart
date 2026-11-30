import 'package:drop/drop/services/drop_schedule.dart';
import 'package:drop/drop/widgets/drop_schedule_row.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final now = DateTime(2026, 12, 1, 10, 3);

  group('DropSchedule', () {
    test('earliest is now plus minimum notice, rounded up to the next step', () {
      final e = DropSchedule.earliest(now, 30);
      expect(e.minute % DropSchedule.stepMinutes, 0);
      expect(e.difference(now).inMinutes, greaterThanOrEqualTo(30));
      expect(e.difference(now).inMinutes, lessThan(40));
    });

    test('a time inside the window is accepted', () {
      expect(DropSchedule.check(now.add(const Duration(hours: 2)), now, minNoticeMinutes: 30, maxDaysAhead: 7), isNull);
    });

    test('too soon and too far ahead are refused with plain messages', () {
      expect(DropSchedule.check(now.add(const Duration(minutes: 10)), now, minNoticeMinutes: 30, maxDaysAhead: 7), contains('30 minutes'));
      expect(DropSchedule.check(now.add(const Duration(days: 8)), now, minNoticeMinutes: 30, maxDaysAhead: 7), contains('7 days'));
      expect(DropSchedule.check(now.add(const Duration(days: 2)), now, minNoticeMinutes: 30, maxDaysAhead: 1), contains('1 day ahead'));
    });

    test('the server receives an exact UTC moment', () {
      final s = DropSchedule.apiTime(DateTime.utc(2026, 12, 1, 9, 30));
      expect(s, '2026-12-01T09:30:00.000Z');
      expect(DateTime.parse(s).isUtc, isTrue);
    });

    test('when() says Today, Tomorrow or the date', () {
      expect(DropSchedule.when(DateTime(2026, 12, 1, 15, 30), now), 'Today, 3:30 PM');
      expect(DropSchedule.when(DateTime(2026, 12, 2, 9, 0), now), 'Tomorrow, 9:00 AM');
      expect(DropSchedule.when(DateTime(2026, 12, 4, 9, 0), now), 'Fri 4 Dec, 9:00 AM');
    });
  });

  group('DropScheduleRow', () {
    Widget host(DateTime? at, {VoidCallback? onNow, VoidCallback? onPick}) => MaterialApp(
          home: Scaffold(body: DropScheduleRow(scheduledFor: at, onNow: onNow ?? () {}, onPick: onPick ?? () {}, now: now)),
        );

    testWidgets('shows Ride now selected and a Schedule chip by default', (t) async {
      await t.pumpWidget(host(null));
      expect(find.text('Ride now'), findsOneWidget);
      expect(find.text('Schedule'), findsOneWidget);
      expect(t.widget<ChoiceChip>(find.byKey(const Key('schedule_now'))).selected, isTrue);
      expect(t.widget<ChoiceChip>(find.byKey(const Key('schedule_later'))).selected, isFalse);
    });

    testWidgets('shows the chosen time on the Schedule chip', (t) async {
      await t.pumpWidget(host(DateTime(2026, 12, 2, 9, 0)));
      expect(find.text('Tomorrow, 9:00 AM'), findsOneWidget);
      expect(t.widget<ChoiceChip>(find.byKey(const Key('schedule_later'))).selected, isTrue);
      expect(t.widget<ChoiceChip>(find.byKey(const Key('schedule_now'))).selected, isFalse);
    });

    testWidgets('taps call the right callbacks', (t) async {
      var now_ = 0, pick = 0;
      await t.pumpWidget(host(DateTime(2026, 12, 2, 9, 0), onNow: () => now_++, onPick: () => pick++));
      await t.tap(find.byKey(const Key('schedule_now')));
      await t.tap(find.byKey(const Key('schedule_later')));
      expect(now_, 1);
      expect(pick, 1);
    });
  });
}
