import 'dart:async';
import 'dart:ui' show FontFeature;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../design/drop_design.dart';
import 'drop_glass.dart';

/// Shared building blocks for the driver ride screens: request card, trip sheet, receipt and wallet.
/// Everything here is presentation only: no API calls and no business rules.

/// A bottom sheet that sits on the map with a drag handle, rounded top corners and a height cap,
/// so the map stays visible above it and long content scrolls instead of overflowing.
class DropSheet extends StatelessWidget {
  const DropSheet({
    super.key,
    required this.child,
    this.maxHeightFactor = 0.62,
    this.padding = const EdgeInsets.fromLTRB(16, 8, 16, 16),
    this.margin = const EdgeInsets.fromLTRB(12, 0, 12, 12),
  });

  final Widget child;
  final double maxHeightFactor;
  final EdgeInsets padding;
  final EdgeInsets margin;

  @override
  Widget build(BuildContext context) {
    return DropGlassSurface(
      margin: margin,
      radius: 34,
      strong: true,
      lifted: true,
      padding: padding,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * maxHeightFactor),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 40,
              height: 4,
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(color: DropColors.mutedText(context).withValues(alpha: 0.4), borderRadius: BorderRadius.circular(2)),
            ),
            Flexible(child: SingleChildScrollView(child: child)),
          ],
        ),
      ),
    );
  }
}

/// A small coloured status label such as "Heading to pickup".
class DropStatusPill extends StatelessWidget {
  const DropStatusPill({super.key, required this.text, required this.color, this.icon});

  final String text;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(20)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 16, color: color), const SizedBox(width: 6)],
          Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 13))),
        ],
      ),
    );
  }
}

/// A short fact such as "0.7 km · 2 min" or "Cash".
class DropFactChip extends StatelessWidget {
  const DropFactChip({super.key, required this.text, this.icon, this.color});

  final String text;
  final IconData? icon;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? DropColors.text(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(color: DropColors.surface(context), borderRadius: BorderRadius.circular(18), border: Border.all(color: DropColors.hairline(context))),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 15, color: c), const SizedBox(width: 5)],
          Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: c, fontWeight: FontWeight.w700, fontSize: 13))),
        ],
      ),
    );
  }
}

/// Splits "Winnie Plaza, Abacha Road, Katampe" into the place name and the rest of the address.
({String name, String rest}) splitAddress(String address) {
  final a = address.trim();
  if (a.isEmpty) return (name: 'Selected place', rest: '');
  final i = a.indexOf(',');
  if (i <= 0) return (name: a, rest: '');
  return (name: a.substring(0, i).trim(), rest: a.substring(i + 1).trim());
}

/// Pickup and drop-off as one vertical timeline. [activeStop] 0 highlights the pickup, 1 the drop-off.
class DropStopTimeline extends StatelessWidget {
  const DropStopTimeline({super.key, required this.pickup, required this.dropoff, this.activeStop, this.stops = const []});

  final String pickup;
  final String dropoff;
  final int? activeStop;
  final List<Map<String, dynamic>> stops;

