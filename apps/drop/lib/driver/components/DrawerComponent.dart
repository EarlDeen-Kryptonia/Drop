import 'package:drop/drop/screens/drop_scheduled_screen.dart';
import 'package:drop/drop/screens/drop_trips_screen.dart';
import 'package:drop/service/DriverApplicationApi.dart';
import 'package:drop/drop/screens/drop_sounds_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_mobx/flutter_mobx.dart';
import 'package:flutter_vector_icons/flutter_vector_icons.dart';
import 'package:drop/driver/screens/DriverWithdrawScreen.dart';
import 'package:drop/drop/screens/drop_help_screen.dart';
import 'package:drop/driver/screens/ReviewsListScreen.dart';
import 'package:drop/driver/utils/Extensions/dataTypeExtensions.dart';

import '../main.dart';
import '../network/RestApis.dart';
import '../screens/BankInfoScreen.dart';
import '../screens/DocumentsScreen.dart';
import '../screens/EarningScreen.dart';
import '../screens/EditProfileScreen.dart';
import '../screens/EmergencyContactScreen.dart';
import '../screens/FAQ_Screen.dart';
import '../screens/RewardListScreen.dart';
import '../screens/RidesListScreen.dart';
import '../screens/SettingScreen.dart';
import '../screens/VehicleScreen.dart';
import '../screens/WalletScreen.dart';
import '../screens/OfflineMapsScreen.dart';
import '../screens/refer_earn_screen.dart';
import '../utils/Colors.dart';
import '../utils/Common.dart';
import '../utils/Constants.dart';
import '../utils/Extensions/ConformationDialog.dart';
import '../utils/Extensions/app_common.dart';
import '../utils/Images.dart';
import 'DrawerWidget.dart';
import 'package:drop/components/DropMenuSpec.dart';
import 'package:drop/components/DropMenuWidgets.dart';
import 'package:drop/components/ModeSwitchTile.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../drop/design/drop_theme.dart';

class DrawerComponent extends StatefulWidget {
  final Function? onCall;

  DrawerComponent({this.onCall});

  @override
  State<DrawerComponent> createState() => _DrawerComponentState();
}

class _DrawerComponentState extends State<DrawerComponent> {
  String _title(MenuLeaf leaf) {
    switch (leaf.id) {
      case 'rides':
        return language.rides;
      case 'scheduled':
        return language.schedule;
      case 'wallet':
      case 'wallet_hub':
        return language.wallet;
      case 'earnings':
      case 'earnings_hub':
        return language.earnings;
      case 'bank':
        return language.bankInfo;
      case 'documents':
        return language.documents;
      case 'vehicle':
        return language.updateVehicleInfo;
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

  void _open(BuildContext context, MenuLeaf leaf) {
    const slide = PageRouteAnimation.Slide;
    switch (leaf.id) {
      case 'profile':
        launchScreen(context, EditProfileScreen(isGoogle: false), pageRouteAnimation: slide);
        break;
      case 'rides':
        launchScreen(context, const DropTripsScreen(driver: true), pageRouteAnimation: slide);
        break;
      case 'scheduled':
        launchScreen(context, const DropScheduledScreen(driver: true), pageRouteAnimation: slide);
        break;
      case 'reviews':
        launchScreen(context, ReviewsListScreen(), pageRouteAnimation: slide);
        break;
      case 'earnings':
        launchScreen(context, EarningScreen(), pageRouteAnimation: slide);
        break;
      case 'withdraw':
        launchScreen(context, DriverWithdrawScreen(), pageRouteAnimation: slide);
        break;
      case 'bank':
        launchScreen(context, BankInfoScreen(), pageRouteAnimation: slide);
        break;
      case 'wallet':
        launchScreen(context, WalletScreen(), pageRouteAnimation: slide);
        break;
      case 'rewards':
        launchScreen(context, RewardListScreen(), pageRouteAnimation: slide);
        break;
      case 'vehicle':
        launchScreen(context, VehicleScreen(), pageRouteAnimation: slide);
        break;
      case 'documents':
        launchScreen(context, DocumentsScreen(), pageRouteAnimation: slide);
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
      case 'offline_maps':
        launchScreen(context, const OfflineMapsScreen(), pageRouteAnimation: slide);
        break;
      case 'logout':
        showConfirmDialogCustom(context, primaryColor: primaryColor, dialogType: DialogType.CONFIRMATION, title: language.areYouSureYouWantToLogoutThisApp, positiveText: language.yes, negativeText: language.no, onAccept: (v) async {
          // Go offline first (best effort), then sign out whatever the network says.
          try {
            if (widget.onCall != null) {
              await widget.onCall!();
            } else {
              await DriverApplicationApi.setOnline(false).timeout(Duration(seconds: 4));
            }
          } catch (_) {}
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
                  for (final entry in DropMenuSpec.driver) ...[
                    DropMenuRow(item: entry, title: _title(entry), onTap: () => _openEntry(entry)),
                    const SizedBox(height: 4),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: ModeSwitchTile(target: 'rider'),
            ),
          ],
        ),
      ),
    );
  }
}
