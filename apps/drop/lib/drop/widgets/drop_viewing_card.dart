import 'package:flutter/material.dart';

import '../design/drop_design.dart';
import 'drop_glass.dart';

/// "5 drivers viewing": shown on the passenger's "Finding your driver" screen while a request is searching.
/// Overlapping round profile photos (two, then a "+N" bubble), the count, and a live marker. Photos only, never names.
/// A driver with no photo, or a photo that fails to load, gets a plain silhouette.
class DropViewingCard extends StatelessWidget {
  const DropViewingCard({super.key, required this.count, required this.photos});

  final int count;
  final List<String?> photos;

  static const _tones = [
    [Color.fromRGBO(241, 210, 184, 1), Color.fromRGBO(138, 90, 60, 1)],
    [Color.fromRGBO(217, 228, 238, 1), Color.fromRGBO(79, 106, 134, 1)],
    [Color.fromRGBO(230, 218, 240, 1), Color.fromRGBO(110, 84, 137, 1)],
  ];

  /// Reads the `viewers` object from the ride status; null when the server sent none (feature off or not ready).
  static DropViewingCard? fromRide(Object? viewers) {
    if (viewers is! Map) return null;
    final c = viewers['count'];
    if (c is! num) return null;
    final raw = viewers['photos'];
    final photos = raw is List ? raw.map<String?>((e) => e is String && e.isNotEmpty ? e : null).toList() : <String?>[];
    return DropViewingCard(count: c.toInt().clamp(0, 999), photos: photos);
  }

  Widget _face(BuildContext context, int i, {String? more}) {
    final tone = _tones[i % 3];
    final url = i < photos.length ? photos[i] : null;
    final dark = dropIsDark(context);
    final bg = more != null ? (dark ? const Color.fromRGBO(90, 82, 76, 0.95) : const Color.fromRGBO(255, 255, 255, 0.95)) : tone[0];
    final silhouette = Icon(Icons.person, size: 26, color: tone[1]);
    return Container(
      width: 38,
      height: 38,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: bg,
        border: Border.all(color: DropGlass.onAccent.withValues(alpha: dark ? 0.3 : 0.95), width: 2),
      ),
      child: ClipOval(
        child: more != null
            ? Center(child: Text(more, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: DropColors.text(context))))
            : (url == null
                ? Center(child: silhouette)
                : Image.network(url, fit: BoxFit.cover, width: 34, height: 34, errorBuilder: (_, __, ___) => Center(child: silhouette))),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final shown = count > 3 ? 2 : count.clamp(0, 3);
    final faces = shown + (count > 3 ? 1 : 0);
    final headline = count == 0 ? 'Waiting for drivers' : (count == 1 ? 'driver viewing' : 'drivers viewing');
    final sub = count == 0 ? 'No driver has opened your request yet' : 'They can see your trip';
    final label = count == 0 ? 'Waiting for drivers. No driver has opened your request yet.' : '$count ${count == 1 ? 'driver is' : 'drivers are'} viewing your request.';
    return Semantics(
      container: true,
      label: label,
      child: ExcludeSemantics(
        child: DropGlassSurface(
          key: const Key('drivers-viewing'),
          radius: 26,
          shadow: false,
          blur: 12,
          padding: const EdgeInsets.fromLTRB(12, 8, 16, 8),
          child: Row(children: [
            if (count > 0) ...[
              // Overlapping avatars: each one sits 26 px right of the last (38 px wide, so they overlap by 12).
              SizedBox(
                width: 38.0 + (faces - 1) * 26.0,
                height: 38,
                child: Stack(children: [
                  for (var i = 0; i < shown; i++) Positioned(left: i * 26.0, child: _face(context, i)),
                  if (count > 3) Positioned(left: shown * 26.0, child: _face(context, 2, more: '+${count - 2}')),
                ]),
              ),
              const SizedBox(width: 12),
            ],
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
                  if (count > 0) ...[
                    Text('$count', key: const Key('drivers-viewing-count'), style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: DropColors.text(context))),
                    const SizedBox(width: 6),
                  ],
                  Flexible(child: Text(headline, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: DropColors.text(context)))),
                ]),
                Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: DropColors.mutedText(context))),
              ]),
            ),
            const SizedBox(width: 8),
            Container(width: 8, height: 8, decoration: const BoxDecoration(shape: BoxShape.circle, color: DropColors.success)),
            const SizedBox(width: 6),
            Text('Live', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: DropColors.text(context))),
          ]),
        ),
      ),
    );
  }
}