  Widget _stop(BuildContext context, String caption, String address, bool active) {
    final s = splitAddress(address);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(caption, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 0.6, color: active ? DropColors.primary : DropColors.mutedText(context))),
      const SizedBox(height: 2),
      Text(s.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: DropColors.text(context))),
      if (s.rest.isNotEmpty) Text(s.rest, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: DropColors.mutedText(context))),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    if (stops.isEmpty) {
      return IntrinsicHeight(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(width: 22, child: Column(children: [
          const SizedBox(height: 4),
          Icon(Icons.circle, size: 14, color: DropColors.success),
          Expanded(child: Container(width: 2, margin: const EdgeInsets.symmetric(vertical: 4), color: DropColors.mutedText(context).withValues(alpha: 0.4))),
          Icon(Icons.location_on, size: 20, color: DropColors.primary),
        ])),
        const SizedBox(width: 10),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _stop(context, 'PICKUP', pickup, activeStop == 0),
          const SizedBox(height: 12),
          _stop(context, 'DROP-OFF', dropoff, activeStop == 1),
        ])),
      ]));
    }
    final ordered = stops.map((s) => Map<String, dynamic>.from(s)).toList()
      ..sort((a, b) => ((a['sequence'] as num?)?.toInt() ?? 0).compareTo((b['sequence'] as num?)?.toInt() ?? 0));
    final entries = <({String caption, String address, bool completed, int index})>[
      (caption: 'PICKUP', address: pickup, completed: true, index: 0),
      for (var i = 0; i < ordered.length; i++)
        (caption: 'STOP ${ordered[i]['sequence'] ?? i + 1}', address: (ordered[i]['address'] ?? 'Additional stop').toString(), completed: ordered[i]['status'] == 'completed', index: i + 1),
      (caption: 'DROP-OFF', address: dropoff, completed: false, index: ordered.length + 1),
    ];
    return Column(children: [
      for (var i = 0; i < entries.length; i++) ...[
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 22, child: Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Icon(i == 0 ? Icons.circle : (i == entries.length - 1 ? Icons.location_on : (entries[i].completed ? Icons.check_circle : Icons.radio_button_unchecked)),
              size: i == 0 ? 14 : 19,
              color: i == 0 ? DropColors.success : (entries[i].completed ? DropColors.success : DropColors.primary)),
          )),
          const SizedBox(width: 10),
          Expanded(child: _stop(context, entries[i].caption, entries[i].address, activeStop == entries[i].index)),
        ]),
        if (i < entries.length - 1)
          Padding(padding: const EdgeInsets.only(left: 10, top: 3, bottom: 3), child: Align(alignment: Alignment.centerLeft, child: Container(width: 2, height: 14, color: DropColors.mutedText(context).withValues(alpha: 0.4)))),
      ],
    ]);
  }
}

/// A ring that empties as the time runs out, with the seconds in the middle. It ticks by itself,
/// so the screen around it does not rebuild every second. Turns red for the last five seconds.
class DropCountdownRing extends StatefulWidget {
  const DropCountdownRing({super.key, required this.expiresAt, required this.totalSeconds, this.size = 52});

  final DateTime? expiresAt;
  final int totalSeconds;
  final double size;

  @override
  State<DropCountdownRing> createState() => _DropCountdownRingState();
}

class _DropCountdownRingState extends State<DropCountdownRing> {
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  int get _left {
    final e = widget.expiresAt;
    if (e == null) return 0;
    final d = e.toUtc().difference(DateTime.now().toUtc()).inSeconds;
    return d < 0 ? 0 : d;
  }

  @override
  Widget build(BuildContext context) {
    final left = _left;
    final total = widget.totalSeconds <= 0 ? 1 : widget.totalSeconds;
    final urgent = left <= 5;
    final color = urgent ? Colors.red : DropColors.primary;
    return Semantics(
      label: '$left seconds left to accept',
      child: SizedBox(
        width: widget.size,
        height: widget.size,
        child: Stack(
          alignment: Alignment.center,
          children: [
            SizedBox(
              width: widget.size,
              height: widget.size,
              child: CircularProgressIndicator(value: (left / total).clamp(0.0, 1.0), strokeWidth: 4, color: color, backgroundColor: color.withValues(alpha: 0.15)),
            ),
            Text('$left', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: color, fontFeatures: const [FontFeature.tabularFigures()])),
          ],
        ),
      ),
    );
  }
}

/// A round icon button with a 48 dp touch target (call, chat).
class DropRoundAction extends StatelessWidget {
  const DropRoundAction({super.key, required this.icon, required this.label, required this.onPressed, this.color});

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? DropColors.primary;
    return Semantics(
      button: true,
      label: label,
      child: DropGlassIconButton(icon: icon, onTap: onPressed, size: 48, iconColor: c),
    );
  }
}

