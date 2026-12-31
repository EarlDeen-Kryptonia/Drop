import 'package:drop/drop/widgets/drop_cancel_sheet.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> _open(WidgetTester tester, {required List<DropCancelReason> reasons, String? feeNote, required void Function(DropCancelChoice?) done}) async {
  await tester.pumpWidget(MaterialApp(
    home: Builder(
      builder: (c) => Scaffold(
        body: TextButton(
          onPressed: () async => done(await showDropCancelSheet(c, title: 'Cancel this ride?', message: 'Your driver is on the way.', reasons: reasons, keepLabel: 'Keep ride', confirmLabel: 'Cancel ride', feeNote: feeNote)),
          child: const Text('open'),
        ),
      ),
    ),
  ));
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

void main() {
  const reasons = [DropCancelReason('driver_far', 'Driver is too far'), DropCancelReason('other', 'Other')];

  test('parse keeps only well-formed reasons', () {
    final out = DropCancelReason.parse([
      {'code': 'a', 'label': 'A'},
      {'code': 'b'},
      'junk',
    ]);
    expect(out.length, 1);
    expect(out.first.code, 'a');
    expect(DropCancelReason.parse(null), isEmpty);
  });

  testWidgets('confirm stays off until a reason is picked, then returns it', (tester) async {
    DropCancelChoice? got;
    await _open(tester, reasons: reasons, feeNote: 'Free to cancel for another 1:30. After that a fee of N500 applies.', done: (v) => got = v);
    expect(find.byKey(const ValueKey('cancel-fee-note')), findsOneWidget);
    expect(tester.widget<FilledButton>(find.byKey(const ValueKey('cancel-confirm'))).onPressed, isNull);
    await tester.tap(find.byKey(const ValueKey('cancel-reason-driver_far')));
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(find.byKey(const ValueKey('cancel-confirm'))).onPressed, isNotNull);
    await tester.tap(find.byKey(const ValueKey('cancel-confirm')));
    await tester.pumpAndSettle();
    expect(got?.code, 'driver_far');
  });

  testWidgets('the note box only appears for Other', (tester) async {
    await _open(tester, reasons: reasons, done: (_) {});
    expect(find.byKey(const ValueKey('cancel-note')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('cancel-reason-other')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('cancel-note')), findsOneWidget);
  });

  testWidgets('keeping the ride returns null, and with no reasons the person can still cancel', (tester) async {
    DropCancelChoice? got = const DropCancelChoice('x', '');
    await _open(tester, reasons: const [], done: (v) => got = v);
    expect(tester.widget<FilledButton>(find.byKey(const ValueKey('cancel-confirm'))).onPressed, isNotNull);
    await tester.tap(find.text('Keep ride'));
    await tester.pumpAndSettle();
    expect(got, isNull);
  });
}
