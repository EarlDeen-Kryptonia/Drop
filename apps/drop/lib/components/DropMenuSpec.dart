import 'package:flutter/widgets.dart' show IconData;
import 'package:flutter/material.dart' show Icons;

/// One place the menu can lead to. Screens are attached by the drawer; this file is pure data so the
/// shape of the menu (how many rows, in what order, that nothing was lost) is tested without the app.
class MenuLeaf {
  final String id;
  final String title;
  final IconData icon;
  const MenuLeaf(this.id, this.title, this.icon);
}

/// A row in the side menu. With [children] it opens a short list; without, it goes straight to its screen.
class MenuEntry extends MenuLeaf {
  final List<MenuLeaf> children;
  const MenuEntry(super.id, super.title, super.icon, {this.children = const []});
  bool get isHub => children.isNotEmpty;
}

class DropMenuSpec {
  DropMenuSpec._();

  /// Everything the old passenger menu offered. Each must stay reachable (see [destinationIds]).
  static const Set<String> legacyPassenger = {
    'profile', 'scheduled', 'rides', 'reviews', 'wallet', 'emergency', 'help', 'refer', 'coins', 'rewards', 'faq', 'tones', 'settings', 'logout',
  };

  /// Everything the old driver menu offered.
  static const Set<String> legacyDriver = {
    'profile', 'scheduled', 'rides', 'reviews', 'vehicle', 'wallet', 'offline_maps', 'emergency', 'earnings', 'help', 'withdraw', 'documents', 'bank', 'refer', 'rewards', 'faq', 'tones', 'settings', 'logout',
  };

  /// The header opens the profile, so it is not a row.
  static const String headerDestination = 'profile';

  static const List<MenuEntry> passenger = [
    MenuEntry('rides_hub', 'Your rides', Icons.directions_car_outlined, children: [
      MenuLeaf('rides', 'Rides', Icons.history),
      MenuLeaf('scheduled', 'Scheduled rides', Icons.event_outlined),
      MenuLeaf('reviews', 'Reviews', Icons.star_outline_rounded),
    ]),
    MenuEntry('wallet_hub', 'Wallet', Icons.account_balance_wallet_outlined, children: [
      MenuLeaf('wallet', 'Wallet', Icons.account_balance_wallet_outlined),
      MenuLeaf('coins', 'Drop Coin history', Icons.toll_outlined),
      MenuLeaf('rewards', 'Earned rewards', Icons.emoji_events_outlined),
    ]),
    MenuEntry('courier', 'Courier', Icons.inventory_2_outlined),
    MenuEntry('safety_hub', 'Safety', Icons.shield_outlined, children: [
      MenuLeaf('emergency', 'Emergency contacts', Icons.contact_phone_outlined),
      MenuLeaf('call_112', 'Call 112', Icons.local_phone_outlined),
    ]),
    MenuEntry('refer', 'Refer & Earn', Icons.card_giftcard_outlined),
    MenuEntry('help_hub', 'Help', Icons.help_outline_rounded, children: [
      MenuLeaf('help', 'Help & complaints', Icons.support_agent_outlined),
      MenuLeaf('faq', 'FAQ', Icons.quiz_outlined),
    ]),
    MenuEntry('settings_hub', 'Settings', Icons.settings_outlined, children: [
      MenuLeaf('settings', 'App settings', Icons.tune_rounded),
      MenuLeaf('tones', 'Tone settings', Icons.notifications_active_outlined),
      MenuLeaf('logout', 'Log out', Icons.logout_rounded),
    ]),
  ];

  static const List<MenuEntry> driver = [
    MenuEntry('trips_hub', 'Trips', Icons.directions_car_outlined, children: [
      MenuLeaf('rides', 'Rides', Icons.history),
      MenuLeaf('scheduled', 'Scheduled rides', Icons.event_outlined),
      MenuLeaf('reviews', 'Reviews', Icons.star_outline_rounded),
    ]),
    MenuEntry('earnings_hub', 'Earnings', Icons.payments_outlined, children: [
      MenuLeaf('earnings', 'Earnings', Icons.bar_chart_rounded),
      MenuLeaf('withdraw', 'Withdraw & payouts', Icons.south_west_rounded),
      MenuLeaf('bank', 'Bank info', Icons.account_balance_outlined),
    ]),
    MenuEntry('wallet_hub', 'Wallet', Icons.account_balance_wallet_outlined, children: [
      MenuLeaf('wallet', 'Wallet', Icons.account_balance_wallet_outlined),
      MenuLeaf('rewards', 'Earned rewards', Icons.emoji_events_outlined),
    ]),
    MenuEntry('vehicle_hub', 'Vehicle & documents', Icons.badge_outlined, children: [
      MenuLeaf('vehicle', 'Vehicle details', Icons.directions_car_filled_outlined),
      MenuLeaf('documents', 'Documents', Icons.description_outlined),
    ]),
    MenuEntry('safety_hub', 'Safety', Icons.shield_outlined, children: [
      MenuLeaf('emergency', 'Emergency contacts', Icons.contact_phone_outlined),
      MenuLeaf('call_112', 'Call 112', Icons.local_phone_outlined),
    ]),
    MenuEntry('refer', 'Refer & Earn', Icons.card_giftcard_outlined),
    MenuEntry('help_hub', 'Help', Icons.help_outline_rounded, children: [
      MenuLeaf('help', 'Help & complaints', Icons.support_agent_outlined),
      MenuLeaf('faq', 'FAQ', Icons.quiz_outlined),
    ]),
    MenuEntry('settings_hub', 'Settings', Icons.settings_outlined, children: [
      MenuLeaf('settings', 'App settings', Icons.tune_rounded),
      MenuLeaf('tones', 'Tone settings', Icons.notifications_active_outlined),
      MenuLeaf('offline_maps', 'Offline maps', Icons.download_for_offline_outlined),
      MenuLeaf('logout', 'Log out', Icons.logout_rounded),
    ]),
  ];

  /// Every screen id a menu can reach: direct rows and everything inside hubs, plus the header's profile.
  static Set<String> destinationIds(List<MenuEntry> menu) {
    final ids = <String>{headerDestination};
    for (final e in menu) {
      if (e.isHub) {
        ids.addAll(e.children.map((c) => c.id));
      } else {
        ids.add(e.id);
      }
    }
    return ids;
  }
}
