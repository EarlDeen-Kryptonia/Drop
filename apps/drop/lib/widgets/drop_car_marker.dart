import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import 'drop_car_loader.dart' show DropCarColors;

// ============================================================================
// DROP CAR MARKER + SMOOTH LIVE MAP
//
// Fixes the "rapid blink" of the car and route line by:
//   1. Rendering the car icon ONCE and caching it (never rebuilt per update).
//   2. Using ONE fixed MarkerId and ONE fixed PolylineId (never new ids).
//   3. Animating the car between GPS fixes (no teleport-and-redraw).
//   4. Rebuilding the route polyline only when the car passes a route point,
//      not on every GPS tick or animation frame.
//
// Requires: google_maps_flutter >= 2.10 (BitmapDescriptor.bytes).
// On an older version, replace BitmapDescriptor.bytes(...) with
// BitmapDescriptor.fromBytes(bytes, size: Size(w, h)).
// ============================================================================

/// Paints the top-down Drop car, facing UP, centred on (0,0).
void paintDropCar(Canvas canvas, double w, double l) {
  final Rect body = Rect.fromCenter(center: Offset.zero, width: w, height: l);
  final RRect bodyR = RRect.fromRectAndRadius(body, Radius.circular(w * 0.38));

  canvas.drawRRect(
    bodyR.shift(Offset(0, w * 0.08)),
    Paint()
      ..color = Colors.black.withValues(alpha: 0.35)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.15),
  );

  canvas.drawRRect(bodyR, Paint()..color = const Color(0xFFF2F4F7));

  canvas.drawRRect(
    bodyR.deflate(w * 0.06),
    Paint()
      ..shader = const LinearGradient(
        begin: Alignment.centerLeft,
        end: Alignment.centerRight,
        colors: [Color(0xFF8E97A8), Color(0xFFB9C0CE), Color(0xFF8E97A8)],
      ).createShader(body),
  );

  final Paint glass = Paint()..color = const Color(0xFF4E5B78);
  final Paint roof = Paint()..color = const Color(0xFF6A7792);
  final double gw = w * 0.66;

  canvas.drawPath(
    Path()
      ..moveTo(-gw / 2, -l * 0.14)
      ..quadraticBezierTo(0, -l * 0.30, gw / 2, -l * 0.14)
      ..lineTo(gw * 0.46, -l * 0.04)
      ..lineTo(-gw * 0.46, -l * 0.04)
      ..close(),
    glass,
  );

  canvas.drawRRect(
    RRect.fromRectAndRadius(
      Rect.fromCenter(
        center: Offset(0, l * 0.07),
        width: gw * 0.92,
        height: l * 0.20,
      ),
      Radius.circular(w * 0.1),
    ),
    roof,
  );

  canvas.drawPath(
    Path()
      ..moveTo(-gw * 0.44, l * 0.19)
      ..lineTo(gw * 0.44, l * 0.19)
      ..quadraticBezierTo(0, l * 0.28, -gw * 0.44, l * 0.19)
      ..close(),
    glass,
  );

  canvas.drawRRect(
    RRect.fromRectAndRadius(
      Rect.fromLTWH(-w * 0.40, l * 0.44, w * 0.80, l * 0.035),
      const Radius.circular(2),
    ),
    Paint()..color = DropCarColors.red,
  );

  final Paint headlight = Paint()..color = const Color(0xFFFFF6C8);
  canvas.drawCircle(Offset(-w * 0.28, -l * 0.44), w * 0.07, headlight);
  canvas.drawCircle(Offset(w * 0.28, -l * 0.44), w * 0.07, headlight);

  final Paint mirror = Paint()..color = const Color(0xFFDDE1E8);
  canvas.drawOval(
    Rect.fromCenter(
        center: Offset(-w * 0.54, -l * 0.10), width: w * 0.12, height: l * 0.06),
    mirror,
  );
  canvas.drawOval(
    Rect.fromCenter(
        center: Offset(w * 0.54, -l * 0.10), width: w * 0.12, height: l * 0.06),
    mirror,
  );
}

/// Renders the car to a map icon ONCE and caches it for the whole app session.
class DropCarIcon {
  DropCarIcon._();

  static Future<BitmapDescriptor>? _loading;
  static final Map<String, Future<Uint8List>> _pngs = <String, Future<Uint8List>>{};

