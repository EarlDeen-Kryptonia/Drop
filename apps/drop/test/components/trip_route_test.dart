import 'dart:async';

import 'package:drop/components/TripRoute.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

/// A straight north-south road: lat 9.010 (start) down to lat 9.000 (pickup) at lng 7.0.
const pickup = LatLng(9.0, 7.0);

Future<List<LatLng>> straightFetch(LatLng a, LatLng b) async => [a, LatLng((a.latitude + b.latitude) / 2, a.longitude), b];

void main() {
  final t0 = DateTime(2026, 11, 29, 12);

  test('fetches the line once per leg however many GPS fixes arrive', () async {
    final route = TripRoute();
    var changes = 0;
    var calls = 0;
    Future<List<LatLng>> fetch(LatLng a, LatLng b) { calls++; return straightFetch(a, b); }
    for (var i = 0; i < 60; i++) {
      final here = LatLng(9.010 - 0.00005 * i, 7.0); // driving along the road
      route.sync(
        key: 'ride1:toPickup',
        waypoints: () => [here, pickup],
        fetch: fetch,
        onChanged: () => changes++,
        alive: () => true,
        position: here,
        now: t0.add(Duration(seconds: i)),
      );
      await Future<void>.delayed(Duration.zero);
    }
    expect(calls, 1);
    expect(route.requests, 1);
    expect(route.line.length, greaterThan(1));
    expect(changes, 1, reason: 'the line is only published once, never cleared');
  });

  test('the key holds no live GPS: a moving driver never changes the leg', () async {
    final route = TripRoute();
    var cleared = 0;
    route.sync(key: 'r:toPickup', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: straightFetch, onChanged: () => cleared++, alive: () => true, now: t0);
    await Future<void>.delayed(Duration.zero);
    final first = route.line;
    for (var i = 1; i < 20; i++) {
      route.sync(key: 'r:toPickup', waypoints: () => [LatLng(9.01 - i * 0.0001, 7.0), pickup], fetch: straightFetch, onChanged: () => cleared++, alive: () => true, now: t0.add(Duration(seconds: i)));
    }
    expect(identical(route.line, first), isTrue);
    expect(route.requests, 1);
  });

  test('a new leg replaces the line and fetches once', () async {
    final route = TripRoute();
    route.sync(key: 'r:toPickup', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: straightFetch, onChanged: () {}, alive: () => true, now: t0);
    await Future<void>.delayed(Duration.zero);
    expect(route.line, isNotEmpty);
    var changed = 0;
    route.sync(key: 'r:trip', waypoints: () => [pickup, const LatLng(8.99, 7.0)], fetch: straightFetch, onChanged: () => changed++, alive: () => true, now: t0.add(const Duration(minutes: 5)));
    expect(route.line, isEmpty, reason: 'the old leg is dropped at once');
    await Future<void>.delayed(Duration.zero);
    expect(route.line.last, const LatLng(8.99, 7.0));
    expect(route.requests, 2);
    expect(changed, 2); // cleared, then loaded
  });

  test('leaving the road refetches, but only after the gap, and the old line stays until the new one arrives', () async {
    final route = TripRoute();
    route.sync(key: 'r:toPickup', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: straightFetch, onChanged: () {}, alive: () => true, now: t0);
    await Future<void>.delayed(Duration.zero);
    final old = route.line;
    const off = LatLng(9.005, 7.003); // about 330 m east of the road
    final pending = Completer<List<LatLng>>();
    Future<List<LatLng>> slow(LatLng a, LatLng b) => pending.future;

    route.sync(key: 'r:toPickup', waypoints: () => [off, pickup], fetch: slow, onChanged: () {}, alive: () => true, position: off, now: t0.add(const Duration(seconds: 5)));
    expect(route.requests, 1, reason: 'too soon after the last fetch');

    route.sync(key: 'r:toPickup', waypoints: () => [off, pickup], fetch: slow, onChanged: () {}, alive: () => true, position: off, now: t0.add(const Duration(seconds: 25)));
    expect(route.requests, 2);
    expect(identical(route.line, old), isTrue, reason: 'old line stays while the new one loads');

    // Still loading: more fixes must not start another request.
    route.sync(key: 'r:toPickup', waypoints: () => [off, pickup], fetch: slow, onChanged: () {}, alive: () => true, position: off, now: t0.add(const Duration(seconds: 60)));
    expect(route.requests, 2);

    pending.complete([off, pickup]);
    await Future<void>.delayed(Duration.zero);
    expect(route.line, [off, pickup]);
  });

  test('a driver a little off the line (GPS drift) does not trigger a refetch', () async {
    final route = TripRoute();
    route.sync(key: 'r:toPickup', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: straightFetch, onChanged: () {}, alive: () => true, now: t0);
    await Future<void>.delayed(Duration.zero);
    const drift = LatLng(9.005, 7.0006); // about 65 m east
    route.sync(key: 'r:toPickup', waypoints: () => [drift, pickup], fetch: straightFetch, onChanged: () {}, alive: () => true, position: drift, now: t0.add(const Duration(minutes: 3)));
    expect(route.requests, 1);
  });

  test('a failed fetch is retried no faster than the retry gap', () async {
    final route = TripRoute();
    Future<List<LatLng>> fail(LatLng a, LatLng b) async => const [];
    void go(int s) => route.sync(key: 'r:toPickup', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: fail, onChanged: () {}, alive: () => true, now: t0.add(Duration(seconds: s)));
    go(0);
    await Future<void>.delayed(Duration.zero);
    go(5);
    go(10);
    expect(route.requests, 1);
    go(16);
    expect(route.requests, 2);
  });

  test('a throwing fetch leaves no line and does not crash', () async {
    final route = TripRoute();
    route.sync(key: 'k', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: (a, b) async => throw Exception('offline'), onChanged: () {}, alive: () => true, now: t0);
    await Future<void>.delayed(Duration.zero);
    expect(route.line, isEmpty);
  });

  test('a result that arrives after the screen is gone is ignored', () async {
    final route = TripRoute();
    var alive = true;
    var changes = 0;
    final pending = Completer<List<LatLng>>();
    route.sync(key: 'k', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: (a, b) => pending.future, onChanged: () => changes++, alive: () => alive, now: t0);
    alive = false;
    pending.complete([const LatLng(9.01, 7.0), pickup]);
    await Future<void>.delayed(Duration.zero);
    expect(changes, 0);
  });

  test('onLoaded gets the line and the waypoints once', () async {
    final route = TripRoute();
    var loaded = 0;
    List<LatLng>? pts;
    route.sync(key: 'choose', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: straightFetch, onChanged: () {}, alive: () => true, onLoaded: (line, p) { loaded++; pts = p; }, now: t0);
    await Future<void>.delayed(Duration.zero);
    expect(loaded, 1);
    expect(pts, [const LatLng(9.01, 7.0), pickup]);
  });

  group('remaining line', () {
    Future<TripRoute> loaded() async {
      final route = TripRoute();
      route.sync(key: 'k', waypoints: () => [const LatLng(9.002, 7.0), const LatLng(9.0, 7.0)], fetch: (a, b) async => const [LatLng(9.002, 7.0), LatLng(9.001, 7.0), LatLng(9.0, 7.0)], onChanged: () {}, alive: () => true, now: t0);
      await Future<void>.delayed(Duration.zero);
      return route;
    }

    test('returns the very same list until the vehicle moves 12 m or passes a point', () async {
      final route = await loaded();
      final a = route.remaining(const LatLng(9.0019, 7.0));
      final b = route.remaining(const LatLng(9.00188, 7.0)); // about 1 m further
      expect(identical(a, b), isTrue);
      final c = route.remaining(const LatLng(9.0017, 7.0)); // about 22 m further
      expect(identical(a, c), isFalse);
      final d = route.remaining(const LatLng(9.0007, 7.0)); // passed the middle point
      expect(d.first.latitude, closeTo(9.0007, 1e-6));
      expect(d.length, 2);
    });

    test('far from the line it shows the whole line and no snapped point', () async {
      final route = await loaded();
      const far = LatLng(9.001, 7.01); // over 1 km east
      expect(route.snap(far), isNull);
      expect(identical(route.remaining(far), route.line), isTrue);
      expect(identical(route.remaining(null), route.line), isTrue);
    });
  });

  test('clear forgets the leg', () async {
    final route = TripRoute();
    route.sync(key: 'k', waypoints: () => [const LatLng(9.01, 7.0), pickup], fetch: straightFetch, onChanged: () {}, alive: () => true, now: t0);
    await Future<void>.delayed(Duration.zero);
    expect(route.hasRoute, isTrue);
    route.clear();
    expect(route.hasRoute, isFalse);
    expect(route.line, isEmpty);
  });
}
