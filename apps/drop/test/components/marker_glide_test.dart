import 'package:drop/components/MarkerGlide.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

void main() {
  final t0 = DateTime(2026, 11, 29, 12);
  // About 10 m north of the origin.
  const origin = LatLng(9.0, 7.0);
  const tenNorth = LatLng(9.0 + 0.0000898, 7.0);

  test('the first fix is drawn as is and is not gliding', () {
    final g = MarkerGlide();
    expect(g.update(origin, 90, now: t0), isTrue);
    final pose = g.at(t0);
    expect(pose.point, origin);
    expect(pose.heading, 90);
    expect(g.isGliding(t0), isFalse);
  });

  test('glides between fixes over about the time the next fix took, then lands exactly', () {
    final g = MarkerGlide()..update(origin, 0, now: t0);
    final t1 = t0.add(const Duration(seconds: 2));
    expect(g.update(tenNorth, 0, now: t1), isTrue);
    expect(g.isGliding(t1), isTrue);
    final half = g.at(t1.add(const Duration(seconds: 1)));
    expect(half.point.latitude, closeTo(9.0 + 0.0000449, 1e-9));
    expect(g.isGliding(t1.add(const Duration(seconds: 1))), isTrue);
    final done = t1.add(const Duration(seconds: 2));
    expect(g.isGliding(done), isFalse);
    expect(g.at(done).point, tenNorth);
    expect(g.at(done.add(const Duration(minutes: 5))).point, tenNorth);
  });

  test('the same fix again (a rebuild) does not restart the glide', () {
    final g = MarkerGlide()..update(origin, 0, now: t0);
    final t1 = t0.add(const Duration(seconds: 2));
    g.update(tenNorth, 0, now: t1);
    final mid = t1.add(const Duration(milliseconds: 700));
    final before = g.at(mid).point;
    expect(g.update(tenNorth, 0, now: mid), isFalse);
    expect(g.at(mid).point, before);
    expect(g.isGliding(t1.add(const Duration(milliseconds: 1900))), isTrue);
  });

  test('GPS jitter under a metre with no turn is ignored', () {
    final g = MarkerGlide()..update(origin, 45, now: t0);
    expect(g.update(const LatLng(9.0 + 0.000003, 7.0), 46, now: t0.add(const Duration(seconds: 1))), isFalse);
    expect(g.at(t0.add(const Duration(seconds: 2))).point, origin);
  });

  test('a jump over 500 m snaps instead of gliding across town', () {
    final g = MarkerGlide()..update(origin, 0, now: t0);
    const far = LatLng(9.02, 7.0);
    expect(g.update(far, 0, now: t0.add(const Duration(seconds: 3))), isTrue);
    expect(g.isGliding(t0.add(const Duration(seconds: 3))), isFalse);
    expect(g.at(t0.add(const Duration(seconds: 3))).point, far);
  });

  test('turning takes the short way round (350 to 10 passes through 0)', () {
    final g = MarkerGlide()..update(origin, 350, now: t0);
    final t1 = t0.add(const Duration(seconds: 2));
    g.update(tenNorth, 10, now: t1);
    final mid = g.at(t1.add(const Duration(seconds: 1))).heading;
    expect(mid < 1 || mid > 359, isTrue, reason: 'was $mid');
    expect(g.at(t1.add(const Duration(seconds: 2))).heading, closeTo(10, 1e-9));
  });

  test('glide time is clamped so it neither flashes nor drags', () {
    final g = MarkerGlide()..update(origin, 0, now: t0);
    // A fix 100 ms later still glides for at least the minimum.
    final t1 = t0.add(const Duration(milliseconds: 100));
    g.update(tenNorth, 0, now: t1);
    expect(g.isGliding(t1.add(const Duration(milliseconds: 500))), isTrue);
    expect(g.isGliding(t1.add(MarkerGlide.minDuration)), isFalse);
    // A fix after a long silence glides for at most the maximum.
    final g2 = MarkerGlide()..update(origin, 0, now: t0);
    final t2 = t0.add(const Duration(minutes: 2));
    g2.update(tenNorth, 0, now: t2);
    expect(g2.isGliding(t2.add(MarkerGlide.maxDuration)), isFalse);
  });

  test('angleDiff is the shortest signed turn', () {
    expect(MarkerGlide.angleDiff(350, 10), closeTo(20, 1e-9));
    expect(MarkerGlide.angleDiff(10, 350), closeTo(-20, 1e-9));
    expect(MarkerGlide.angleDiff(0, 180).abs(), closeTo(180, 1e-9));
  });
}
