import 'package:flutter/foundation.dart' show VoidCallback;
import 'package:latlong2/latlong.dart';

import 'RouteGeometry.dart';

/// Loads the road line between two points. The app passes RouteLineApi.fetch.
typedef RouteFetch = Future<List<LatLng>> Function(LatLng from, LatLng to);

/// The road line of one trip leg (to the pickup, or pickup to drop-off) for the rider and driver maps.
///
/// Rules that stop the line blinking and the server being hammered:
///  * the line is fetched ONCE per leg. The leg's [sync] key must NOT contain live GPS coordinates;
///  * a new GPS fix never clears or refetches the line;
///  * the line is only fetched again when the vehicle is clearly off it ([offRouteMeters]), at most once
///    per [rerouteGap], and the old line stays on screen until the new one arrives;
///  * a failed fetch is retried no faster than every [retryGap];
///  * the part already driven is trimmed only when the vehicle passes a route point or moves
///    [redrawMeters], so the drawn list does not change on every fix.
class TripRoute {
  /// The vehicle counts as "on the line" (and is drawn on it) within this distance.
  static const double snapMeters = 80;

  /// Further than this from the line means the driver took another road: fetch a new line.
  static const double offRouteMeters = 120;

  /// The trimmed line is rebuilt when the vehicle moved this far since the last trim.
  static const double redrawMeters = 12;

  static const Duration rerouteGap = Duration(seconds: 20);
  static const Duration retryGap = Duration(seconds: 15);

  List<LatLng> _line = const [];
  String? _key;
  bool _loading = false;
  int _generation = 0;
  DateTime? _attemptAt;
  int _requests = 0;

  LatLng? _snapFor;
  RouteSnap? _snap;
  bool _snapKnown = false;
  List<LatLng>? _drawn;
  int _drawnIndex = -2;
  LatLng? _drawnStart;

  /// The whole line as last fetched (empty until it loads).
  List<LatLng> get line => _line;

  /// True when a line is loaded or a leg is being loaded.
  bool get hasRoute => _line.isNotEmpty || _key != null;

  /// How many times the server was asked for this trip's line(s). Exposed for tests.
  int get requests => _requests;

  void _setLine(List<LatLng> value) {
    _line = value;
    _snapKnown = false;
    _snapFor = null;
    _snap = null;
    _drawn = null;
    _drawnIndex = -2;
    _drawnStart = null;
  }

  /// Where [p] sits on the line, or null when there is no line or [p] is not close to it.
  RouteSnap? snap(LatLng? p) {
    if (p == null || _line.length < 2) return null;
    if (!_snapKnown || _snapFor != p) {
      final s = RouteGeometry.snap(_line, p);
      _snap = s != null && s.meters < snapMeters ? s : null;
      _snapFor = p;
      _snapKnown = true;
    }
    return _snap;
  }

  /// The line still ahead of [position]. Returns the same list object until it really changes.
  List<LatLng> remaining(LatLng? position) {
    final s = snap(position);
    if (s == null) {
      _drawn = null;
      _drawnIndex = -2;
      return _line;
    }
    final drawn = _drawn, start = _drawnStart;
    final fresh = drawn == null || start == null || s.index != _drawnIndex || RouteGeometry.meters(s.point, start) >= redrawMeters;
    if (fresh) {
      _drawn = RouteGeometry.remaining(_line, s);
      _drawnIndex = s.index;
      _drawnStart = s.point;
    }
    return _drawn!;
  }

  /// Call whenever the inputs may have changed (a build, a new fix). Cheap when nothing is due.
  ///
  /// [key] names the leg and holds no live GPS. [waypoints] is called only when a fetch starts, so it can
  /// use the vehicle's current position as the origin. [position] is the live vehicle position, used only
  /// to notice that it left the line.
  void sync({
    required String key,
    required List<LatLng> Function() waypoints,
    required RouteFetch fetch,
    required VoidCallback onChanged,
    required bool Function() alive,
    LatLng? position,
    void Function(List<LatLng> line, List<LatLng> waypoints)? onLoaded,
    DateTime? now,
  }) {
    final t = now ?? DateTime.now();
    void start() => _start(t, waypoints, fetch, onChanged, alive, onLoaded);

    if (key != _key) {
      final hadLine = _line.isNotEmpty;
      _key = key;
      _generation++;
      _loading = false;
      _attemptAt = null;
      _setLine(const []);
      if (hadLine) onChanged();
      start();
      return;
    }
    if (_loading) return;
    final since = _attemptAt == null ? null : t.difference(_attemptAt!);
    if (_line.length < 2) {
      if (since == null || since >= retryGap) start();
      return;
    }
    if (position != null && (since == null || since >= rerouteGap)) {
      final s = RouteGeometry.snap(_line, position);
      if (s != null && s.meters > offRouteMeters) start();
    }
  }

  void _start(
    DateTime t,
    List<LatLng> Function() waypoints,
    RouteFetch fetch,
    VoidCallback onChanged,
    bool Function() alive,
    void Function(List<LatLng> line, List<LatLng> waypoints)? onLoaded,
  ) {
    _attemptAt = t;
    final points = waypoints();
    if (points.length < 2) {
      _loading = false;
      return;
    }
    _loading = true;
    _requests++;
    final gen = _generation;
    () async {
      final all = <LatLng>[];
      try {
        for (var i = 0; i < points.length - 1; i++) {
          final segment = await fetch(points[i], points[i + 1]);
          if (segment.isNotEmpty) all.addAll(all.isEmpty ? segment : segment.skip(1));
        }
      } catch (_) {
        // A failed fetch leaves the pins only; sync retries after retryGap.
      }
      if (gen != _generation) return; // another leg started meanwhile
      _loading = false;
      if (!alive()) return;
      if (all.length > 1) {
        _setLine(all);
        onChanged();
        onLoaded?.call(all, points);
      }
    }();
  }

  /// Forget the line (trip ended).
  void clear() {
    _key = null;
    _generation++;
    _loading = false;
    _attemptAt = null;
    _setLine(const []);
  }
}
