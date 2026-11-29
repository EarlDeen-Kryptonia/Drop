import 'dart:math' as math;
import 'package:flutter/material.dart';

/// Drop brand colors (from the Drop logo). Named DropCarColors so it never clashes with the app's DropColors design tokens.
class DropCarColors {
  static const Color orange = Color(0xFFFC9600);
  static const Color deepOrange = Color(0xFFFD5901);
  static const Color red = Color(0xFFFC2E00);
  static const Color iconRed = Color(0xFFDD3315);
}

/// DropCarLoader
/// A car circling a track, leaving a fading Drop-orange-to-red trail.
/// No assets or packages needed. Pure Flutter (CustomPainter).
///
/// Usage:
///   const DropCarLoader()                       // default 160px
///   const DropCarLoader(size: 220)
///
/// Full-screen overlay:
///   const DropLoadingOverlay()
class DropCarLoader extends StatefulWidget {
  const DropCarLoader({
    super.key,
    this.size = 160,
    this.trailColors = const [
      DropCarColors.orange,
      DropCarColors.deepOrange,
      DropCarColors.red,
    ],
    this.duration = const Duration(milliseconds: 2200),
    this.trailSweep = 1.5 * math.pi,
    this.strokeWidth = 7,
  });

  final double size;

  /// Trail colors from tail (oldest) to head (next to the car).
  final List<Color> trailColors;
  final Duration duration;

  /// Length of the trail in radians (1.5π = three quarters of the circle).
  final double trailSweep;
  final double strokeWidth;

  @override
  State<DropCarLoader> createState() => _DropCarLoaderState();
}

class _DropCarLoaderState extends State<DropCarLoader>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  /// Still frame used when the phone asks for reduced motion.
  static const double _stillFrame = 0.12;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(vsync: this, duration: widget.duration)
      ..repeat();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      _controller.stop();
      _controller.value = _stillFrame;
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void didUpdateWidget(covariant DropCarLoader oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.duration != widget.duration) {
      _controller.duration = widget.duration;
      if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) return;
      _controller
        ..reset()
        ..repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Loading',
      child: RepaintBoundary(
      child: SizedBox(
        width: widget.size,
        height: widget.size,
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) => CustomPaint(
            painter: _DropCarLoaderPainter(
              progress: _controller.value,
              trailColors: widget.trailColors,
              trailSweep: widget.trailSweep,
              strokeWidth: widget.strokeWidth,
            ),
          ),
        ),
      ),
      ),
    );
  }
}

class _DropCarLoaderPainter extends CustomPainter {
  _DropCarLoaderPainter({
    required this.progress,
    required this.trailColors,
    required this.trailSweep,
    required this.strokeWidth,
  });

  final double progress;
  final List<Color> trailColors;
  final double trailSweep;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final double carLength = size.width * 0.22;
    final double carWidth = carLength * 0.46;

    // Leave room so the car never clips at the edges.
    final double radius = (size.width / 2) - carLength * 0.7;
    final Offset center = Offset(size.width / 2, size.height / 2);

    // Head angle (clockwise, starting at 12 o'clock).
    final double head = -math.pi / 2 + progress * 2 * math.pi;
    final double tail = head - trailSweep;

    // ---- Trail ----
    // Fades in from fully transparent at the tail, then runs through
    // the brand colors up to the car.
    final Color first = trailColors.first;
    final List<Color> colors = [
      first.withValues(alpha: 0.0),
      ...trailColors,
    ];
    final List<double> stops = List.generate(
      colors.length,
      (i) => i == 0 ? 0.0 : 0.25 + 0.75 * (i - 1) / math.max(1, colors.length - 2),
    );

    final Rect arcRect = Rect.fromCircle(center: center, radius: radius);
    final Paint trailPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round
      ..shader = SweepGradient(
        startAngle: 0,
        endAngle: trailSweep,
        colors: colors,
        stops: stops,
        transform: GradientRotation(tail),
      ).createShader(arcRect);

    canvas.drawArc(arcRect, tail, trailSweep, false, trailPaint);

    // ---- Car ----
    final Offset carPos = Offset(
      center.dx + radius * math.cos(head),
      center.dy + radius * math.sin(head),
    );

    canvas.save();
    canvas.translate(carPos.dx, carPos.dy);
    // Car is drawn facing up; rotate so it faces the direction of travel.
    canvas.rotate(head + math.pi);
    _drawCar(canvas, carWidth, carLength);
    canvas.restore();
  }

  void _drawCar(Canvas canvas, double w, double l) {
    final Rect body = Rect.fromCenter(center: Offset.zero, width: w, height: l);
    final RRect bodyR = RRect.fromRectAndRadius(body, Radius.circular(w * 0.38));

    // Soft shadow
    canvas.drawRRect(
      bodyR.shift(Offset(0, w * 0.08)),
      Paint()
        ..color = Colors.black.withValues(alpha: 0.35)
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.15),
    );

    // Outer body (white edge)
    canvas.drawRRect(bodyR, Paint()..color = const Color(0xFFF2F4F7));

    // Inner body (steel blue-grey)
    final RRect inner = bodyR.deflate(w * 0.06);
    canvas.drawRRect(
      inner,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.centerLeft,
          end: Alignment.centerRight,
          colors: [Color(0xFF8E97A8), Color(0xFFB9C0CE), Color(0xFF8E97A8)],
        ).createShader(body),
    );

    // Windshield + roof + rear window
    final Paint glass = Paint()..color = const Color(0xFF4E5B78);
    final Paint roof = Paint()..color = const Color(0xFF6A7792);

    final double gw = w * 0.66;
    // Front windshield (top)
    final Path front = Path()
      ..moveTo(-gw / 2, -l * 0.14)
      ..quadraticBezierTo(0, -l * 0.30, gw / 2, -l * 0.14)
      ..lineTo(gw * 0.46, -l * 0.04)
      ..lineTo(-gw * 0.46, -l * 0.04)
      ..close();
    canvas.drawPath(front, glass);

    // Roof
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

    // Rear window
    final Path rear = Path()
      ..moveTo(-gw * 0.44, l * 0.19)
      ..lineTo(gw * 0.44, l * 0.19)
      ..quadraticBezierTo(0, l * 0.28, -gw * 0.44, l * 0.19)
      ..close();
    canvas.drawPath(rear, glass);

    // Tail lights (back of car = bottom)
    final Paint tail = Paint()..color = DropCarColors.red;
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(-w * 0.40, l * 0.44, w * 0.80, l * 0.035),
        const Radius.circular(2),
      ),
      tail,
    );

    // Headlights (front of car = top)
    final Paint head = Paint()..color = const Color(0xFFFFF6C8);
    canvas.drawCircle(Offset(-w * 0.28, -l * 0.44), w * 0.07, head);
    canvas.drawCircle(Offset(w * 0.28, -l * 0.44), w * 0.07, head);

    // Side mirrors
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

  @override
  bool shouldRepaint(covariant _DropCarLoaderPainter old) =>
      old.progress != progress ||
      old.trailColors != trailColors ||
      old.trailSweep != trailSweep ||
      old.strokeWidth != strokeWidth;
}

/// Full-screen loading overlay with the car loader centred. The background
/// follows the current theme unless [backgroundColor] is given.
class DropLoadingOverlay extends StatelessWidget {
  const DropLoadingOverlay({
    super.key,
    this.backgroundColor,
    this.size = 200,
  });

  final Color? backgroundColor;
  final double size;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: backgroundColor ?? Theme.of(context).scaffoldBackgroundColor,
      child: Center(child: DropCarLoader(size: size)),
    );
  }
}
