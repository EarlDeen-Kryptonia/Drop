import 'package:flutter/material.dart';

/// The types of place in DROP's directory, in the order the "Name this place" sheet offers them.
const List<(String, String)> kDropPlaceKinds = [
  ('hotel', 'Hotel'),
  ('lounge', 'Lounge'),
  ('restaurant', 'Restaurant'),
  ('bar', 'Bar'),
  ('shop', 'Shop'),
  ('business', 'Business'),
  ('school', 'School'),
  ('hospital', 'Hospital'),
  ('church', 'Church'),
  ('mosque', 'Mosque'),
  ('market', 'Market'),
  ('junction', 'Junction'),
  ('area', 'Area'),
  ('landmark', 'Landmark'),
  ('office', 'Office'),
  ('other', 'Other'),
];

/// The icon for a place type, as the place search reports it. Unknown or missing types get the plain pin.
IconData dropPlaceIcon(Object? kind, {IconData fallback = Icons.location_on_outlined}) {
  switch (kind?.toString()) {
    case 'hotel': return Icons.hotel_outlined;
    case 'lounge': return Icons.local_bar_outlined;
    case 'bar': return Icons.sports_bar_outlined;
    case 'restaurant': return Icons.restaurant_outlined;
    case 'shop': return Icons.storefront_outlined;
    case 'business': return Icons.store_mall_directory_outlined;
    case 'school': return Icons.school_outlined;
    case 'hospital': return Icons.local_hospital_outlined;
    case 'church': return Icons.church_outlined;
    case 'mosque': return Icons.mosque_outlined;
    case 'market': return Icons.shopping_basket_outlined;
    case 'junction': return Icons.alt_route;
    case 'area': return Icons.map_outlined;
    case 'landmark': return Icons.flag_outlined;
    case 'office': return Icons.apartment_outlined;
    case 'other': return Icons.place_outlined;
    default: return fallback;
  }
}

/// What the person typed in the "Name this place" sheet.
class DropNamedPlace {
  const DropNamedPlace(this.name, this.kind);
  final String name;
  final String kind;
}

/// Bottom sheet: "What is this place called?" with a type. Returns null when dismissed.
Future<DropNamedPlace?> showNamePlaceSheet(BuildContext context, {String? address}) {
  final name = TextEditingController();
  var kind = 'business';
  return showModalBottomSheet<DropNamedPlace>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (c) => StatefulBuilder(
      builder: (c, setSheet) => Padding(
        padding: EdgeInsets.fromLTRB(20, 4, 20, 20 + MediaQuery.of(c).viewInsets.bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Name this place', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          Text(
            'Tell us what is here so the next person can search for it by name.${address == null || address.isEmpty ? '' : ' ($address)'}',
            style: TextStyle(color: Theme.of(c).hintColor),
          ),
          const SizedBox(height: 14),
          TextField(key: const ValueKey('name-place-field'), controller: name, autofocus: true, maxLength: 120, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Name of the place', border: OutlineInputBorder())),
          const SizedBox(height: 6),
          Wrap(spacing: 8, runSpacing: 4, children: [
            for (final k in kDropPlaceKinds)
              ChoiceChip(label: Text(k.$2), avatar: Icon(dropPlaceIcon(k.$1), size: 16), selected: kind == k.$1, onSelected: (_) => setSheet(() => kind = k.$1)),
          ]),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              key: const ValueKey('name-place-send'),
              onPressed: () {
                final n = name.text.trim();
                if (n.length < 2) return;
                Navigator.pop(c, DropNamedPlace(n, kind));
              },
              child: const Text('Send for review'),
            ),
          ),
        ]),
      ),
    ),
  );
}
