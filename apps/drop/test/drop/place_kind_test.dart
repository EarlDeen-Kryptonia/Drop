import 'package:drop/drop/widgets/drop_place_kind.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('every type DROP offers has its own icon, and unknown types get the plain pin', () {
    final seen = <IconData>{};
    for (final k in kDropPlaceKinds) {
      seen.add(dropPlaceIcon(k.$1));
    }
    expect(seen.length, kDropPlaceKinds.length);
    expect(dropPlaceIcon(null), Icons.location_on_outlined);
    expect(dropPlaceIcon('spaceship'), Icons.location_on_outlined);
    expect(dropPlaceIcon(null, fallback: Icons.place_outlined), Icons.place_outlined);
  });

  testWidgets('Name this place needs a name, and returns it with the chosen type', (tester) async {
    DropNamedPlace? result;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (c) => Scaffold(body: TextButton(onPressed: () async => result = await showNamePlaceSheet(c, address: 'QPVG+8QM, Lokoja'), child: const Text('open'))),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('Name this place'), findsOneWidget);

    // Too short: nothing is sent.
    await tester.tap(find.byKey(const ValueKey('name-place-send')));
    await tester.pumpAndSettle();
    expect(result, isNull);
    expect(find.text('Name this place'), findsOneWidget);

    await tester.enterText(find.byKey(const ValueKey('name-place-field')), '  Qube luxury lifestyle ');
    await tester.tap(find.text('Lounge'));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('name-place-send')));
    await tester.pumpAndSettle();
    expect(result?.name, 'Qube luxury lifestyle');
    expect(result?.kind, 'lounge');
  });
}
