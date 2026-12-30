import 'package:drop/drop/widgets/drop_cash_handover.dart';
import 'package:drop/drop/widgets/drop_glass.dart';
import 'package:drop/drop/widgets/drop_ride_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _host(Widget child, {Brightness brightness = Brightness.light}) => MaterialApp(
      theme: ThemeData(brightness: brightness),
      home: MediaQuery(
        data: const MediaQueryData(size: Size(360, 740)),
        child: Scaffold(body: Align(alignment: Alignment.bottomCenter, child: child)),
      ),
    );

void main() {
  for (final b in Brightness.values) {
    testWidgets('glass surface blurs what is behind it (${b.name})', (t) async {
      await t.pumpWidget(_host(const DropGlassSurface(child: SizedBox(width: 100, height: 40, child: Text('Hi'))), brightness: b));
      expect(find.byType(BackdropFilter), findsOneWidget);
      expect(find.text('Hi'), findsOneWidget);
      expect(t.takeException(), isNull);
    });
  }

  testWidgets('glass button taps, and does nothing while loading or disabled', (t) async {
    var taps = 0;
    await t.pumpWidget(_host(DropGlassButton(label: 'Go online', onPressed: () => taps++)));
    await t.tap(find.text('Go online'));
    expect(taps, 1);

    await t.pumpWidget(_host(DropGlassButton(label: 'Go online', loading: true, onPressed: () => taps++)));
    await t.tap(find.byType(DropGlassButton));
    expect(taps, 1);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    await t.pumpWidget(_host(const DropGlassButton(label: 'Go online', onPressed: null)));
    await t.tap(find.byType(DropGlassButton));
    expect(taps, 1);
  });

  testWidgets('DropActionButton keeps its API: primary, secondary and danger all tap', (t) async {
    var n = 0;
    await t.pumpWidget(_host(Column(mainAxisSize: MainAxisSize.min, children: [
      DropActionButton(label: 'Accept', primary: true, onPressed: () => n++),
      DropActionButton(label: 'Decline', onPressed: () => n += 10),
      DropActionButton(label: 'Cancel trip', danger: true, onPressed: () => n += 100),
    ])));
    await t.tap(find.text('Accept'));
    await t.tap(find.text('Decline'));
    await t.tap(find.text('Cancel trip'));
    expect(n, 111);
  });

  testWidgets('swipe down accepts, swipe up declines, and the glass overlay shows while dragging', (t) async {
    var accepted = 0, declined = 0;
    await t.pumpWidget(_host(DropSwipeDecision(
      onAccept: () => accepted++,
      onDecline: () => declined++,
      child: const DropSheet(child: SizedBox(height: 120, child: Text('Request'))),
    )));
    final g = await t.startGesture(t.getCenter(find.text('Request')));
    await g.moveBy(const Offset(0, 140));
    await t.pump();
    expect(find.text('Release to accept'), findsOneWidget);
    await g.up();
    await t.pumpAndSettle();
    expect(accepted, 1);
    expect(declined, 0);

    final g2 = await t.startGesture(t.getCenter(find.text('Request')));
    await g2.moveBy(const Offset(0, -140));
    await t.pump();
    expect(find.text('Release to decline'), findsOneWidget);
    await g2.up();
    await t.pumpAndSettle();
    expect(declined, 1);
  });

  testWidgets('swipe card shows green and red edge guides, and hides them when swiping is off', (t) async {
    Widget card(bool enabled) => _host(DropSwipeDecision(enabled: enabled, onAccept: () {}, onDecline: () {}, child: const DropSheet(child: SizedBox(height: 120, child: Text('Request')))));
    await t.pumpWidget(card(true));
    expect(find.byIcon(Icons.keyboard_double_arrow_down), findsOneWidget);
    expect(find.byIcon(Icons.keyboard_double_arrow_up), findsOneWidget);
    await t.pumpWidget(card(false));
    expect(find.byIcon(Icons.keyboard_double_arrow_down), findsNothing);
  });

  testWidgets('cash panel and paid card still work on glass, in dark mode too', (t) async {
    var done = 0;
    await t.pumpWidget(_host(
      DropSheet(child: DropCashCollectPanel(amountText: '₦2,500', onConfirm: () async {}, onFinished: () => done++, finishAfter: const Duration(seconds: 5))),
      brightness: Brightness.dark,
    ));
    expect(find.text('Cash collected'), findsOneWidget);
    await t.tap(find.text('Cash collected'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 100));
    expect(find.byKey(const Key('cash-collected-title')), findsOneWidget);
    await t.tap(find.text('Done'));
    expect(done, 1);
    await t.pump(const Duration(seconds: 6));

    await t.pumpWidget(_host(const DropCashPaidCard(collected: false, amountText: '₦2,500')));
    expect(find.byKey(const Key('cash-waiting-title')), findsOneWidget);
    await t.pumpWidget(_host(const DropCashPaidCard(collected: true, amountText: '₦2,500')));
    await t.pump(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('cash-paid-title')), findsOneWidget);
    await t.pump(const Duration(seconds: 2));
  });
}
