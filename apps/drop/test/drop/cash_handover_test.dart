import 'package:drop/drop/widgets/drop_cash_handover.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _wrap(Widget child) => MaterialApp(home: Scaffold(body: Padding(padding: const EdgeInsets.all(16), child: child)));

void main() {
  testWidgets('driver: confirming shows the success state, then finishes by itself', (tester) async {
    var confirmed = 0, finished = 0;
    await tester.pumpWidget(_wrap(DropCashCollectPanel(
      amountText: '₦2,500',
      onConfirm: () async => confirmed++,
      onFinished: () => finished++,
      finishAfter: const Duration(seconds: 2),
    )));
    expect(find.textContaining('Collect'), findsOneWidget);
    expect(find.text('Cash collected'), findsOneWidget); // the button
    await tester.tap(find.text('Cash collected'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(confirmed, 1);
    expect(find.byKey(const Key('cash-collected-title')), findsOneWidget);
    expect(find.byType(DropSuccessBurst), findsOneWidget);
    expect(finished, 0);
    await tester.pump(const Duration(seconds: 3));
    expect(finished, 1);
  });

  testWidgets('driver: a failed confirmation shows the message and can be retried', (tester) async {
    var calls = 0;
    await tester.pumpWidget(_wrap(DropCashCollectPanel(
      amountText: '₦2,500',
      onConfirm: () async { if (++calls == 1) throw Exception('No connection'); },
      onFinished: () {},
    )));
    await tester.tap(find.text('Cash collected'));
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const Key('cash-error')), findsOneWidget);
    expect(find.text('No connection'), findsOneWidget);
    await tester.tap(find.text('Try again'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(calls, 2);
    expect(find.byKey(const Key('cash-collected-title')), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('driver: Confirm later leaves without telling the server', (tester) async {
    var confirmed = 0, finished = 0;
    await tester.pumpWidget(_wrap(DropCashCollectPanel(amountText: '₦900', onConfirm: () async => confirmed++, onFinished: () => finished++)));
    await tester.tap(find.text('Confirm later'));
    expect(confirmed, 0);
    expect(finished, 1);
  });

  testWidgets('passenger: waits, then flips to Cash paid when the driver confirms', (tester) async {
    final collected = ValueNotifier<bool>(false);
    await tester.pumpWidget(_wrap(ValueListenableBuilder<bool>(
      valueListenable: collected,
      builder: (_, v, __) => DropCashPaidCard(collected: v, amountText: '₦2,500'),
    )));
    expect(find.byKey(const Key('cash-waiting-title')), findsOneWidget);
    expect(find.textContaining('₦2,500'), findsOneWidget);
    expect(find.byKey(const Key('cash-paid-title')), findsNothing);
    collected.value = true;
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byKey(const Key('cash-paid-title')), findsOneWidget);
    expect(find.byType(DropSuccessBurst), findsOneWidget);
    expect(find.byKey(const Key('cash-waiting-title')), findsNothing);
    await tester.pump(const Duration(seconds: 2));
  });
}