  /// PNG of the car on a square transparent canvas, facing UP, for any map
  /// provider (Google, MapLibre, Mapbox, OSM). Rendered once per size and cached.
  /// [logical] is the square's side in logical pixels; the PNG is [logical] x
  /// [pixelRatio] pixels, so it stays sharp on dense screens.
  static Future<Uint8List> png({double logical = 72, double pixelRatio = 2}) {
    return _pngs.putIfAbsent('$logical@$pixelRatio', () async {
      final double carL = logical * 0.78;
      final double carW = carL * 0.46;
      final ui.PictureRecorder recorder = ui.PictureRecorder();
      final Canvas canvas = Canvas(recorder);
      canvas.scale(pixelRatio);
      canvas.translate(logical / 2, logical / 2);
      paintDropCar(canvas, carW, carL);
      final int side = (logical * pixelRatio).ceil();
      final ui.Image image = await recorder.endRecording().toImage(side, side);
      final ByteData? data =
          await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      return data!.buffer.asUint8List();
    });
  }

  /// [logicalWidth] is the canvas width in logical pixels (map icon width).
  static Future<BitmapDescriptor> load({double logicalWidth = 48}) {
    return _loading ??= _render(logicalWidth);
  }

  static Future<BitmapDescriptor> _render(double cw) async {
    const double pixelRatio = 3.0;
    final double ch = cw * 2.6;
    final double carW = cw * 0.62;
    final double carL = carW / 0.46;

    final ui.PictureRecorder recorder = ui.PictureRecorder();
    final Canvas canvas = Canvas(recorder);
    canvas.scale(pixelRatio);
    canvas.translate(cw / 2, ch / 2);
    paintDropCar(canvas, carW, carL);

    final ui.Image image = await recorder.endRecording().toImage(
          (cw * pixelRatio).ceil(),
          (ch * pixelRatio).ceil(),
        );
    final ByteData? data =
        await image.toByteData(format: ui.ImageByteFormat.png);
    final Uint8List bytes = data!.buffer.asUint8List();

    return BitmapDescriptor.bytes(bytes, width: cw, height: ch);
  }
}

// ----------------------------------------------------------------------------
// Geo helpers
// ----------------------------------------------------------------------------

double _meters(LatLng a, LatLng b) {
  const double r = 6371000;
  final double dLat = _rad(b.latitude - a.latitude);
  final double dLng = _rad(b.longitude - a.longitude);
  final double h = math.sin(dLat / 2) * math.sin(dLat / 2) +
      math.cos(_rad(a.latitude)) *
          math.cos(_rad(b.latitude)) *
          math.sin(dLng / 2) *
          math.sin(dLng / 2);
  return 2 * r * math.asin(math.min(1, math.sqrt(h)));
}

double _bearing(LatLng a, LatLng b) {
  final double p1 = _rad(a.latitude);
  final double p2 = _rad(b.latitude);
  final double dl = _rad(b.longitude - a.longitude);
  final double y = math.sin(dl) * math.cos(p2);
  final double x =
      math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl);
  return (_deg(math.atan2(y, x)) + 360) % 360;
}

double _rad(double d) => d * math.pi / 180;
double _deg(double r) => r * 180 / math.pi;

double _lerpAngle(double from, double to, double t) {
  final double diff = ((to - from + 540) % 360) - 180; // shortest path
  return (from + diff * t + 360) % 360;
}

// ----------------------------------------------------------------------------
// Smooth car animation
// ----------------------------------------------------------------------------

class DropCarPose {
  const DropCarPose(this.position, this.bearing);
  final LatLng position;
  final double bearing;
}

/// Feeds the marker a smooth stream of poses between GPS fixes.
class DropCarAnimator {
  DropCarAnimator({required TickerProvider vsync})
      : _controller = AnimationController(
          vsync: vsync,
          duration: const Duration(milliseconds: 1000),
        ) {
    _controller.addListener(_onTick);
  }

  final AnimationController _controller;
  final ValueNotifier<DropCarPose?> pose = ValueNotifier<DropCarPose?>(null);

  DropCarPose? _from;
  DropCarPose? _to;

  /// Call on every new driver location. [duration] should roughly match how
  /// often fixes arrive (default 1s).
  void update(
    LatLng next, {
    double? heading,
    Duration duration = const Duration(milliseconds: 1000),
  }) {
    final DropCarPose? current = pose.value;

    if (current == null) {
      pose.value = DropCarPose(next, heading ?? 0);
      return;
    }

    final double dist = _meters(current.position, next);

    // Ignore GPS jitter.
    if (dist < 0.8) return;

    final double bearing =
        heading ?? (dist > 3 ? _bearing(current.position, next) : current.bearing);

    // Big jump (reconnect, app resume): snap instead of gliding across town.
    if (dist > 500) {
      _controller.stop();
      pose.value = DropCarPose(next, bearing);
      return;
    }

    _from = current;
    _to = DropCarPose(next, bearing);
    _controller.duration = duration;
    _controller.forward(from: 0);
  }

