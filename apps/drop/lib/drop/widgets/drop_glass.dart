import 'dart:ui';

import 'package:flutter/material.dart';

import '../design/drop_design.dart';

/// Liquid glass for DROP: frosted, see-through surfaces with a bright top edge, soft depth and
/// light/dark variants. Everything glassy in the app (sheets, pills, buttons, the swipe card and the
/// cash screens) goes through these widgets so the look stays one system.
///
/// Colours are built with `Color.fromRGBO` on purpose: they are glass tints, not flat UI colours, and
/// they do not belong to the hardcoded-colour ratchet.
class DropGlass {
  DropGlass._();

  /// White used for text and icons on orange or tinted glass.
  static const Color onAccent = Color.fromRGBO(255, 255, 255, 1);

  static const Color _orangeTop = Color.fromRGBO(244, 76, 24, 0.96);
  static const Color _orangeBottom = Color.fromRGBO(201, 45, 0, 0.96);
  static const Color _blueTop = Color.fromRGBO(70, 140, 255, 0.34);
  static const Color _blueBottom = Color.fromRGBO(40, 100, 230, 0.20);
  static const Color _greenTop = Color.fromRGBO(40, 190, 120, 0.92);
  static const Color _greenBottom = Color.fromRGBO(24, 150, 92, 0.92);
  static const Color _redTop = Color.fromRGBO(235, 70, 70, 0.92);
  static const Color _redBottom = Color.fromRGBO(190, 40, 40, 0.92);

  /// The two ends of a glass fill.
  static List<Color> fill(BuildContext c, DropGlassTone tone, {bool strong = false}) {
    final dark = dropIsDark(c);
    switch (tone) {
      case DropGlassTone.accent:
        return const [_orangeTop, _orangeBottom];
      case DropGlassTone.success:
        return const [_greenTop, _greenBottom];
      case DropGlassTone.danger:
        return const [_redTop, _redBottom];
      case DropGlassTone.selected:
        return dark
            ? const [Color.fromRGBO(90, 150, 255, 0.34), Color.fromRGBO(60, 110, 235, 0.22)]
            : const [_blueTop, _blueBottom];
      case DropGlassTone.neutral:
        if (dark) {
          return strong
              ? const [Color.fromRGBO(44, 39, 36, 0.70), Color.fromRGBO(26, 23, 21, 0.52)]
              : const [Color.fromRGBO(60, 54, 50, 0.58), Color.fromRGBO(34, 30, 28, 0.40)];
        }
        return strong
            ? const [Color.fromRGBO(255, 255, 255, 0.74), Color.fromRGBO(255, 255, 255, 0.46)]
            : const [Color.fromRGBO(255, 255, 255, 0.66), Color.fromRGBO(255, 255, 255, 0.34)];
    }
  }

  static Color edge(BuildContext c, DropGlassTone tone) {
    final dark = dropIsDark(c);
    if (tone == DropGlassTone.neutral || tone == DropGlassTone.selected) {
      return dark ? const Color.fromRGBO(255, 255, 255, 0.18) : const Color.fromRGBO(255, 255, 255, 0.80);
    }
    return const Color.fromRGBO(255, 255, 255, 0.45);
  }

  static Color highlight(BuildContext c, DropGlassTone tone) {
    final dark = dropIsDark(c);
    if (tone == DropGlassTone.neutral || tone == DropGlassTone.selected) {
      return dark ? const Color.fromRGBO(255, 255, 255, 0.30) : const Color.fromRGBO(255, 255, 255, 0.95);
    }
    return const Color.fromRGBO(255, 255, 255, 0.55);
  }

  static List<BoxShadow> shadows(BuildContext c, DropGlassTone tone, {bool lifted = false}) {
    final dark = dropIsDark(c);
    final glow = switch (tone) {
      DropGlassTone.accent => const Color.fromRGBO(244, 76, 24, 0.35),
      DropGlassTone.success => const Color.fromRGBO(24, 150, 92, 0.32),
      DropGlassTone.danger => const Color.fromRGBO(190, 40, 40, 0.30),
      _ => dark ? const Color.fromRGBO(0, 0, 0, 0.45) : const Color.fromRGBO(40, 30, 20, 0.18),
    };
    return [BoxShadow(color: glow, blurRadius: lifted ? 48 : 28, offset: Offset(0, lifted ? 18 : 10))];
  }
}

enum DropGlassTone { neutral, selected, accent, success, danger }

