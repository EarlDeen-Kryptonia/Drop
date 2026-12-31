import 'package:drop/drop/widgets/drop_viewing_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _host(Widget child, {Brightness brightness = Brightness.light}) => MaterialApp(
      theme: ThemeData(brightness: brightness),
      home: MediaQuery(
        data: const MediaQueryData(size: Size(360, 740)),
        child: Scaffold(body: Align(alignment: Alignment.topCenter, child: Padding(padding: const EdgeInsets.all(16), child: child))),
      ),
    );

void main() {
  test('fromRide reads the server shape, and ignores anything else', () {
    expect(DropViewingCard.fromRide(null), isNull);
    expect(DropViewingCard.fromRide('x'), isNull);
    expect(DropViewingCard.fromRide({'count': 'many'}), isNull);
    final c = DropViewingCard.fromRide({'count': 5, 'photos': ['https://x/a.jpg', null, 42, '']})!;
    expect(c.count, 5);
    expect(c.photos, ['https://x/a.jpg', null, null, null]);
    expect(DropViewingCard.fromRide({'count': 0})!.photos, isEmpty);
  });

  testWidgets('shows the count, the photos (two then a +N bubble) and the live marker', (t) async {
    await t.pumpWidget(_host(const DropViewingCard(count: 5, photos: [null, null, null])));
    expect(find.byKey(const Key('drivers-viewing')), findsOneWidget);
    expect(find.text('5'), findsOneWidget);
    expect(find.text('drivers viewing'), findsOneWidget);
    expect(find.text('+3'), findsOneWidget);
    expect(find.byIcon(Icons.person), findsNWidgets(2));
    expect(find.text('Live'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('one driver, three drivers and nobody', (t) async {
    await t.pumpWidget(_host(const DropViewingCard(count: 1, photos: [null])));
    expect(find.text('driver viewing'), findsOneWidget);
    expect(find.byIcon(Icons.person), findsOneWidget);

    await t.pumpWidget(_host(const DropViewingCard(count: 3, photos: [null, null, null])));
    expect(find.byIcon(Icons.person), findsNWidgets(3));
    expect(find.textContaining('+'), findsNothing);

    await t.pumpWidget(_host(const DropViewingCard(count: 0, photos: [])));
    expect(find.text('Waiting for drivers'), findsOneWidget);
    expect(find.byIcon(Icons.person), findsNothing);
    expect(find.byKey(const Key('drivers-viewing-count')), findsNothing);
  });

  testWidgets('a photo that cannot load falls back to the silhouette, in dark mode too', (t) async {
    await t.pumpWidget(_host(const DropViewingCard(count: 2, photos: ['http://127.0.0.1:1/missing.jpg', null]), brightness: Brightness.dark));
    await t.pump();
    await t.pump(const Duration(milliseconds: 200));
    expect(find.byKey(const Key('drivers-viewing')), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
  });
}