class DropActionButton extends StatelessWidget {
  const DropActionButton({super.key, required this.label, required this.onPressed, this.icon, this.primary = false, this.danger = false, this.loading = false});

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool primary;
  final bool danger;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    // Primary = glossy glass in the brand colour (red when it is a destructive action); the secondary
    // button is plain frosted glass, with red text when it is destructive.
    if (primary) {
      return DropGlassButton(label: label, icon: icon, loading: loading, onPressed: onPressed, tone: danger ? DropGlassTone.danger : DropGlassTone.accent);
    }
    final fg = danger ? Colors.red : DropColors.text(context);
    final enabled = onPressed != null && !loading;
    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      child: Opacity(
        opacity: onPressed == null && !loading ? 0.5 : 1,
        child: DropGlassSurface(
          radius: 28,
          strong: true,
          blur: 18,
          onTap: enabled ? onPressed : null,
          child: SizedBox(
            height: 56,
            width: double.infinity,
            child: Center(
              child: loading
                  ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: fg))
                  : FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        if (icon != null) ...[Icon(icon, size: 20, color: fg), const SizedBox(width: 8)],
                        Text(label, maxLines: 1, style: TextStyle(color: fg, fontSize: 16, fontWeight: FontWeight.w800)),
                      ]),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// One line of a receipt: a label on the left and an amount on the right.
class DropReceiptRow extends StatelessWidget {
  const DropReceiptRow({super.key, required this.label, required this.amount, this.bold = false, this.amountColor});

  final String label;
  final Widget amount;
  final bool bold;
  final Color? amountColor;

  @override
  Widget build(BuildContext context) {
    final style = TextStyle(fontSize: bold ? 17 : 15, fontWeight: bold ? FontWeight.w800 : FontWeight.w600, color: bold ? DropColors.text(context) : DropColors.mutedText(context));
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Expanded(child: Text(label, style: style)),
          DefaultTextStyle(style: style.copyWith(color: amountColor ?? DropColors.text(context)), child: amount),
        ],
      ),
    );
  }
}

/// Swipe a ride request: down to accept (green), up to decline (red). The card follows the finger and
/// tints; it only counts past [threshold] dp (or a quick flick), otherwise it springs back.
class DropSwipeDecision extends StatefulWidget {
  const DropSwipeDecision({super.key, required this.child, required this.onAccept, required this.onDecline, this.enabled = true, this.threshold = 110});

  final Widget child;
  final VoidCallback onAccept;
  final VoidCallback onDecline;
  final bool enabled;
  final double threshold;

  @override
  State<DropSwipeDecision> createState() => _DropSwipeDecisionState();
}

class _DropSwipeDecisionState extends State<DropSwipeDecision> with SingleTickerProviderStateMixin {
  double _dy = 0;
  bool _armed = false;
  late final AnimationController _back = AnimationController(vsync: this, duration: const Duration(milliseconds: 180));

  @override
  void dispose() {
    _back.dispose();
    super.dispose();
  }

  void _update(DragUpdateDetails d) {
    if (!widget.enabled) return;
    _back.stop();
    setState(() {
      _dy = (_dy + d.delta.dy).clamp(-220.0, 220.0);
      final armed = _dy.abs() >= widget.threshold;
      if (armed && !_armed) HapticFeedback.mediumImpact();
      _armed = armed;
    });
  }

  void _end(DragEndDetails d) {
    if (!widget.enabled) return;
    final v = d.primaryVelocity ?? 0;
    final down = _dy >= widget.threshold || (_dy > 40 && v > 900);
    final up = _dy <= -widget.threshold || (_dy < -40 && v < -900);
    if (down) {
      widget.onAccept();
    } else if (up) {
      widget.onDecline();
    }
    final from = _dy;
    _back
      ..reset()
      ..addListener(() => setState(() => _dy = from * (1 - Curves.easeOut.transform(_back.value))))
      ..forward().whenComplete(() {
        _back.clearListeners();
        if (mounted) setState(() {
          _dy = 0;
          _armed = false;
        });
      });
  }