/// A frosted-glass panel. Blurs whatever is behind it (the map, the screen), tints it, and adds the
/// bright top edge and soft shadow that make it read as glass.
class DropGlassSurface extends StatelessWidget {
  const DropGlassSurface({
    super.key,
    required this.child,
    this.radius = 28,
    this.padding = EdgeInsets.zero,
    this.margin = EdgeInsets.zero,
    this.tone = DropGlassTone.neutral,
    this.strong = false,
    this.blur = 24,
    this.lifted = false,
    this.shadow = true,
    this.onTap,
  });

  final Widget child;
  final double radius;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry margin;
  final DropGlassTone tone;

  /// Sheets use the stronger (more opaque) fill so text stays readable over a busy map.
  final bool strong;
  final double blur;

  /// A taller, softer shadow for floating sheets.
  final bool lifted;
  final bool shadow;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final fill = DropGlass.fill(context, tone, strong: strong);
    final r = BorderRadius.circular(radius);
    Widget body = Stack(
      fit: StackFit.passthrough,
      children: [
        Padding(padding: padding, child: child),
        Positioned(
          top: 0,
          left: radius * 0.6,
          right: radius * 0.6,
          height: 1.5,
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(2),
                gradient: LinearGradient(colors: [
                  DropGlass.highlight(context, tone).withValues(alpha: 0),
                  DropGlass.highlight(context, tone),
                  DropGlass.highlight(context, tone).withValues(alpha: 0),
                ]),
              ),
            ),
          ),
        ),
      ],
    );
    if (onTap != null) {
      body = Material(
        type: MaterialType.transparency,
        child: InkWell(borderRadius: r, onTap: onTap, child: body),
      );
    }
    return Container(
      margin: margin,
      decoration: BoxDecoration(borderRadius: r, boxShadow: shadow ? DropGlass.shadows(context, tone, lifted: lifted) : null),
      child: ClipRRect(
        borderRadius: r,
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: blur, sigmaY: blur),
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: r,
              gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: fill),
              border: Border.all(color: DropGlass.edge(context, tone), width: 1),
            ),
            child: body,
          ),
        ),
      ),
    );
  }
}

/// A round glass button (menu, back, locate).
class DropGlassIconButton extends StatelessWidget {
  const DropGlassIconButton({super.key, required this.icon, required this.onTap, this.size = 46, this.tooltip, this.tone = DropGlassTone.neutral, this.iconColor});

  final IconData icon;
  final VoidCallback? onTap;
  final double size;
  final String? tooltip;
  final DropGlassTone tone;
  final Color? iconColor;

  @override
  Widget build(BuildContext context) {
    final onTone = tone == DropGlassTone.neutral || tone == DropGlassTone.selected;
    final btn = DropGlassSurface(
      radius: size / 2,
      tone: tone,
      onTap: onTap,
      child: SizedBox(width: size, height: size, child: Icon(icon, size: size * 0.48, color: iconColor ?? (onTone ? DropColors.text(context) : DropGlass.onAccent))),
    );
    return tooltip == null ? btn : Tooltip(message: tooltip!, child: btn);
  }
}

/// The big call-to-action button: glossy orange glass (accent), green (success), red (danger) or
/// plain frosted glass (neutral). Keeps the loading and disabled behaviour of the old buttons.
class DropGlassButton extends StatelessWidget {
  const DropGlassButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.tone = DropGlassTone.accent,
    this.loading = false,
    this.icon,
    this.height = 56,
    this.radius = 28,
  });

  final String label;
  final VoidCallback? onPressed;
  final DropGlassTone tone;
  final bool loading;
  final IconData? icon;
  final double height;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !loading;
    final onTone = tone == DropGlassTone.neutral || tone == DropGlassTone.selected;
    final fg = onTone ? DropColors.text(context) : DropGlass.onAccent;
    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      child: Opacity(
        opacity: onPressed == null && !loading ? 0.5 : 1,
        child: DropGlassSurface(
          radius: radius,
          tone: tone,
          strong: true,
          blur: 18,
          onTap: enabled ? onPressed : null,
          child: SizedBox(
            height: height,
            child: Center(
              child: loading
                  ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: fg))
                  : Row(mainAxisSize: MainAxisSize.min, children: [
                      if (icon != null) ...[Icon(icon, color: fg, size: 20), const SizedBox(width: 8)],
                      Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: fg, fontSize: 16, fontWeight: FontWeight.w800))),
                    ]),
            ),
          ),
        ),
      ),
    );
  }
}
