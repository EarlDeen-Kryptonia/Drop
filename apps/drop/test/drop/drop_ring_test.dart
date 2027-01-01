import 'dart:math' as math;

import 'package:drop/components/DropMap.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

void main() {
  test('the ring is a closed shape whose points sit at the radius', () {
    const centre = LatLng(7.7808, 6.7321);
    final ring = DropRing(centre, 5000);
    final pts = ring.points();
    expect(pts.length, 73);
    expect(pts.first.latitude, closeTo(pts.last.latitude, 1e-9));
    expect(pts.first.longitude, closeTo(pts.last.longitude, 1e-9));
    const d = Distance();
    for (final p in pts) {
      expect(d(centre, p), closeTo(5000, 60));
    }
  });

  test('rings with the same centre and radius are equal, so the map does not redraw them', () {
    const a = LatLng(6.5, 3.3);
    expect(DropRing(a, 3000) == DropRing(a, 3000), isTrue);
    expect(DropRing(a, 3000) == DropRing(a, 3500), isFalse);
    expect(DropRing(a, 3000).points(8).length, 9);
    expect(math.pi > 3, isTrue);
  });
}
