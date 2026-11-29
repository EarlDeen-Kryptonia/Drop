import 'package:flutter/material.dart';

import '../drop/design/drop_design.dart' show DropColors;
import '../drop/design/drop_theme.dart';
import 'DropMenuSpec.dart';

/// One calm menu row: a soft icon tile, one line of text, a chevron. At least 56 dp tall.
class DropMenuRow extends StatelessWidget {
  final MenuLeaf item;
  final String? title;
  final VoidCallback onTap;

  const DropMenuRow({Key? key, required this.item, required this.onTap, this.title}) : super(key: key);

  @override
  Widget build(BuildContext context) {
    final destructive = item.id == 'logout';
    final tint = destructive ? Colors.red.shade400 : DropColors.primary;
    return Semantics(
      button: true,
      label: title ?? item.title,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 4),
            child: Row(
              children: [
                Container(
                  width: 42,
                  height: 42,
                  decoration: BoxDecoration(color: tint.withValues(alpha: 0.10), borderRadius: BorderRadius.circular(12)),
                  child: Icon(item.icon, color: tint, size: 22),
                ),
                const SizedBox(width: 14),
                Expanded(child: Text(title ?? item.title, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w500, color: destructive ? tint : DropTheme.text))),
                Icon(Icons.chevron_right_rounded, color: DropTheme.muted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Photo and name at the top of the menu. Tapping it opens the profile (the email lives there).
/// The caller supplies the name and photo from its own store, so Passenger and Driver modes both work.
class DropMenuHeader extends StatelessWidget {
  final String name;
  final Widget photo;
  final VoidCallback onTap;
  const DropMenuHeader({Key? key, required this.name, required this.photo, required this.onTap}) : super(key: key);

  @override
  Widget build(BuildContext context) {
    final shown = name.trim();
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          children: [
            ClipRRect(borderRadius: BorderRadius.circular(16), child: SizedBox(width: 60, height: 60, child: photo)),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(shown.isEmpty ? 'Your profile' : shown, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: DropTheme.text), maxLines: 1, overflow: TextOverflow.ellipsis),
                  const SizedBox(height: 2),
                  Text('View profile', style: TextStyle(fontSize: 13, color: DropTheme.muted)),
                ],
              ),
            ),
            Icon(Icons.chevron_right_rounded, color: DropTheme.muted),
          ],
        ),
      ),
    );
  }
}

/// The short list a grouped menu row opens (for example Your rides: Rides, Scheduled rides, Reviews).
class DropMenuHubScreen extends StatelessWidget {
  final String title;
  final List<MenuLeaf> items;
  final String Function(MenuLeaf leaf) titleOf;
  final void Function(BuildContext context, MenuLeaf leaf) onSelect;

  const DropMenuHubScreen({Key? key, required this.title, required this.items, required this.titleOf, required this.onSelect}) : super(key: key);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title), elevation: 0),
      body: SafeArea(
        child: ListView.separated(
          padding: const EdgeInsets.all(16),
          itemCount: items.length,
          separatorBuilder: (_, __) => const SizedBox(height: 6),
          itemBuilder: (context, i) => DropMenuRow(item: items[i], title: titleOf(items[i]), onTap: () => onSelect(context, items[i])),
        ),
      ),
    );
  }
}