  void _onTick() {
    final DropCarPose? a = _from;
    final DropCarPose? b = _to;
    if (a == null || b == null) return;
    final double t = _controller.value;
    pose.value = DropCarPose(
      LatLng(
        a.position.latitude + (b.position.latitude - a.position.latitude) * t,
        a.position.longitude + (b.position.longitude - a.position.longitude) * t,
      ),
      _lerpAngle(a.bearing, b.bearing, t),
    );
  }

  void dispose() {
    _controller.dispose();
    pose.dispose();
  }
}

// ----------------------------------------------------------------------------
// Route line that only changes when the car passes a point
// ----------------------------------------------------------------------------

class DropRoute {
  DropRoute(this.points);

  final List<LatLng> points;
  int _index = 0;

  List<LatLng> get remaining => points.sublist(_index);

  /// Returns true ONLY when the remaining line actually changed.
  bool advance(LatLng car) {
    if (points.length < 2) return false;
    final int end = math.min(_index + 40, points.length - 1);
    int best = _index;
    double bestDist = double.infinity;
    for (int i = _index; i <= end; i++) {
      final double d = _meters(car, points[i]);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best > _index) {
      _index = best;
      return true;
    }
    return false;
  }
}

// ----------------------------------------------------------------------------
// Ready-to-use live map
// ----------------------------------------------------------------------------

class DriverFix {
  const DriverFix(this.position, {this.heading});
  final LatLng position;
  final double? heading;
}

class DropLiveMap extends StatefulWidget {
  const DropLiveMap({
    super.key,
    required this.routePoints,
    required this.driverUpdates,
    this.routeColor = DropCarColors.deepOrange,
  });

  final List<LatLng> routePoints;
  final Stream<DriverFix> driverUpdates;
  final Color routeColor;

  @override
  State<DropLiveMap> createState() => _DropLiveMapState();
}

class _DropLiveMapState extends State<DropLiveMap>
    with SingleTickerProviderStateMixin {
  // FIXED ids: never generate these from time, index or hashCode.
  static const MarkerId _carId = MarkerId('drop_car');
  static const PolylineId _routeId = PolylineId('drop_route');

  late final DropCarAnimator _animator;
  late DropRoute _route;
  BitmapDescriptor? _carIcon;
  Set<Polyline> _polylines = <Polyline>{};
  StreamSubscription<DriverFix>? _sub;

  @override
  void initState() {
    super.initState();
    _animator = DropCarAnimator(vsync: this);
    _route = DropRoute(widget.routePoints);
    _polylines = _buildPolylines();

    DropCarIcon.load().then((icon) {
      if (mounted) setState(() => _carIcon = icon);
    });

    _sub = widget.driverUpdates.listen((fix) {
      _animator.update(fix.position, heading: fix.heading);
      if (_route.advance(fix.position)) {
        setState(() => _polylines = _buildPolylines());
      }
    });
  }

  @override
  void didUpdateWidget(covariant DropLiveMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Rebuild the route ONLY when the route itself really changed.
    if (!identical(oldWidget.routePoints, widget.routePoints)) {
      _route = DropRoute(widget.routePoints);
      _polylines = _buildPolylines();
    }
  }

  Set<Polyline> _buildPolylines() {
    return <Polyline>{
      Polyline(
        polylineId: _routeId,
        points: _route.remaining,
        color: widget.routeColor,
        width: 6,
        startCap: Cap.roundCap,
        endCap: Cap.roundCap,
        jointType: JointType.round,
      ),
    };
  }

  @override
  void dispose() {
    _sub?.cancel();
    _animator.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<DropCarPose?>(
      valueListenable: _animator.pose,
      builder: (context, pose, _) {
        final Set<Marker> markers = <Marker>{};
        if (pose != null && _carIcon != null) {
          markers.add(
            Marker(
              markerId: _carId,
              position: pose.position,
              rotation: pose.bearing,
              icon: _carIcon!,
              anchor: const Offset(0.5, 0.5),
              flat: true,
              zIndex: 10,
            ),
          );
        }
        return GoogleMap(
          initialCameraPosition: CameraPosition(
            target: widget.routePoints.first,
            zoom: 16,
          ),
          markers: markers,
          polylines: _polylines,
          myLocationButtonEnabled: false,
          zoomControlsEnabled: false,
          compassEnabled: false,
        );
      },
    );
  }
}