  /// Faded green along the bottom edge (swipe down to accept) and faded red along the top edge (swipe up to
  /// decline). Always faintly visible so drivers can see the two directions; the edge being pulled toward glows.
  Widget _edgeGuides(double p, bool accept) {
    const green = Color.fromRGBO(31, 164, 99, 1);
    const red = Color.fromRGBO(235, 70, 70, 1);
    final dragging = p > 0;
    final down = dragging && accept ? p : 0.0;
    final up = dragging && !accept ? p : 0.0;
    Widget strip(Color c, double strength, {required bool bottom}) => Positioned(
          left: 12,
          right: 12,
          top: bottom ? null : 0,
          bottom: bottom ? 12 : null,
          height: 58,
          child: ClipRRect(
            borderRadius: bottom
                ? const BorderRadius.vertical(bottom: Radius.circular(34))
                : const BorderRadius.vertical(top: Radius.circular(34)),
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: bottom ? Alignment.bottomCenter : Alignment.topCenter,
                  end: bottom ? Alignment.topCenter : Alignment.bottomCenter,
                  colors: [c.withValues(alpha: 0.30 + 0.45 * strength), c.withValues(alpha: 0)],
                ),
              ),
              child: Align(
                alignment: bottom ? const Alignment(0, 0.7) : const Alignment(0, -0.7),
                child: Icon(bottom ? Icons.keyboard_double_arrow_down : Icons.keyboard_double_arrow_up, size: 18, color: c.withValues(alpha: 0.55 + 0.4 * strength)),
              ),
            ),
          ),
        );
    return Stack(children: [
      strip(red, up, bottom: false),
      strip(green, down, bottom: true),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final p = (_dy.abs() / widget.threshold).clamp(0.0, 1.0);
    final accept = _dy > 0;
    final tone = accept ? DropGlassTone.success : DropGlassTone.danger;
    return GestureDetector(
      behavior: HitTestBehavior.deferToChild,
      onVerticalDragUpdate: _update,
      onVerticalDragEnd: _end,
      child: Transform.translate(
        offset: Offset(0, _dy),
        child: Stack(
          children: [
            widget.child,
            if (widget.enabled) Positioned.fill(child: IgnorePointer(child: _edgeGuides(p, accept))),
            if (p > 0)
              Positioned.fill(
                child: IgnorePointer(
                  child: Opacity(
                    opacity: (0.35 + 0.65 * p).clamp(0.0, 1.0),
                    child: DropGlassSurface(
                      margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                      radius: 34,
                      tone: tone,
                      blur: 14,
                      lifted: true,
                      child: Center(
                        child: Transform.scale(
                          scale: 0.85 + 0.15 * p + (_armed ? 0.06 : 0),
                          child: Column(mainAxisSize: MainAxisSize.min, children: [
                            Icon(accept ? Icons.check_circle : Icons.cancel, color: DropGlass.onAccent, size: 56),
                            const SizedBox(height: 6),
                            Text(_armed ? (accept ? 'Release to accept' : 'Release to decline') : (accept ? 'Keep going to accept' : 'Keep going to decline'),
                                style: const TextStyle(color: DropGlass.onAccent, fontSize: 18, fontWeight: FontWeight.w800)),
                          ]),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}


/// Extra stops between pickup and drop-off, editable while choosing a ride: reorder, remove, or add one more
/// up to the admin's limit. Presentation only: the parent owns the list and re-prices the trip on every change.
class DropStopsEditor extends StatelessWidget {
  const DropStopsEditor({super.key, required this.stops, required this.max, required this.onAdd, required this.onRemove, required this.onMove, this.busy = false});

  final List<Map<String, dynamic>> stops;
  final int max;
  final bool busy;
  final VoidCallback onAdd;
  final void Function(int index) onRemove;
  final void Function(int from, int to) onMove;

  @override
  Widget build(BuildContext context) {
    if (max <= 0) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      for (var i = 0; i < stops.length; i++)
        Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: Row(children: [
            Icon(Icons.more_vert, color: DropColors.primary, size: 18),
            const SizedBox(width: 8),
            Expanded(child: Text('Stop ${i + 1}: ${stops[i]['address']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600))),
            IconButton(visualDensity: VisualDensity.compact, tooltip: 'Move stop up', onPressed: busy || i == 0 ? null : () => onMove(i, i - 1), icon: const Icon(Icons.arrow_upward, size: 18)),
            IconButton(visualDensity: VisualDensity.compact, tooltip: 'Move stop down', onPressed: busy || i == stops.length - 1 ? null : () => onMove(i, i + 1), icon: const Icon(Icons.arrow_downward, size: 18)),
            IconButton(visualDensity: VisualDensity.compact, tooltip: 'Remove stop', onPressed: busy ? null : () => onRemove(i), icon: const Icon(Icons.close, size: 18)),
          ]),
        ),
      if (stops.length < max)
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(onPressed: busy ? null : onAdd, icon: const Icon(Icons.add_location_alt_outlined), label: Text('Add stop (${stops.length}/$max)')),
        ),
    ]);
  }
}
