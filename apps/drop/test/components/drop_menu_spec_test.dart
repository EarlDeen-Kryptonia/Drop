import 'dart:io';

import 'package:drop/components/DropMenuSpec.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  List<String> ids(List<MenuEntry> m) => m.map((e) => e.id).toList();

  test('passenger menu is short and in the agreed order', () {
    expect(DropMenuSpec.passenger.length, lessThanOrEqualTo(7));
    expect(ids(DropMenuSpec.passenger), ['rides_hub', 'wallet_hub', 'courier', 'safety_hub', 'refer', 'help_hub', 'settings_hub']);
  });

  test('driver menu is short and in the agreed order', () {
    expect(DropMenuSpec.driver.length, lessThanOrEqualTo(8));
    expect(ids(DropMenuSpec.driver), ['trips_hub', 'earnings_hub', 'wallet_hub', 'vehicle_hub', 'safety_hub', 'refer', 'help_hub', 'settings_hub']);
  });

  test('nothing the old passenger menu offered was lost', () {
    final reachable = DropMenuSpec.destinationIds(DropMenuSpec.passenger);
    expect(DropMenuSpec.legacyPassenger.difference(reachable), isEmpty);
  });

  test('nothing the old driver menu offered was lost', () {
    final reachable = DropMenuSpec.destinationIds(DropMenuSpec.driver);
    expect(DropMenuSpec.legacyDriver.difference(reachable), isEmpty);
  });

  test('Courier is a passenger row, one tap away, and not in the driver menu', () {
    final courier = DropMenuSpec.passenger.firstWhere((e) => e.id == 'courier');
    expect(courier.isHub, isFalse);
    expect(DropMenuSpec.destinationIds(DropMenuSpec.driver).contains('courier'), isFalse);
  });

  test('Log out and Call 112 are reachable in both modes', () {
    for (final menu in [DropMenuSpec.passenger, DropMenuSpec.driver]) {
      final reachable = DropMenuSpec.destinationIds(menu);
      expect(reachable.contains('logout'), isTrue);
      expect(reachable.contains('call_112'), isTrue);
    }
  });

  test('every row and every item has its own icon (no more Reviews that looks like Rides)', () {
    for (final menu in [DropMenuSpec.passenger, DropMenuSpec.driver]) {
      final top = menu.map((e) => '${e.icon.fontFamily}:${e.icon.codePoint}').toList();
      expect(top.toSet().length, top.length, reason: 'top-level icons repeat');
      for (final hub in menu.where((e) => e.isHub)) {
        final inner = hub.children.map((c) => '${c.icon.fontFamily}:${c.icon.codePoint}').toList();
        expect(inner.toSet().length, inner.length, reason: '${hub.id} icons repeat');
      }
    }
  });

  test('ids are unique inside a menu and titles are filled', () {
    for (final menu in [DropMenuSpec.passenger, DropMenuSpec.driver]) {
      final rowIds = ids(menu);
      expect(rowIds.toSet().length, rowIds.length);
      final leafIds = [for (final e in menu) if (e.isHub) ...e.children.map((c) => c.id) else e.id];
      expect(leafIds.toSet().length, leafIds.length, reason: 'a destination appears twice');
      for (final e in menu) {
        expect(e.title.trim(), isNotEmpty);
        for (final c in e.children) {
          expect(c.title.trim(), isNotEmpty);
        }
      }
    }
  });

  test('each hub is a short list (2 to 4 items)', () {
    for (final menu in [DropMenuSpec.passenger, DropMenuSpec.driver]) {
      for (final hub in menu.where((e) => e.isHub)) {
        expect(hub.children.length, inInclusiveRange(2, 4), reason: hub.id);
      }
    }
  });

  test('both drawers really open every destination in their menu', () {
    final files = <String, List<MenuEntry>>{
      'lib/components/drawer_component.dart': DropMenuSpec.passenger,
      'lib/driver/components/DrawerComponent.dart': DropMenuSpec.driver,
    };
    files.forEach((path, menu) {
      final src = File(path).readAsStringSync();
      for (final id in DropMenuSpec.destinationIds(menu)) {
        expect(src.contains("case '$id':"), isTrue, reason: '$path has no handler for "$id"');
      }
      final name = identical(menu, DropMenuSpec.passenger) ? 'passenger' : 'driver';
      expect(src.contains('DropMenuSpec.$name'), isTrue, reason: '$path does not use the shared menu');
    });
  });
}
