import 'package:latlong2/latlong.dart';

/// Where a gliding marker is drawn and which way it faces.
class GlidePose {
  final LatLng point;
  final double heading;
  const GlidePose(this.point, this.heading);
}

/// Moves a vehicle marker smoothly from one GPS fix to the next instead of jumping.
///
/// Pure Dart on purpose: it only needs "what time is it", so it is tested without a screen.
/// Feed it every new fix with [update]; read the pose to draw with [at] on every frame.
class MarkerGlide {
  /// Fixes closer than this (metres) and facing the same way are treated as GPS jitter.
  static const double jitterMeters = 0.8;

  /// A jump bigger than this (metres) is a reconnect or app resume: snap, do not glide across town.
  static const double snapMeters = 500;

  static const Duration minDuration = Duration(milliseconds: 600);
  static const Duration maxDuration = Duration(milliseconds: 4500);
  static const Duration firstDuration = Duration(milliseconds: 1000);

  static const Distance _distance = Distance();

  GlidePose? _from;
  GlidePose? _to;
  DateTime? _start;
  DateTime? _lastFix;
  Duration _duration = firstDuration;

  /// The most recent fix the marker is heading to, or null before the first one.
  GlidePose? get target => _to;

  /// True while the marker is still travelling to its target.
  bool isGliding(DateTime now) {
    final start = _start;
    if (start == null || _to == null) return false;
    return now.difference(start) < _duration;
  }

  /// Registers a new fix. Returns true when the drawn pose will change.
  bool update(LatLng point, double heading, {DateTime? now}) {
    final t = now ?? DateTime.now();
    final h = _norm(heading);
    final known = _to;
    // The very same fix again (a rebuild, not a new GPS reading): keep gliding undisturbed.
    if (known != null && known.point == point && _angleDiff(known.heading, h).abs() < 0.01) return false;
    final current = _to == null ? null : at(t);
    if (current == null) {
      _from = _to = GlidePose(point, h);
      _start = null;
      _lastFix = t;
      return true;
    }
    final meters = _distance.as(LengthUnit.Meter, current.point, point);
    final turn = _angleDiff(current.heading, h).abs();
    if (meters < jitterMeters && turn < 3) return false;

    // The glide lasts about as long as it took the next fix to arrive, so motion looks continuous.
    final gap = _lastFix == null ? firstDuration : t.difference(_lastFix!);
    _lastFix = t;
    if (meters > snapMeters) {
      _from = _to = GlidePose(point, h);
      _start = null;
      return true;
    }
    _from = current;
    _to = GlidePose(point, h);
    _start = t;
    _duration = gap < minDuration ? minDuration : (gap > maxDuration ? maxDuration : gap);
    return true;
  }

  /// The pose to draw at [now].
  GlidePose at(DateTime now) {
    final to = _to;
    if (to == null) throw StateError('MarkerGlide.at called before the first update');
    final from = _from, start = _start;
    if (from == null || start == null) return to;
    final f = now.difference(start).inMicroseconds / _duration.inMicroseconds;
    if (f >= 1) return to;
    final t = f <= 0 ? 0.0 : f;
    return GlidePose(
      LatLng(
        from.point.latitude + (to.point.latitude - from.point.latitude) * t,
        from.point.longitude + (to.point.longitude - from.point.longitude) * t,
      ),
      _norm(from.heading + _angleDiff(from.heading, to.heading) * t),
    );
  }

  static double _norm(double deg) => ((deg % 360) + 360) % 360;

  /// Shortest signed turn from [a] to [b], in degrees (-180..180].
  static double _angleDiff(double a, double b) {
    final d = ((b - a + 540) % 360) - 180;
    return d == -180 ? 180 : d;
  }

  /// Exposed for tests.
  static double angleDiff(double a, double b) => _angleDiff(a, b);
}
