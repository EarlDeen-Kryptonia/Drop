import 'package:drop/drop/screens/drop_cash_pending_screen.dart';
import 'package:drop/drop/widgets/drop_cash_handover.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final rows = <Map<String, dynamic>>[
    {'id': 11, 'amount': 2800.5, 'passenger': 'Ada', 'pickup': 'Wuse', 'dropoff': 'Garki'},
    {'id': 12, 'amount': 900, 'passenger': 'Tunde', 'pickup': 'Maitama', 'dropoff': 'Jabi'},
  ];

  testWidgets('lists unconfirmed cash trips and confirms one without touching the other', (tester) async {
    final confirmed = <int>[];
    await tester.pumpWidget(MaterialApp(home: DropCashPendingScreen(loader: () async => rows, confirm: (id) async => confirmed.add(id))));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pending-11')), findsOneWidget);
    expect(find.byKey(const Key('pending-12')), findsOneWidget);
    await tester.tap(find.descendant(of: find.byKey(const Key('pending-11')), matching: find.text('Cash collected')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(confirmed, [11]);
    expect(find.byKey(const Key('pending-done-11')), findsOneWidget);
    expect(find.byType(DropSuccessBurst), findsOneWidget);
    expect(find.descendant(of: find.byKey(const Key('pending-12')), matching: find.text('Cash collected')), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('shows a message when nothing is waiting', (tester) async {
    await tester.pumpWidget(MaterialApp(home: DropCashPendingScreen(loader: () async => [], confirm: (_) async {})));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pending-empty')), findsOneWidget);
  });

  testWidgets('a failed confirmation keeps the trip in the list and says why', (tester) async {
    await tester.pumpWidget(MaterialApp(home: DropCashPendingScreen(loader: () async => rows, confirm: (_) async => throw Exception('x'))));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byKey(const Key('pending-11')), matching: find.text('Cash collected')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pending-error')), findsOneWidget);
    expect(find.byKey(const Key('pending-done-11')), findsNothing);
  });
}
