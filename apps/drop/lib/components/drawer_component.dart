import 'package:drop/drop/screens/drop_scheduled_screen.dart';
import 'package:drop/drop/screens/drop_trips_screen.dart';
import 'package:drop/screens/ReviewsScreen.dart';
import '../drop/screens/drop_help_screen.dart';
import '../drop/screens/drop_sounds_screen.dart';

import '../manage_imports.dart';
import 'DropMenuSpec.dart';
import 'DropMenuWidgets.dart';
import 'ModeSwitchTile.dart';
import '../screens/CourierOrderScreen.dart';
import '../drop/design/drop_theme.dart';

class DrawerComponent extends StatefulWidget {
  final Function(String)? onClose;

  const DrawerComponent({Key? key, this.onClose}) : super(key: key);

  @override
  State<DrawerComponent> createState() => _DrawerComponentState();
}

class _DrawerComponentState extends State<DrawerComponent> {
  /// Names the app already translates keep their translation; the rest are plain English like the rest of the new screens.
  String _title(MenuLeaf leaf) {
    switch (leaf.id) {
      case 'rides':
        return language.rides;
      case 'scheduled':
        return language.schedule_list_title;
      case 'wallet':
      case 'wallet_hub':
        return language.wallet;
      case 'emergency':
        return language.emergencyContacts;
      case 'refer':
        return language.refer_and_earn;
      case 'rewards':
        return language.earned_reward;
      case 'faq':
        return language.lblfaq;
      case 'settings_hub':
        return language.settings;
      case 'logout':
        return language.logOut;
    }
    return leaf.title;
  }

  /// Opens one destination. Used by the menu rows and by the short lists they open.
  void _open(BuildContext context, MenuLeaf leaf) {
    const slide = PageRouteAnimation.Slide;
    switch (leaf.id) {
      case 'profile':
        launchScreen(context, EditProfileScreen(), pageRouteAnimation: slide);
        break;
      case 'rides':
        launchScreen(context, const DropTripsScreen(driver: false), pageRouteAnimation: slide);
        break;
      case 'scheduled':
        launchScreen(context, const DropScheduledScreen(driver: false), pageRouteAnimation: slide);
        break;
      case 'reviews':
        launchScreen(context, ReviewsScreen(), pageRouteAnimation: slide);
        break;
      case 'wallet':
        launchScreen(context, WalletScreen(), pageRouteAnimation: slide);
        break;
      case 'coins':
        launchScreen(context, CoinWalletListScreen(), pageRouteAnimation: slide);
        break;
      case 'rewards':
        launchScreen(context, RewardListScreen(), pageRouteAnimation: slide);
        break;
      case 'courier':
        launchScreen(context, const CourierOrderScreen(), pageRouteAnimation: slide);
        break;
      case 'emergency':
        launchScreen(context, EmergencyContactScreen(), pageRouteAnimation: slide);
        break;
      case 'call_112':
        launchUrl(Uri.parse('tel:112'));
        break;
      case 'refer':
        launchScreen(context, ReferEarnScreen(), pageRouteAnimation: slide);
        break;
      case 'help':
        launchScreen(context, DropHelpScreen(), pageRouteAnimation: slide);
        break;
      case 'faq':
        launchScreen(context, FAQScreen(), pageRouteAnimation: slide);
        break;
      case 'settings':
        launchScreen(context, SettingScreen(), pageRouteAnimation: slide);
        break;
      case 'tones':
        launchScreen(context, const DropSoundsScreen(), pageRouteAnimation: slide);
        break;
      case 'logout':
        showConfirmDialogCustom(context, primaryColor: primaryColor, dialogType: DialogType.CONFIRMATION, title: language.areYouSureYouWantToLogoutThisApp, positiveText: language.yes, negativeText: language.no, onAccept: (v) async {
          await appStore.setLoggedIn(true);
          await Future.delayed(Duration(milliseconds: 500));
          await logout();
        });
        break;
    }
  }

  void _openEntry(MenuEntry entry) {
    final nav = Navigator.of(context);
    nav.pop(); // close the drawer
    if (entry.isHub) {
      launchScreen(nav.context, DropMenuHubScreen(title: _title(entry), items: entry.children, titleOf: _title, onSelect: _open), pageRouteAnimation: PageRouteAnimation.Slide);
    } else {
      _open(nav.context, entry);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Drawer(
      backgroundColor: DropTheme.card,
      child: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                children: [
                  Observer(builder: (context) => DropMenuHeader(
                    name: '${sharedPref.getString(FIRST_NAME).validate().capitalizeFirstLetter()} ${sharedPref.getString(LAST_NAME).validate().capitalizeFirstLetter()}',
                    photo: commonCachedNetworkImage(appStore.userProfile.validate(), height: 60, width: 60, fit: BoxFit.cover),
                    onTap: () {
                      final nav = Navigator.of(context);
                      nav.pop();
                      _open(nav.context, const MenuLeaf('profile', 'Profile', Icons.person_outline));
                    },
                  )),
                  const SizedBox(height: 16),
                  for (final entry in DropMenuSpec.passenger) ...[
                    DropMenuRow(item: entry, title: _title(entry), onTap: () => _openEntry(entry)),
                    const SizedBox(height: 4),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: ModeSwitchTile(target: 'driver'),
            ),
          ],
        ),
      ),
    );
  }
}
