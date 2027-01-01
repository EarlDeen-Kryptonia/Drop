import 'dart:async';
import 'dart:convert';

import '../service/net/connectivity_service.dart';
import 'package:drop/drop/widgets/drop_cancel_sheet.dart';
import 'package:drop/drop/widgets/drop_viewing_card.dart';
import 'package:drop/drop/widgets/drop_glass.dart';
import 'package:flutter/material.dart';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart' show Distance, LatLng;
import 'package:share_plus/share_plus.dart';

import '../main.dart' show sharedPref;
import '../utils/Constants.dart' show LATITUDE, LONGITUDE;
import '../components/DropMap.dart';
import '../components/LiveLocation.dart';
import '../components/RegionWatcher.dart';
import '../components/RouteGeometry.dart';
import '../components/TripRoute.dart';
import '../components/drawer_component.dart';
import '../drop/services/drop_money.dart';
import '../drop/services/drop_schedule.dart';
import '../drop/widgets/drop_cash_handover.dart';
import '../drop/widgets/drop_schedule_row.dart';
import '../drop/widgets/drop_email_prompt.dart';
import '../drop/widgets/drop_eta.dart';
import '../drop/widgets/drop_pickup.dart';
import '../drop/widgets/drop_courier.dart';
import 'CourierOrderScreen.dart';
import '../drop/screens/drop_bid_screen.dart';
import '../drop/screens/drop_chat_screen.dart';
import '../drop/widgets/drop_bid_ui.dart' show dropAskFare, dropBidSymbol;
import '../drop/widgets/drop_call_button.dart';
import '../drop/screens/drop_route_screen.dart';
import '../drop/screens/drop_airport_screen.dart';
import '../drop/widgets/drop_airport_banner.dart';
import '../service/AirportTransfer.dart';
import '../drop/widgets/drop_ride_type_strip.dart';
import '../drop/widgets/drop_sos_sheet.dart';
import '../drop/widgets/drop_ride_ui.dart';
import '../drop/widgets/drop_place_kind.dart';
import '../service/DriverApplicationApi.dart' show ApiFailure, DriverApplicationApi;
import '../service/RouteLineApi.dart';
import '../drop/widgets/drop_extras.dart';
import '../service/MapConfig.dart';
import '../service/RegionApi.dart';
import '../service/RideApi.dart';
import '../service/PushService.dart';
import '../service/ToneService.dart';
import '../utils/Colors.dart';
import '../drop/design/drop_theme.dart';
import '../widgets/drop_car_loader.dart';

Map<String, dynamic> _m(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<dynamic> _l(dynamic v) => v is List ? v : <dynamic>[];
double _d(dynamic v) => v is num ? v.toDouble() : (double.tryParse(v?.toString() ?? '') ?? 0);
String _money(dynamic v, [dynamic currency]) => DropMoney.format(v, currency);

enum _Phase { loading, plan, choose, trip, done }

/// Passenger home: pick where you are going, choose a ride type (prices come from the server),
/// request, follow the driver, and see the receipt. Replaces the old dashboard.
class PassengerHomeScreen extends StatefulWidget {
  final String? cancelReason;

  const PassengerHomeScreen({Key? key, this.cancelReason}) : super(key: key);

  @override
  State<PassengerHomeScreen> createState() => _PassengerHomeScreenState();
}

class _PassengerHomeScreenState extends State<PassengerHomeScreen> with WidgetsBindingObserver {
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();
  final TextEditingController _search = TextEditingController();
  final DropMapController _map = DropMapController();
  late final LiveLocation _live = LiveLocation(onFix: _onFix);
  final RegionWatcher _region = RegionWatcher();
  bool _pickupAuto = true; // the pickup follows the phone until the passenger chooses another From
  DateTime _addrAt = DateTime.fromMillisecondsSinceEpoch(0);
  MapConfig mapConfig = const MapConfig();
  List<List<LatLng>> regionBoundaries = const [];
  bool mapLoaded = false;
  Timer? _poll;
  Timer? _idle;

  _Phase phase = _Phase.loading;
  bool busy = false;

  LatLng? pickup;
  final TripRoute _tripRoute = TripRoute();
  String? _shownEnds;
  LatLng? _prevDriver;
  double _heading = 0;
  String pickupAddress = 'Your location';
  LatLng center = const LatLng(9.0765, 7.3986); // Abuja until we know where the person is
  String dropAddress = '';
  final List<Map<String, dynamic>> additionalStops = [];
  int maxAdditionalStops = 0;
  List<Map<String, dynamic>> homeTypes = [];
  int? homeType;
  List<Map<String, dynamic>> recents = [];
  bool pinMode = false;
  bool pinForPickup = false; // the pin is choosing the pickup (From), not the drop-off
  bool pinForStop = false;
  String pinPickupAddress = '';
  bool locating = true;

  Map<String, dynamic> quote = {};
  bool _stopFromFares = false; // a map-chosen stop was started from the fares sheet, so confirming it re-prices the trip
  int? selectedType;
  String payment = 'cash';
  final Set<int> extras = {};
  DateTime? scheduledFor; // a pickup time chosen for later; null means ride now
  Map<String, dynamic> scheduleSettings = {};

  Map<String, dynamic>? ride; // the open ride
  int? lastRideId;
  Map<String, dynamic>? finished; // completed / cancelled / expired ride to show once
  int _stars = 0; // rating given for the finished ride
  bool _rated = false;
  Timer? _cashPoll;
  bool _cashCollected = false; // the driver confirmed the cash for the trip on screen

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
    PushService.askPermission(); // the person is signed in here, so this is a good moment to ask
    _checkTransfers();
    _checkExtras();
    _checkAirports();
    _transferTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      _checkTransfers();
      _checkExtras();
    });
    _carsTimer = Timer.periodic(const Duration(seconds: 5), (_) => _loadCars());
    // Ride types switched on or off by an admin show up here within seconds, and at once when the app returns or the connection comes back.
    _typesTimer = Timer.periodic(const Duration(seconds: 8), (_) => _syncTypes());
    _seenRecoveries = ConnectivityService.instance.recoveries.value;
    ConnectivityService.instance.recoveries.addListener(_onRecovered);
  }

  Timer? _typesTimer;
  bool _typesBusy = false;
  int _seenRecoveries = 0;
  LatLng? _quotedDrop;

  void _onRecovered() {
    final n = ConnectivityService.instance.recoveries.value;
    if (n == _seenRecoveries) return;
    _seenRecoveries = n;
    _syncTypes(force: true);
    _loadCars();
  }

  String _typeKey(List<dynamic> list) => (list.map((t) => (_m(t)['id'] as num).toInt()).toList()..sort()).join(',');

  /// Keeps the ride types on screen the same as what DROP offers right now. A cheap check first; only when
  /// the set of ride types changed does it price the trip again, so the person never has to close the app.
  Future<void> _syncTypes({bool force = false}) async {
    final p = pickup;
    if (!mounted || p == null || _typesBusy) return;
    if (phase != _Phase.plan && phase != _Phase.choose) return;
    final life = WidgetsBinding.instance.lifecycleState;
    if (!force && life != null && life != AppLifecycleState.resumed) return;
    _typesBusy = true;
    try {
      final r = await RideApi.rideTypes(p.latitude, p.longitude);
      if (!mounted) return;
      final fresh = _l(r['ride_types']);
      if (phase == _Phase.plan || phase == _Phase.choose) {
        if (jsonEncode(fresh) != jsonEncode(homeTypes)) {
          final t = fresh.map(_m).toList();
          setState(() {
            homeTypes = t;
            if (homeType == null || !t.any((x) => (x['id'] as num).toInt() == homeType)) homeType = t.isEmpty ? null : (t.first['id'] as num).toInt();
          });
        }
      }
      if (phase == _Phase.choose && !busy && _typeKey(fresh) != _typeKey(_l(quote['ride_types']))) await _refreshQuote();
    } catch (_) {
      // Offline or slow: keep what is on screen, the next check tries again.
    } finally {
      _typesBusy = false;
    }
  }

  /// Prices the same trip again after the ride types changed. Keeps the chosen ride type if it is still offered.
  Future<void> _refreshQuote() async {
    final d = _quotedDrop;
    final p = pickup;
    if (d == null || p == null || phase != _Phase.choose) return;
    try {
      final q = await RideApi.estimate(
        pickupLat: p.latitude,
        pickupLng: p.longitude,
        pickupAddress: pickupAddress,
        dropLat: d.latitude,
        dropLng: d.longitude,
        dropAddress: dropAddress,
        stops: List<Map<String, dynamic>>.from(additionalStops),
        scheduledAt: scheduledFor == null ? null : DropSchedule.apiTime(scheduledFor!),
      );
      if (!mounted || phase != _Phase.choose) return;
      final types = _l(q['ride_types']);
      if (types.isEmpty) {
        setState(() {
          quote = q;
          selectedType = null;
          extras.clear();
          phase = _Phase.plan;
        });
        _say('No ride types are available for this trip right now.');
        return;
      }
      final kept = types.any((t) => (_m(t)['id'] as num).toInt() == selectedType);
      setState(() {
        quote = q;
        if (!kept) {
          extras.clear();
          _pickType(_m(types.first));
        }
      });
      if (!kept) _say('That ride type is no longer available. We picked another for you.');
    } on ApiFailure {
      // Keep the current prices; the next check tries again.
    }
  }

  // Nearby cars: online, free drivers around the pickup, shown while the passenger is choosing a ride.
  Timer? _carsTimer;
  List<Map<String, dynamic>> _cars = [];
  final Map<String, double> _carHeading = {};
  bool _carsBusy = false;
  bool _carsOff = false;
  double _searchRadius = 5000;
  Object? _ringFitted;

  /// True while "Finding your driver" is on screen: the cars around the pickup stay visible until a driver accepts.
  DropRing? get _searchRing {
    if (!_searchingNow || _carsOff) return null;
    final rp = _m(ride!['pickup']);
    if (rp.isEmpty) return null;
    return DropRing(LatLng(_d(rp['lat']), _d(rp['lng'])), _searchRadius);
  }

  bool get _searchingNow => phase == _Phase.trip && ride?['status'] == 'searching';

  Future<void> _loadCars() async {
    final searching = _searchingNow;
    final rp = searching ? _m(ride!['pickup']) : null;
    final p = searching ? LatLng(_d(rp!['lat']), _d(rp['lng'])) : pickup;
    final looking = searching || phase == _Phase.plan || phase == _Phase.choose;
    if (!mounted || _carsBusy || _carsOff) return;
    if (!looking || p == null) {
      if (_cars.isNotEmpty) setState(() => _cars = []);
      return;
    }
    if (WidgetsBinding.instance.lifecycleState != null && WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) return;
    _carsBusy = true;
    try {
      final r = await RideApi.nearbyDrivers(p.latitude, p.longitude, serviceId: searching ? (_m(ride!['service'])['id'] as num?)?.toInt() : (phase == _Phase.choose ? selectedType : homeType));
      if (!mounted) return;
      if (r['enabled'] == false) {
        // An admin switched it off: stop asking for a while.
        _carsOff = true;
        Timer(const Duration(minutes: 2), () => _carsOff = false);
        setState(() => _cars = []);
        return;
      }
      final rad = _d(r['radius_m']);
      if (rad >= 200) _searchRadius = rad;
      // When the search starts, show the whole search area once so the ring and the cars are both in view.
      if (searching && _ringFitted != ride?['id']) {
        _ringFitted = ride?['id'];
        final ring = DropRing(p, _searchRadius);
        final pts = ring.points(8);
        _map.fitPoints(pts);
      }
      const dist = Distance();
      final next = _l(r['drivers']).map(_m).toList();
      for (final c in next) {
        final id = c['id'].toString();
        final here = LatLng(_d(c['lat']), _d(c['lng']));
        final given = c['heading'];
        if (given is num) {
          _carHeading[id] = given.toDouble();
          continue;
        }
        for (final old in _cars) {
          if (old['id'].toString() != id) continue;
          final before = LatLng(_d(old['lat']), _d(old['lng']));
          if (dist(before, here) > 3) _carHeading[id] = dist.bearing(before, here);
        }
      }
      final ids = next.map((c) => c['id'].toString()).toSet();
      _carHeading.removeWhere((k, _) => !ids.contains(k));
      setState(() => _cars = next);
    } catch (_) {
      // Cars are a nicety. A failed refresh just keeps the last ones.
    } finally {
      _carsBusy = false;
    }
  }

  Timer? _transferTimer;

  // Airport transfers: the entry point shows only while the admin has at least one airport switched on.
  bool _airportsOn = false;

  Future<void> _checkAirports() async {
    try {
      final c = AirportConfig.fromApi(await RideApi.airports());
      if (mounted && c.airports.isNotEmpty != _airportsOn) setState(() => _airportsOn = c.airports.isNotEmpty);
    } catch (_) {
      // no airports entry when we cannot tell; ordinary rides are unaffected
    }
  }

  Future<void> _openAirport() async {
    if (pickup == null) {
      await _locate();
      if (pickup == null) return;
    }
    final r = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute(builder: (_) => DropAirportScreen(pickup: pickup!, pickupAddress: pickupAddress, recents: recents)),
    );
    if (r != null && mounted) _setRide(r); // from here the booking is an ordinary ride: same tracking, OTP, wallet and receipts
  }
  Future<void> _openCourier() async {
    if (pickup == null) {
      await _locate();
      if (pickup == null) return;
    }
    final r = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute(builder: (_) => CourierOrderScreen(pickupLat: pickup!.latitude, pickupLng: pickup!.longitude, pickupAddress: pickupAddress)),
    );
    if (r != null && r.isNotEmpty && mounted) _setRide(r); // from here the order is an ordinary ride: same tracking, wallet and receipts
  }
  int _lastTransferId = -1; // -1: not read yet, so the first look never rings for old transfers

  bool _extraOpen = false;
  final Set<int> _extraAsked = {};

  /// A driver added a toll, parking or waiting charge after accepting (before pickup): ask the passenger to approve and pay, or decline.
  Future<void> _checkExtras() async {
    if (!mounted || _extraOpen) return;
    try {
      final r = await RideApi.pendingExtras();
      final list = _l(r['data']).map(_m).where((e) => !_extraAsked.contains((e['id'] as num).toInt())).toList();
      if (list.isEmpty || !mounted) return;
      final e = list.first;
      _extraAsked.add((e['id'] as num).toInt()); // do not nag again for one the passenger closed without answering
      _extraOpen = true;
      final id = (e['id'] as num).toInt();
      final answered = await showDropExtraRequestSheet(context, e, walletBalance: (r['wallet_balance'] as num?) ?? 0);
      if (!answered) Future.delayed(const Duration(minutes: 5), () => _extraAsked.remove(id)); // closed without answering: ask again later
    } catch (_) {
    } finally {
      _extraOpen = false;
    }
  }

  /// Rings when another passenger has sent money: a new "transfer_in" appears in the wallet ledger.
  Future<void> _checkTransfers() async {
    if (!mounted) return;
    try {
      final r = await DriverApplicationApi.getJson('wallet-list?per_page=10');
      final data = r['data'];
      if (data is! List) return;
      var newest = 0;
      for (final e in data) {
        if (e is Map && e['transaction_type'] == 'transfer_in') {
          final id = int.tryParse('${e['id']}') ?? 0;
          if (id > newest) newest = id;
        }
      }
      if (_lastTransferId >= 0 && newest > _lastTransferId) ToneService.play(ToneEvent.passengerTransfer);
      if (newest > _lastTransferId) _lastTransferId = newest;
      if (_lastTransferId < 0) _lastTransferId = 0;
    } catch (_) {}
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _live.dispose();
    _poll?.cancel();
    _cashPoll?.cancel();
    _transferTimer?.cancel();
    _carsTimer?.cancel();
    _typesTimer?.cancel();
    ConnectivityService.instance.recoveries.removeListener(_onRecovered);
    _idle?.cancel();
    _search.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      if (phase == _Phase.trip) _tick();
      _syncTypes(force: true);
      _loadCars();
    }
  }

  void _say(String m) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(m)));
  }

  // ---------- startup ----------

  Future<void> _start() async {
    // 1. The shell: everything here comes from the phone, so the map and layout appear on the first frame.
    final saved = await MapConfig.loadSaved();
    if (saved != null) mapConfig = saved;
    final lat = sharedPref.getDouble(LATITUDE), lng = sharedPref.getDouble(LONGITUDE);
    if (lat != null && lng != null && !(lat == 0 && lng == 0)) center = LatLng(lat, lng); // only places the map; never used as the pickup
    if (mounted) setState(() => mapLoaded = true);
    DropMoney.load();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) DropEmailPrompt.maybeShow(context);
    });

    // 2. Live information catches up in the background; none of it holds the screen.
    _refreshLiveSettings();
    unawaited(_locate());

    // 3. A ride already in progress is looked up at once. The screen waits for that answer only briefly: on a weak
    //    network the passenger sees the booking screen, and a ride that turns up later still takes over.
    var handled = false;
    final resume = _resumeOpenRide();
    try {
      handled = await resume.timeout(const Duration(seconds: 4));
    } on TimeoutException {
      handled = false;
    }
    if (!handled && mounted && phase == _Phase.loading) setState(() => phase = _Phase.plan);
  }

  /// Map settings, stop limit and region borders. Each updates the screen when it arrives, and each may fail quietly.
  void _refreshLiveSettings() {
    MapConfig.load(refresh: true).then((c) {
      if (mounted) setState(() => mapConfig = c);
      if (c.mapboxRegionBorderingEnabled && regionBoundaries.isEmpty) {
        RegionApi.boundaries().then((b) {
          if (mounted) setState(() => regionBoundaries = b);
        }).catchError((_) {});
      }
    }).catchError((_) {});
    RideApi.stopLimit().then((n) {
      if (mounted) setState(() => maxAdditionalStops = n);
    }).catchError((_) {});
  }

  /// True when it found a ride or a bid and took over the screen.
  Future<bool> _resumeOpenRide() async {
    try {
      final r = _m((await RideApi.current())['data']);
      if (r.isNotEmpty) {
        _setRide(r);
        return true;
      }
      // A bid the passenger left open (app closed, phone locked) is picked up again where it was.
      final b = _m((await RideApi.currentBid())['data']);
      if (b.isNotEmpty && mounted) {
        setState(() => phase = _Phase.plan);
        WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) _openBid(b); });
        return true;
      }
    } on ApiFailure catch (e) {
      if (!e.offline) _say(e.message); // offline already shows in the connectivity strip
    }
    return false;
  }

  /// Every real GPS fix: ask about a region change, and keep the automatic pickup under the passenger.
  void _onFix(Position p) {
    final here = LatLng(p.latitude, p.longitude);
    if (mounted) _region.check(context, here, onSwitched: _loadHome, regionBoundaries: regionBoundaries, useMapboxGeometry: mapConfig.mapboxRegionBorderingEnabled, accuracyMeters: p.accuracy);
    final cur = pickup;
    if (!_pickupAuto || phase != _Phase.plan || pinMode || cur == null) return;
    if (RouteGeometry.meters(cur, here) < 40) return;
    setState(() => pickup = here);
    if (DateTime.now().difference(_addrAt).inSeconds >= 8) {
      _addrAt = DateTime.now();
      _addressOf(here, fallback: pickupAddress).then((a) {
        if (mounted && _pickupAuto && pickup == here) setState(() => pickupAddress = a);
      });
    }
  }

  Future<void> _locate() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) throw Exception('off');
      var p = await Geolocator.checkPermission();
      if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
      if (p == LocationPermission.denied || p == LocationPermission.deniedForever) throw Exception('denied');
      Position pos;
      try {
        pos = await Geolocator.getCurrentPosition(desiredAccuracy: LocationAccuracy.high, timeLimit: const Duration(seconds: 8));
      } on TimeoutException {
        // A slow fix must not leave the passenger without a pickup: use the phone's last fix, and the live stream refines it.
        final last = await Geolocator.getLastKnownPosition();
        if (last == null) rethrow;
        pos = last;
      }
      pickup = LatLng(pos.latitude, pos.longitude);
      _pickupAuto = true;
      sharedPref.setDouble(LATITUDE, pos.latitude);
      sharedPref.setDouble(LONGITUDE, pos.longitude);
      _live.start(seed: pickup);
      center = pickup!;
      _map.animateTo(pickup!, zoom: 17);
      if (mounted) setState(() => locating = false); // the map and the pickup show now; the street name follows
      pickupAddress = await _addressOf(pickup!, fallback: 'Your location');
    } catch (_) {
      _say('Turn on location and allow DROP to use it, so we know where to pick you up.');
    }
    if (mounted) setState(() => locating = false);
    _loadHome();
  }

  /// Ride types at the pickup point, and the last places the passenger went.
  Future<void> _loadHome() async {
    final p = pickup;
    if (p == null) return;
    try {
      final r = await RideApi.rideTypes(p.latitude, p.longitude);
      final t = _l(r['ride_types']).map(_m).toList();
      if (mounted) {
        setState(() {
          homeTypes = t;
          if (homeType == null || !t.any((x) => (x['id'] as num).toInt() == homeType)) homeType = t.isEmpty ? null : (t.first['id'] as num).toInt();
        });
      }
    } catch (_) {}
    _loadCars();
    try {
      final seen = <String>{};
      final out = <Map<String, dynamic>>[];
      for (final x in _l((await RideApi.history())['data']).map(_m)) {
        final d = _m(x['dropoff']);
        final a = d['address']?.toString() ?? '';
        if (a.isEmpty || d['lat'] == null || !seen.add(a)) continue;
        out.add(d);
        if (out.length == 4) break;
      }
      if (mounted) setState(() => recents = out);
    } catch (_) {}
  }

  Future<String> _addressOf(LatLng p, {String fallback = ''}) async {
    try {
      final list = await placemarkFromCoordinates(p.latitude, p.longitude);
      if (list.isNotEmpty) {
        final x = list.first;
        final parts = <String>[
          if ((x.name ?? '').isNotEmpty && x.name != x.street) x.name!,
          if ((x.street ?? '').isNotEmpty) x.street!,
          if ((x.subLocality ?? '').isNotEmpty) x.subLocality!,
          if ((x.locality ?? '').isNotEmpty) x.locality!,
        ];
        final seen = <String>{};
        final text = parts.where(seen.add).take(3).join(', ');
        if (text.isNotEmpty) return text;
      }
    } catch (_) {}
    return fallback;
  }

  // ---------- plan: choose the drop-off ----------

  void _onCameraMove(LatLng p) {
    center = p;
  }

  void _onCameraIdle(LatLng p) {
    center = p;
    _idle?.cancel();
    _idle = Timer(const Duration(milliseconds: 400), () async {
      final a = await _addressOf(center);
      if (!mounted || phase != _Phase.plan) return;
      setState(() { if (pinForPickup) { pinPickupAddress = a; } else { dropAddress = a; } });
    });
  }

  /// The map's search box. Uses DROP's place search (Mapbox first), biased to where the map is, and lets the person pick
  /// from the matches. The phone's own geocoder only finds street addresses, so it is no longer used here.
  Future<bool> _searchPlace() async {
    final q = _search.text.trim();
    if (q.isEmpty) return false;
    FocusScope.of(context).unfocus();
    const notFound = 'We could not find that place. Try a nearby landmark or move the pin yourself.';
    try {
      final bias = center;
      final hits = await DriverApplicationApi.searchPlaces(q, latitude: bias.latitude, longitude: bias.longitude);
      if (!mounted) return false;
      if (hits.isEmpty) {
        _say(notFound);
        return false;
      }
      final picked = hits.length == 1 ? hits.first : await _pickPlace(hits);
      if (picked == null || !mounted) return false;
      final target = LatLng(_d(picked['lat']), _d(picked['lng']));
      setState(() => center = target);
      _map.animateTo(target, zoom: 17);
      return true;
    } catch (_) {
      _say(notFound);
      return false;
    }
  }

  Future<Map<String, dynamic>?> _pickPlace(List<Map<String, dynamic>> hits) {
    return showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (c) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(c).size.height * 0.6),
          child: ListView(
            shrinkWrap: true,
            children: [
              for (final h in hits)
                ListTile(
                  key: ValueKey('place-hit-${h['title']}'),
                  leading: Icon(dropPlaceIcon(h['kind'], fallback: Icons.place_outlined)),
                  title: Text('${h['title']}', maxLines: 1, overflow: TextOverflow.ellipsis),
                  subtitle: Text('${h['subtitle'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis),
                  trailing: h['distance_km'] == null ? null : Text('${h['distance_km']} km'),
                  onTap: () => Navigator.pop(c, h),
                ),
            ],
          ),
        ),
      ),
    );
  }

  /// "Enter your route": search, Suggested and Saved places. Choosing a place goes straight to prices.
  Future<void> _openRouteScreen({bool addingStop = false}) async {
    if (pickup == null) {
      await _locate();
      if (pickup == null) return;
    }
    final routeOrigin = addingStop && additionalStops.isNotEmpty ? LatLng(_d(additionalStops.last['lat']), _d(additionalStops.last['lng'])) : pickup!;
    final routeOriginAddress = addingStop && additionalStops.isNotEmpty ? additionalStops.last['address']?.toString() ?? pickupAddress : pickupAddress;
    final r = await Navigator.of(context).push<DropRouteResult>(
      MaterialPageRoute(fullscreenDialog: true, builder: (_) => DropRouteScreen(pickup: routeOrigin, pickupAddress: routeOriginAddress, recents: recents, selectionLabel: addingStop ? 'Stop' : 'To')),
    );
    if (r == null || !mounted) return;
    if (r.pickup != null && !addingStop) {
      _pickupAuto = false;
      setState(() {
        pickup = r.pickup;
        pickupAddress = r.pickupAddress ?? pickupAddress;
      });
      _map.animateTo(r.pickup!);
    }
    if (r.kind == 'mapFrom') {
      _pickupAuto = false;
      setState(() {
        pinForPickup = true;
        pinMode = true;
        pinPickupAddress = pickupAddress;
        center = pickup ?? center;
      });
      if (pickup != null) _map.animateTo(pickup!, zoom: 17);
      return;
    }
    if (r.kind == 'mapDrop') {
      setState(() { pinForPickup = false; pinForStop = addingStop; pinMode = true; if (addingStop && phase == _Phase.choose) { phase = _Phase.plan; _stopFromFares = true; } });
      return;
    }
    if (r.kind == 'stop' && r.point != null) {
      setState(() => additionalStops.add({'lat': r.point!.latitude, 'lng': r.point!.longitude, 'address': r.address}));
      if (phase == _Phase.choose) await _confirmDropoff();
      return;
    }
    if (r.point != null) {
      center = r.point!;
      dropAddress = r.address;
      await _confirmDropoff();
    }
  }

  void _goToRecent(Map<String, dynamic> d) {
    center = LatLng(_d(d['lat']), _d(d['lng']));
    dropAddress = d['address']?.toString() ?? '';
    _confirmDropoff();
  }

  Widget _recentTile(Map<String, dynamic> d, {required VoidCallback onTap}) {
    final full = d['address']?.toString() ?? '';
    final i = full.indexOf(',');
    final title = i > 0 ? full.substring(0, i) : full;
    final sub = i > 0 ? full.substring(i + 1).trim() : '';
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          Icon(Icons.access_time, color: DropTheme.muted),
          const SizedBox(width: 16),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              if (sub.isNotEmpty) Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: DropTheme.muted, fontSize: 13)),
            ]),
          ),
        ]),
      ),
    );
  }

  /// The pin was moved to the right pickup: use it and refresh the ride types for that spot.
  void _confirmPickup() {
    setState(() {
      pickup = center;
      if (pinPickupAddress.isNotEmpty) pickupAddress = pinPickupAddress;
      _pickupAuto = false;
      pinMode = false;
      pinForPickup = false;
    });
    _loadHome();
  }

  Future<void> _confirmStop() async {
    if (busy || additionalStops.length >= maxAdditionalStops) return;
    setState(() => busy = true);
    try {
      final address = await _addressOf(center, fallback: 'Selected stop');
      if (!mounted) return;
      setState(() {
        additionalStops.add({'lat': center.latitude, 'lng': center.longitude, 'address': address});
        pinMode = false;
        pinForStop = false;
      });
    } catch (_) {
      _say('Could not confirm this stop. Please try again.');
    }
    if (mounted) setState(() => busy = false);
    if (mounted && _stopFromFares) {
      _stopFromFares = false;
      await _confirmDropoff();
    }
  }

  /// The passenger names the pin they are on ("Qube luxury lifestyle"). It goes to an admin before anyone else can search for it.
  Future<void> _nameThisPlace() async {
    final named = await showNamePlaceSheet(context, address: dropAddress);
    if (named == null || !mounted) return;
    try {
      final message = await DriverApplicationApi.suggestPlace(name: named.name, kind: named.kind, latitude: center.latitude, longitude: center.longitude, address: dropAddress);
      if (mounted) _say(message);
    } on ApiFailure catch (e) {
      if (mounted) _say(e.message);
    } catch (_) {
      if (mounted) _say('We could not send that. Check your connection and try again.');
    }
  }

  Future<void> _confirmDropoff() async {
    if (pickup == null) {
      setState(() => locating = true);
      await _locate();
      if (pickup == null) return;
    }
    if (busy) return;
    setState(() => busy = true);
    try {
      final drop = dropAddress.isEmpty ? await _addressOf(center, fallback: 'Selected place') : dropAddress;
      quote = await RideApi.estimate(
        pickupLat: pickup!.latitude,
        pickupLng: pickup!.longitude,
        pickupAddress: pickupAddress,
        dropLat: center.latitude,
        dropLng: center.longitude,
        dropAddress: drop,
        stops: List<Map<String, dynamic>>.from(additionalStops),
        scheduledAt: scheduledFor == null ? null : DropSchedule.apiTime(scheduledFor!),
      );
      dropAddress = drop;
      _quotedDrop = center;
      final types = _l(quote['ride_types']);
      if (types.isEmpty) {
        _say('No ride types are available for this trip right now.');
      } else {
        final keepType = phase == _Phase.choose ? selectedType : null; // re-pricing after a stop change keeps the chosen ride type
        selectedType = null;
        extras.clear();
        _pickType(_m(types.firstWhere((t) => (_m(t)['id'] as num).toInt() == (keepType ?? homeType), orElse: () => types.first)));
        phase = _Phase.choose;
      }
    } on ApiFailure catch (e) {
      _say(e.message);
    }
    if (mounted) setState(() => busy = false);
  }

  // ---------- choose: ride type, payment, extras ----------

  void _pickType(Map<String, dynamic> t) {
    selectedType = (t['id'] as num).toInt();
    final methods = _l(t['payment_methods']).map((e) => e.toString()).toList();
    if (!methods.contains(payment)) payment = methods.contains('cash') ? 'cash' : (methods.isEmpty ? 'cash' : methods.first);
  }

  Map<String, dynamic> get _type => _l(quote['ride_types']).map(_m).firstWhere((t) => (t['id'] as num).toInt() == selectedType, orElse: () => <String, dynamic>{});

  double get _total {
    final t = _type;
    var sum = _d(t['fare']);
    for (final o in _l(quote['options']).map(_m)) {
      if (extras.contains((o['id'] as num).toInt())) sum += _d(o['price']);
    }
    return sum;
  }

  /// Choose a pickup time for later. The booking window comes from the server (Admin settings).
  Future<void> _chooseSchedule() async {
    if (busy) return;
    if (scheduleSettings.isEmpty) {
      try {
        scheduleSettings = _m((await RideApi.scheduledRides())['settings']);
      } on ApiFailure catch (e) {
        _say(e.message);
        return;
      }
    }
    if (scheduleSettings['enabled'] == false) {
      _say('Scheduled rides are not available right now.');
      return;
    }
    final minNotice = (scheduleSettings['min_notice_minutes'] as num?)?.toInt() ?? 30;
    final maxDays = (scheduleSettings['max_days_ahead'] as num?)?.toInt() ?? 7;
    if (!mounted) return;
    final at = await dropPickPickupTime(context, minNoticeMinutes: minNotice, maxDaysAhead: maxDays, initial: scheduledFor);
    if (at == null || !mounted) return;
    final bad = DropSchedule.check(at, DateTime.now(), minNoticeMinutes: minNotice, maxDaysAhead: maxDays);
    if (bad != null) {
      _say(bad);
      return;
    }
    setState(() => scheduledFor = at);
    await _confirmDropoff(); // prices and ride types depend on the pickup time
  }

  Future<void> _rideNow() async {
    if (busy || scheduledFor == null) return;
    setState(() => scheduledFor = null);
    await _confirmDropoff();
  }

  Future<void> _requestRide() async {
    final t = _type;
    if (t.isEmpty || busy) return;
    setState(() => busy = true);
    try {
      final res = await RideApi.request(
        pickupLat: pickup!.latitude,
        pickupLng: pickup!.longitude,
        pickupAddress: pickupAddress,
        dropLat: center.latitude,
        dropLng: center.longitude,
        dropAddress: dropAddress,
        serviceId: selectedType!,
        paymentMethod: payment,
        optionIds: extras.toList(),
        stops: List<Map<String, dynamic>>.from(additionalStops),
        scheduledAt: scheduledFor == null ? null : DropSchedule.apiTime(scheduledFor!),
      );
      if (scheduledFor != null) {
        final when = DropSchedule.when(scheduledFor!, DateTime.now());
        _newRide();
        _say('Ride scheduled for $when. Find it under Scheduled rides in the menu.');
      } else {
        _setRide(_m(res['data']));
      }
    } on ApiFailure catch (e) {
      if (e.unconfirmed && scheduledFor != null) {
        _say('We could not confirm your booking. Check Scheduled rides in the menu before booking again.');
      } else if (e.unconfirmed) {
        // The request may have reached DROP. Never guess and never send it twice: ask the server what really happened.
        await _reconcileRequest();
      } else {
        _say(e.message);
        if (RideApi.lastCode == 'already_has_ride') _start();
      }
    }
    if (mounted) setState(() => busy = false);
  }

  /// After a request that timed out: look for the ride on the server. Found: continue with it. Not found: say so plainly
  /// and let the passenger try again. Cannot tell: ask the passenger to check before requesting again.
  Future<void> _reconcileRequest() async {
    _say('Checking whether your request went through…');
    try {
      final r = _m((await RideApi.current())['data']);
      if (r.isNotEmpty) {
        _setRide(r);
        return;
      }
      _say('Your request did not go through. You can request again.');
    } on ApiFailure {
      _say('We could not confirm your request. Please check your connection and your current ride before requesting again.');
    }
  }

  // ---------- optional bidding: the passenger names a fare, drivers answer, the passenger chooses ----------

  String? _bidKey;

  Map<String, dynamic> get _bidInfo => _m(_m(_m(quote['bidding'])['per_type'])['$selectedType']);

  /// Only when the server says bidding is on for this trip and ride type. Standard booking is always there either way.
  bool get _bidAllowed => phase == _Phase.choose && scheduledFor == null && _m(quote['bidding'])['enabled'] == true && _bidInfo['enabled'] == true;

  /// The server prices a bid with the chosen extras included, so the shown range is scaled to match. The server still has the last word.
  double get _bidScale {
    final fare = _d(_type['fare']);
    return fare > 0 ? _total / fare : 1;
  }

  Future<void> _offerFare() async {
    if (busy || _type.isEmpty || !_bidAllowed) return;
    final lo = (_d(_bidInfo['min']) * _bidScale).ceilToDouble();
    final hi = (_d(_bidInfo['max']) * _bidScale).floorToDouble();
    final amount = await dropAskFare(
      context,
      title: 'Offer your fare',
      hint: 'Nearby drivers can accept, counter or pass. You choose who takes you.',
      confirmLabel: 'Send offer',
      initial: _total.clamp(lo, hi).toDouble(),
      min: lo,
      max: hi,
      symbol: dropBidSymbol(quote['currency']),
      reference: _total,
    );
    if (amount == null || !mounted) return;
    setState(() => busy = true);
    _bidKey ??= '${DateTime.now().microsecondsSinceEpoch}-$selectedType';
    try {
      final res = await RideApi.createBid(
        pickupLat: pickup!.latitude,
        pickupLng: pickup!.longitude,
        pickupAddress: pickupAddress,
        dropLat: center.latitude,
        dropLng: center.longitude,
        dropAddress: dropAddress,
        serviceId: selectedType!,
        paymentMethod: payment,
        optionIds: extras.toList(),
        stops: List<Map<String, dynamic>>.from(additionalStops),
        offer: amount,
        clientKey: _bidKey!,
      );
      _bidKey = null;
      if (mounted) setState(() => busy = false);
      await _openBid(_m(res['data']));
      return;
    } on ApiFailure catch (e) {
      _say(e.message);
      final code = RideApi.lastCode;
      if (code == 'already_has_ride') _start();
      if (code == 'bid_in_progress') {
        try {
          final b = _m((await RideApi.currentBid())['data']);
          if (b.isNotEmpty && mounted) { setState(() => busy = false); await _openBid(b); return; }
        } catch (_) {}
      }
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> _openBid(Map<String, dynamic> bid) async {
    final id = (bid['id'] as num?)?.toInt();
    if (id == null || !mounted) return;
    final out = await Navigator.push<DropBidOutcome>(context, MaterialPageRoute(builder: (_) => DropBidScreen(bidId: id, initial: bid)));
    if (!mounted) return;
    if (out == DropBidOutcome.confirmed) {
      try {
        final r = _m((await RideApi.current())['data']);
        if (r.isNotEmpty) _setRide(r);
      } on ApiFailure catch (e) {
        _say(e.message);
      }
    } else if (out == DropBidOutcome.retry && phase == _Phase.choose && _type.isNotEmpty) {
      _offerFare();
    }
    // standard / closed: the passenger is back on the fares sheet and can book normally
  }

  // ---------- trip ----------

  void _setRide(Map<String, dynamic> r) {
    ride = r;
    lastRideId = (r['id'] as num).toInt();
    finished = null;
    phase = _Phase.trip;
    _poll?.cancel();
    _poll = Timer.periodic(const Duration(seconds: 4), (_) => _tick());
    if (mounted) setState(() {});
    WidgetsBinding.instance.addPostFrameCallback((_) => _fitTrip());
  }

  bool _ticking = false;

  Future<void> _tick() async {
    if (_ticking || !mounted) return;
    _ticking = true;
    try {
      final r = _m((await RideApi.current())['data']);
      if (r.isNotEmpty) {
        final changed = ride?['status'] != r['status'];
        if (changed && ride?['status'] == 'searching' && r['status'] == 'accepted') ToneService.play(ToneEvent.passengerAccepted);
        if (mounted) setState(() { ride = r; _trackHeading(); });
        if (changed) _fitTrip();
        if (r['status'] == 'accepted') _checkExtras();
      } else {
        await _rideEnded();
      }
    } catch (_) {
      // a missed poll is fine, the next one will catch up
    }
    _ticking = false;
  }

  Future<void> _rideEnded() async {
    _poll?.cancel();
    Map<String, dynamic>? last;
    try {
      final h = _l((await RideApi.history())['data']).map(_m);
      for (final x in h) {
        if ((x['id'] as num).toInt() == lastRideId) {
          last = x;
          break;
        }
      }
    } catch (_) {}
    if (!mounted) return;
    setState(() {
      finished = last ?? {'status': 'cancelled'};
      ride = null;
      phase = _Phase.done;
    });
    _watchCash();
  }

  /// After a cash trip, ask the server every few seconds whether the driver has confirmed receiving the money, and flip the screen to "Cash paid".
  void _watchCash() {
    _cashPoll?.cancel();
    final f = finished;
    _cashCollected = false;
    if (f == null || f['status'] != 'completed' || _m(f['cash'])['state'] == null || _m(f['cash'])['state'] == 'not_cash') return;
    if (_m(f['cash'])['state'] == 'collected') {
      _cashCollected = true;
      return;
    }
    final id = (f['id'] as num?)?.toInt();
    if (id == null) return;
    var ticks = 0;
    _cashPoll = Timer.periodic(const Duration(seconds: 3), (t) async {
      if (!mounted || ++ticks > 600) { t.cancel(); return; }
      try {
        final r = _m((await RideApi.ridePayment(id))['data']);
        if (_m(r['cash'])['state'] == 'collected') {
          t.cancel();
          if (mounted) setState(() => _cashCollected = true);
        }
      } catch (_) {
        // a missed check is fine, the next one will catch up
      }
    });
  }

  Future<void> _cancel() async {
    final r = ride;
    if (r == null) return;
    final status = r['status'];
    // The exact fee and the reasons come from the server; if that call fails we still let them cancel.
    Map<String, dynamic> info = const {};
    try {
      final res = await RideApi.cancelInfo();
      info = (res['data'] is Map ? Map<String, dynamic>.from(res['data'] as Map) : res);
    } catch (_) {}
    if (!mounted) return;
    final fee = _d(info['fee']);
    final left = (info['free_seconds_left'] is num) ? (info['free_seconds_left'] as num).toInt() : 0;
    String? feeNote;
    if (fee > 0) {
      final amt = _money(fee, info['currency'] ?? r['currency']);
      if (info['fee_applies_now'] == true) {
        feeNote = 'A cancellation fee of $amt applies if you cancel now.';
      } else if (left > 0) {
        feeNote = 'Free to cancel for another ${left ~/ 60}:${(left % 60).toString().padLeft(2, '0')}. After that a fee of $amt applies.';
      }
    }
    final choice = await showDropCancelSheet(
      context,
      title: 'Cancel this ride?',
      message: status == 'searching' ? 'We will stop looking for a driver. It is free.' : 'Your driver is on the way.',
      reasons: DropCancelReason.parse(info['reasons']),
      keepLabel: 'Keep ride',
      confirmLabel: 'Cancel ride',
      feeNote: feeNote,
    );
    if (choice == null || busy) return;
    setState(() => busy = true);
    try {
      final res = await RideApi.cancel(null, choice.code, choice.note);
      final charged = _d(res['cancellation_fee']);
      final review = res['fee_under_review'] == true;
      _poll?.cancel();
      ride = null;
      phase = _Phase.plan;
      final cur = r['currency'];
      if (review) {
        _say('Ride cancelled. We are reviewing whether a cancellation fee applies and will not charge you until then.');
      } else {
        _say(charged > 0 ? 'Ride cancelled. A cancellation fee of ${_money(charged, cur)} was charged to your wallet.' : 'Ride cancelled.');
      }
    } on ApiFailure catch (e) {
      _say(e.message);
      _tick();
    }
    if (mounted) setState(() => busy = false);
  }

  /// Shares a link that lets a friend or family member follow this trip live.
  Future<void> _share() async {
    try {
      final res = await RideApi.shareTrip();
      await SharePlus.instance.share(ShareParams(text: res['message']?.toString() ?? res['url'].toString()));
    } on ApiFailure catch (e) {
      _say(e.message);
    } catch (_) {
      _say('Could not create the share link. Please try again.');
    }
  }

  /// PayMyRide: shares a link so someone else can pay this ride's fare.
  Future<void> _payLink() async {
    try {
      final res = await RideApi.payLink();
      await SharePlus.instance.share(ShareParams(text: res['message']?.toString() ?? res['url'].toString()));
    } on ApiFailure catch (e) {
      _say(e.message);
    } catch (_) {
      _say('Could not create the payment link. Please try again.');
    }
  }

  void _fitTrip() {
    final r = ride;
    if (r == null) return;
    final pts = <LatLng>[
      LatLng(_d(_m(r['pickup'])['lat']), _d(_m(r['pickup'])['lng'])),
      LatLng(_d(_m(r['dropoff'])['lat']), _d(_m(r['dropoff'])['lng'])),
      for (final stop in _l(r['stops']).map(_m)) LatLng(_d(stop['lat']), _d(stop['lng'])),
    ];
    final loc = _m(_m(r['driver'])['location']);
    if (loc.isNotEmpty) pts.add(LatLng(_d(loc['lat']), _d(loc['lng'])));
    _map.fitPoints(pts);
  }

  Future<void> _rate(int stars) async {
    final id = finished?['id'];
    if (id == null || _rated) return;
    setState(() => _stars = stars);
    try {
      await RideApi.rate(id, stars);
      if (mounted) setState(() => _rated = true);
    } on ApiFailure catch (e) {
      _say(e.message);
    } catch (_) {
      _say('Could not save your rating.');
    }
  }

  void _newRide() {
    _cashPoll?.cancel();
    _cashCollected = false;
    setState(() {
      _stars = 0;
      _rated = false;
      finished = null;
      ride = null;
      quote = {};
      scheduledFor = null;
      additionalStops.clear();
      phase = _Phase.plan;
    });
    _locate();
  }

  // ---------- build ----------

  LatLng? get _driverRaw {
    final loc = _m(_m(ride?['driver'])['location']);
    return loc.isEmpty ? null : LatLng(_d(loc['lat']), _d(loc['lng']));
  }

  RouteSnap? get _driverSnap => _tripRoute.snap(_driverRaw);

  /// The line still ahead of the vehicle: the part already driven is cleared. The same list object is
  /// returned until the vehicle passes a route point, so the map does not redraw the line on every fix.
  List<LatLng> get _route => _tripRoute.remaining(_driverRaw);

  /// The vehicle sits exactly on the route line when it is close to it.
  LatLng? get _vehiclePoint => _driverSnap?.point ?? _driverRaw;

  /// Which way the vehicle faces: its movement since the last update, or the road direction at first sight.
  void _trackHeading() {
    final d = _driverRaw;
    if (d == null) {
      _prevDriver = null;
      return;
    }
    final prev = _prevDriver;
    if (prev == null) {
      _prevDriver = d;
      final line = _tripRoute.line;
      final s = RouteGeometry.snap(line, d);
      if (s != null && s.index + 1 < line.length) _heading = RouteGeometry.bearing(line[s.index], line[s.index + 1]);
    } else if (RouteGeometry.meters(prev, d) >= 5) {
      _heading = RouteGeometry.bearing(prev, d);
      _prevDriver = d;
    }
  }

  static String _ends(List<LatLng> pts) => pts.map((p) => '${p.latitude.toStringAsFixed(5)},${p.longitude.toStringAsFixed(5)}').join('|');

  /// Loads the road line ONCE per leg: pickup -> drop-off while choosing, driver -> pickup while the driver is
  /// coming, then pickup -> drop-off. The driver's live position is never part of the leg key, so a new fix
  /// neither clears nor refetches the line (that was the blink). It is fetched again only if the driver leaves
  /// the road, and the old line stays on screen until the new one arrives. See TripRoute.
  void _syncRoute() {
    final r = ride;
    final drv = _driverRaw;
    final String key;
    final List<LatLng> Function() waypoints;
    var toPickup = false;
    final choosing = phase == _Phase.choose && pickup != null;
    if (choosing) {
      final path = <LatLng>[pickup!, ...additionalStops.map((s) => LatLng(_d(s['lat']), _d(s['lng']))), center];
      key = 'choose:${_ends(path)}';
      waypoints = () => path;
    } else if (phase == _Phase.trip && r != null) {
      final pick = LatLng(_d(_m(r['pickup'])['lat']), _d(_m(r['pickup'])['lng']));
      final drop = LatLng(_d(_m(r['dropoff'])['lat']), _d(_m(r['dropoff'])['lng']));
      final status = r['status'];
      toPickup = (status == 'accepted' || status == 'arrived') && drv != null;
      if (toPickup) {
        key = '${r['id']}:toPickup';
        waypoints = () => [_driverRaw ?? drv!, pick];
      } else {
        final path = <LatLng>[
          pick,
          for (final stop in _l(r['stops']).map(_m))
            if (stop['status'] != 'completed') LatLng(_d(stop['lat']), _d(stop['lng'])),
          drop,
        ];
        key = '${r['id']}:trip:${_ends(path)}';
        waypoints = () => path;
      }
    } else {
      if (_tripRoute.hasRoute) {
        _tripRoute.clear();
        _prevDriver = null;
        setState(() {});
      }
      return;
    }
    _tripRoute.sync(
      key: key,
      waypoints: waypoints,
      fetch: RouteLineApi.fetch,
      alive: () => mounted,
      onChanged: () { if (mounted) setState(() {}); },
      position: toPickup ? drv : null,
      onLoaded: choosing ? (line, pts) => _map.fitPoints([...pts, ...line]) : null,
    );
  }

  List<DropMarker> get _markers {
    final out = <DropMarker>[];
    if (phase == _Phase.trip && ride != null) {
      final r = ride!;
      out.add(DropMarker(id: 'pickup', title: 'Pickup', color: Colors.green, point: LatLng(_d(_m(r['pickup'])['lat']), _d(_m(r['pickup'])['lng']))));
      out.add(DropMarker(id: 'drop', title: 'Drop-off', color: Colors.red, point: LatLng(_d(_m(r['dropoff'])['lat']), _d(_m(r['dropoff'])['lng']))));
      for (final stop in _l(r['stops']).map(_m)) {
        out.add(DropMarker(id: 'stop-${stop['id']}', title: 'Stop ${stop['sequence']}', color: stop['status'] == 'completed' ? Colors.grey : Colors.orange, point: LatLng(_d(stop['lat']), _d(stop['lng']))));
      }
      final v = _vehiclePoint;
      if (v != null) {
        final key = _m(r['service'])['map_icon']?.toString() ?? 'car';
        out.add(DropMarker(id: 'driver', title: 'Your driver', color: Colors.blue, point: v, iconKey: key, heading: _heading, glide: true));
      }
    } else if (pickup != null) {
      out.add(DropMarker(id: 'pickup', title: 'Pickup', color: Colors.green, point: pickup!));
      if (phase == _Phase.choose) out.add(DropMarker(id: 'drop', title: 'Drop-off', color: Colors.red, point: center));
      if (phase == _Phase.plan || phase == _Phase.choose) {
        for (var i = 0; i < additionalStops.length; i++) {
          final stop = additionalStops[i];
          out.add(DropMarker(id: 'stop-${i + 1}', title: 'Stop ${i + 1}', color: Colors.orange, point: LatLng(_d(stop['lat']), _d(stop['lng']))));
        }
      }
    }
    if (phase == _Phase.plan || phase == _Phase.choose || _searchingNow) {
      for (final c in _cars) {
        final id = c['id'].toString();
        out.add(DropMarker(id: 'car-$id', title: '', color: Colors.blueGrey, point: LatLng(_d(c['lat']), _d(c['lng'])), iconKey: c['map_icon']?.toString() ?? 'car', heading: _carHeading[id] ?? 0, glide: true));
      }
    }
    // The passenger: an arrow that moves with the phone and turns as it turns.
    final me = _live.point;
    final riding = phase == _Phase.trip && ride?['status'] == 'in_progress';
    if (me != null && !riding) out.add(DropMarker(id: 'me', title: 'You', color: Colors.blue, point: me, iconKey: 'me', heading: _live.heading));
    return out;
  }

  @override
  Widget build(BuildContext context) {
    WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) _syncRoute(); });
    final planning = phase == _Phase.plan;
    final pinning = planning && pinMode;
    final home = planning && !pinMode;
    return Scaffold(
      key: _scaffoldKey,
      drawer: DrawerComponent(),
      body: Stack(children: [
        Positioned.fill(
          child: !mapLoaded
              ? ColoredBox(color: DropTheme.cardAlt)
              : AnimatedBuilder(animation: _live, builder: (_, __) => DropMap(
            provider: mapConfig.provider,
            tileUrl: mapConfig.tileUrl,
            attribution: mapConfig.attribution,
            mapboxStyleUri: mapConfig.mapboxStyleUri, darkStyleUrl: mapConfig.darkStyleUrl, mapboxDarkStyleUri: mapConfig.mapboxDarkStyleUri,
            showRegionBorders: mapConfig.mapboxRegionBorderingEnabled,
            regionBoundaries: regionBoundaries,
            ring: _searchRing,
            initialCenter: pickup ?? center,
            controller: _map,
            showMyLocation: false,
            markers: _markers,
            routePoints: _route,
            onMove: pinning ? _onCameraMove : null,
            onIdle: pinning ? _onCameraIdle : null,
          )),
        ),
        if (pinning) Center(child: Padding(padding: const EdgeInsets.only(bottom: 36), child: Icon(Icons.location_pin, size: 44, color: pinForPickup ? Colors.green : const Color(0xFFE5441A)))),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(children: [
              Row(children: [
                _roundButton(Icons.menu, () => _scaffoldKey.currentState?.openDrawer()),
                const SizedBox(width: 10),
                if (pinning) Expanded(child: _searchBar()),
                if (pinning) ...[const SizedBox(width: 10), _roundButton(Icons.arrow_back, () => setState(() { pinMode = false; pinForPickup = false; pinForStop = false; if (_stopFromFares) { _stopFromFares = false; phase = _Phase.choose; } }))],
                if (phase == _Phase.choose) _roundButton(Icons.arrow_back, () => setState(() => phase = _Phase.plan)),
              ]),
              if (home)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 320),
                    child: DropGlassSurface(
                      radius: 28,
                      onTap: locating ? null : _openRouteScreen,
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        Flexible(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text('Pickup point', style: TextStyle(fontSize: 12, color: DropTheme.muted)),
                            Text(locating ? 'Finding your location…' : pickupAddress, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                          ]),
                        ),
                        const SizedBox(width: 10),
                        const Icon(Icons.chevron_right),
                      ]),
                    ),
                  ),
                ),
            ]),
          ),
        ),
        if (home) _homeSheet() else Align(alignment: Alignment.bottomCenter, child: _bottom()),
      ]),
    );
  }

  Widget _roundButton(IconData icon, VoidCallback onTap) => DropGlassIconButton(icon: icon, onTap: onTap, iconColor: DropTheme.text);

  Widget _searchBar() => DropGlassSurface(
        radius: 28,
        child: TextField(
          controller: _search,
          textInputAction: TextInputAction.search,
          onSubmitted: (_) => _searchPlace(),
          decoration: InputDecoration(
            hintText: 'Search a place, or move the map',
            border: InputBorder.none,
            contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
            suffixIcon: IconButton(icon: const Icon(Icons.search), onPressed: _searchPlace),
          ),
        ),
      );

  Widget _sheet(Widget child) => SafeArea(
        top: false,
        child: DropGlassSurface(
          margin: const EdgeInsets.fromLTRB(8, 0, 8, 8),
          radius: 34,
          strong: true,
          lifted: true,
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
          child: child,
        ),
      );

  Widget _bottom() {
    switch (phase) {
      case _Phase.loading:
        return _sheet(const Padding(padding: EdgeInsets.all(12), child: Center(child: DropCarLoader(size: 72))));
      case _Phase.plan:
        return _planSheet();
      case _Phase.choose:
        return _chooseSheet();
      case _Phase.trip:
        return _tripSheet();
      case _Phase.done:
        return _doneSheet();
    }
  }

  /// The home sheet can be dragged: smaller to see more map, larger to see more recent places.
  Widget _homeSheet() => Positioned.fill(
        child: DraggableScrollableSheet(
          initialChildSize: 0.5,
          minChildSize: 0.27,
          maxChildSize: 0.88,
          snap: true,
          snapSizes: const [0.27, 0.5, 0.88],
          builder: (context, scroll) => Padding(
            padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
            child: DropGlassSurface(
            radius: 34,
            strong: true,
            lifted: true,
            child: ListView(
              controller: scroll,
              padding: EdgeInsets.fromLTRB(16, 0, 16, 18 + MediaQuery.of(context).padding.bottom),
              children: [
                Center(child: Container(width: 44, height: 5, margin: EdgeInsets.symmetric(vertical: 12), decoration: BoxDecoration(color: DropTheme.border, borderRadius: BorderRadius.circular(4)))),
                if (homeTypes.isNotEmpty) ...[
                  DropRideTypeStrip(types: homeTypes, selected: homeType, onTap: (t) => setState(() => homeType = (t['id'] as num).toInt())),
                  const SizedBox(height: 10),
                ],
                DropGlassSurface(
                  radius: 24,
                  shadow: false,
                  blur: 12,
                  onTap: _openRouteScreen,
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
                  child: const Row(children: [
                    Icon(Icons.search),
                    SizedBox(width: 14),
                    Expanded(child: Text('Where to & for how much?', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600))),
                  ]),
                ),
                if (_airportsOn) ...[
                  const SizedBox(height: 10),
                  DropGlassSurface(
                    radius: 24,
                    shadow: false,
                    blur: 12,
                    onTap: _openAirport,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                    child: Row(children: [
                      Icon(Icons.flight, color: primaryColor),
                      const SizedBox(width: 14),
                      const Expanded(child: Text('Airport transfers', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700))),
                      Icon(Icons.chevron_right, color: DropTheme.muted),
                    ]),
                  ),
                ],
                const SizedBox(height: 10),
                DropGlassSurface(
                  radius: 24,
                  shadow: false,
                  blur: 12,
                  onTap: _openCourier,
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  child: Row(children: [
                    Icon(Icons.inventory_2_outlined, color: primaryColor),
                    const SizedBox(width: 14),
                    const Expanded(child: Text('Send a parcel', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700))),
                    Icon(Icons.chevron_right, color: DropTheme.muted),
                  ]),
                ),
                const SizedBox(height: 6),
                for (final r in recents) _recentTile(r, onTap: () => _goToRecent(r)),
              ],
            ),
            ),
          ),
        ),
      );

  Widget _pickupSheet() => _sheet(Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.my_location, size: 18, color: Colors.green),
          const SizedBox(width: 8),
          Expanded(child: Text(pinPickupAddress.isEmpty ? 'Move the map to choose your pickup' : pinPickupAddress, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700))),
        ]),
        const SizedBox(height: 14),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: Colors.green, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(vertical: 14)),
            onPressed: _confirmPickup,
            child: const Text('Confirm pickup', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          ),
        ),
      ]));

  Widget _planSheet() => pinForPickup ? _pickupSheet() : (pinForStop ? _sheet(Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Move the map to choose your additional stop.', style: TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 12),
        SizedBox(width: double.infinity, child: ElevatedButton(onPressed: busy ? null : _confirmStop, child: busy ? const CircularProgressIndicator() : const Text('Confirm this stop'))),
      ])) : _sheet(Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.my_location, size: 18, color: Colors.green),
          const SizedBox(width: 8),
          Expanded(child: Text(locating ? 'Finding your location…' : pickupAddress, maxLines: 1, overflow: TextOverflow.ellipsis)),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          Icon(Icons.location_on, size: 18, color: primaryColor),
          const SizedBox(width: 8),
          Expanded(child: Text(dropAddress.isEmpty ? 'Move the map to choose your drop-off' : dropAddress, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700))),
        ]),
        if (dropAddress.isNotEmpty && !busy)
          Align(alignment: Alignment.centerLeft, child: TextButton.icon(key: const ValueKey('name-this-place'), onPressed: _nameThisPlace, icon: const Icon(Icons.edit_location_alt_outlined, size: 18), label: const Text('Name this place'))),
        if (maxAdditionalStops > 0) ...[
          const SizedBox(height: 10),
          for (var i = 0; i < additionalStops.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(children: [
                Icon(Icons.more_vert, color: primaryColor, size: 18),
                const SizedBox(width: 8),
                Expanded(child: Text('Stop ${i + 1}: ${additionalStops[i]['address']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600))),
                IconButton(tooltip: 'Move stop up', onPressed: busy || i == 0 ? null : () => setState(() { final x = additionalStops.removeAt(i); additionalStops.insert(i - 1, x); }), icon: const Icon(Icons.arrow_upward, size: 18)),
                IconButton(tooltip: 'Move stop down', onPressed: busy || i == additionalStops.length - 1 ? null : () => setState(() { final x = additionalStops.removeAt(i); additionalStops.insert(i + 1, x); }), icon: const Icon(Icons.arrow_downward, size: 18)),
                IconButton(tooltip: 'Remove stop', onPressed: busy ? null : () => setState(() => additionalStops.removeAt(i)), icon: const Icon(Icons.close, size: 18)),
              ]),
            ),
          if (additionalStops.length < maxAdditionalStops)
            Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: busy ? null : () => _openRouteScreen(addingStop: true), icon: const Icon(Icons.add_location_alt_outlined), label: Text('Add stop (${additionalStops.length}/$maxAdditionalStops)'))),
        ],
        const SizedBox(height: 14),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: primaryColor, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(vertical: 14)),
            onPressed: busy ? null : _confirmDropoff,
            child: busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Text('Confirm drop-off', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          ),
        ),
      ])));

  Widget _chooseSheet() {
    final types = _l(quote['ride_types']).map(_m).toList();
    final options = _l(quote['options']).map(_m).toList();
    final t = _type;
    final methods = _l(t['payment_methods']).map((e) => e.toString()).toList();
    final unit = quote['distance_unit']?.toString() ?? 'km';
    return _sheet(ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.62),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          '${_d(quote['distance']).toStringAsFixed(1)} $unit · about ${_d(quote['duration_minutes']).round()} min'
          '${t['pickup_eta_minutes'] != null ? ' · arrive about ${dropClock(DateTime.now().add(Duration(minutes: (t['pickup_eta_minutes'] as num).round() + _d(quote['duration_minutes']).round())))}' : ''}',
          style: TextStyle(color: DropTheme.muted),
        ),
        const SizedBox(height: 4),
        DropStopsEditor(
          stops: additionalStops,
          max: maxAdditionalStops,
          busy: busy,
          onAdd: () => _openRouteScreen(addingStop: true),
          onRemove: (i) { setState(() => additionalStops.removeAt(i)); _confirmDropoff(); },
          onMove: (a, b) { setState(() { final x = additionalStops.removeAt(a); additionalStops.insert(b, x); }); _confirmDropoff(); },
        ),
        const SizedBox(height: 4),
        Flexible(
          child: ListView(shrinkWrap: true, children: [
            for (final x in types) _typeTile(x),
            if (options.isNotEmpty) ...[
              const SizedBox(height: 6),
              Wrap(spacing: 8, children: [
                for (final o in options)
                  FilterChip(
                    label: Text('${o['name']}  +${_money(o['price'], quote['currency'])}'),
                    selected: extras.contains((o['id'] as num).toInt()),
                    onSelected: (v) => setState(() => v ? extras.add((o['id'] as num).toInt()) : extras.remove((o['id'] as num).toInt())),
                  ),
              ]),
            ],
            const SizedBox(height: 6),
            Wrap(spacing: 8, children: [
              for (final m in methods)
                ChoiceChip(label: Text(m == 'cash' ? 'Cash' : (m == 'wallet' ? 'Wallet' : (m == 'card' ? 'Card' : m))), selected: payment == m, onSelected: (_) => setState(() => payment = m)),
            ]),
          ]),
        ),
        const SizedBox(height: 8),
        // Pinned here, not inside the scrolling list above, so it is always on screen without scrolling.
        DropScheduleRow(scheduledFor: scheduledFor, onNow: _rideNow, onPick: _chooseSchedule),
        const SizedBox(height: 10),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: primaryColor, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(vertical: 14)),
            onPressed: (busy || t.isEmpty) ? null : _requestRide,
            child: busy
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : Text(t.isEmpty ? 'Choose a ride' : '${scheduledFor == null ? 'Request' : 'Schedule'} ${t['name']} · ${_money(_total, quote['currency'])}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          ),
        ),
        if (_bidAllowed) ...[
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              key: const Key('offer_my_fare'),
              style: OutlinedButton.styleFrom(foregroundColor: primaryColor, side: BorderSide(color: primaryColor), padding: const EdgeInsets.symmetric(vertical: 12)),
              onPressed: busy ? null : _offerFare,
              icon: const Icon(Icons.price_change_outlined),
              label: const Text('Offer my fare', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            ),
          ),
          Padding(padding: EdgeInsets.only(top: 4), child: Center(child: Text('Name your own price. Drivers can accept or counter.', style: TextStyle(fontSize: 12, color: DropTheme.muted)))),
        ],
      ]),
    ));
  }

  Widget _typeTile(Map<String, dynamic> x) {
    final id = (x['id'] as num).toInt();
    final selected = id == selectedType;
    final nearby = (x['drivers_nearby'] as num?)?.toInt() ?? 0;
    final eta = x['pickup_eta_minutes'];
    return GestureDetector(
      onTap: () => setState(() => _pickType(x)),
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: selected ? primaryColor : DropTheme.border, width: selected ? 2 : 1),
          color: selected ? primaryColor.withValues(alpha: 0.06) : Colors.white,
        ),
        child: Row(children: [
          Icon(Icons.local_taxi, color: selected ? primaryColor : DropTheme.muted),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${x['name']}  ·  ${x['capacity'] ?? ''} seats', style: const TextStyle(fontWeight: FontWeight.w800)),
              Text(nearby > 0 ? (eta == null ? '$nearby nearby' : 'Driver ~$eta min away · $nearby nearby') : 'No drivers nearby right now', style: TextStyle(color: nearby > 0 ? DropTheme.muted : Colors.orange.shade800, fontSize: 12)),
            ]),
          ),
          Text(_money(x['fare'], quote['currency']), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        ]),
      ),
    );
  }

  Widget _tripSheet() {
    final r = ride ?? {};
    final status = r['status']?.toString() ?? 'searching';
    final tripStops = _l(r['stops']).map(_m).toList()..sort((a, b) => (_d(a['sequence'])).compareTo(_d(b['sequence'])));
    final nextStopIndex = tripStops.indexWhere((stop) => stop['status'] != 'completed');
    final activeTimelineStop = status != 'in_progress' ? 0 : (nextStopIndex < 0 ? tripStops.length + 1 : nextStopIndex + 1);
    final driver = _m(r['driver']);
    final v = _m(driver['vehicle']);
    String title;
    String sub = '';
    switch (status) {
      case 'accepted':
        title = 'Your driver is on the way';
        break;
      case 'arrived':
        title = 'Your driver has arrived';
        sub = 'Meet them at the pickup point.';
        break;
      case 'in_progress':
        title = 'On your way';
        sub = 'Heading to ${_m(r['dropoff'])['address'] ?? 'your drop-off'}.';
        break;
      default:
        title = 'Finding you a driver…';
        sub = 'This usually takes a minute. We will keep looking until the request expires.';
    }
    final vehicle = [v['colour'], v['make'], v['model']].where((e) => e != null && e.toString().isNotEmpty).join(' ');
    return _sheet(Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        if (status == 'searching') const Padding(padding: EdgeInsets.only(right: 12), child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))),
        Expanded(child: Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
        Text(_money(r['fare'], r['currency']), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
      ]),
      if (sub.isNotEmpty) Padding(padding: EdgeInsets.only(top: 4), child: Text(sub, style: TextStyle(color: DropTheme.muted))),
      if (status == 'searching') ...[
        if (DropViewingCard.fromRide(r['viewers']) case final card?) Padding(padding: const EdgeInsets.only(top: 12), child: card),
      ],
      if (r['airport'] is Map) Padding(padding: const EdgeInsets.only(top: 10), child: DropAirportBanner(airport: _m(r['airport']))),
      DropStopTimeline(pickup: (_m(r['pickup'])['address'] ?? '').toString(), dropoff: (_m(r['dropoff'])['address'] ?? '').toString(), stops: tripStops, activeStop: activeTimelineStop),
      if (r['eta'] is Map) ...[
        const SizedBox(height: 10),
        DropEtaStrip(eta: _m(r['eta'])),
      ],
      if (r['pickup_code'] is Map && (r['pickup_code'] as Map)['code'] != null) ...[
        const SizedBox(height: 12),
        DropPickupCodeCard(code: '${(r['pickup_code'] as Map)['code']}'),
      ],
      if (r['courier'] is Map && (r['courier'] as Map)['delivery_pin'] != null) ...[
        const SizedBox(height: 12),
        DropDeliveryPinCard(pin: '${(r['courier'] as Map)['delivery_pin']}', recipientName: (r['courier'] as Map)['recipient_name']?.toString()),
      ],
      if (driver.isNotEmpty) ...[
        const SizedBox(height: 12),
        Row(children: [
          CircleAvatar(
            backgroundColor: primaryColor.withValues(alpha: 0.12),
            backgroundImage: (driver['profile_image'] ?? '').toString().isEmpty ? null : NetworkImage(driver['profile_image'].toString()),
            child: (driver['profile_image'] ?? '').toString().isEmpty ? Icon(Icons.person, color: primaryColor) : null,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(driver['name']?.toString() ?? 'Your driver', style: const TextStyle(fontWeight: FontWeight.w800)),
              Text('$vehicle${v['plate'] != null ? '  ·  ${v['plate']}' : ''}', style: TextStyle(color: DropTheme.muted)),
            ]),
          ),
          if (['accepted', 'arrived', 'in_progress'].contains(status))
            DropCallButton(rideId: (r['id'] as num).toInt(), peerName: driver['name']?.toString() ?? 'your driver', compact: true),
        ]),
      ],
      if (driver.isNotEmpty && ['accepted', 'arrived', 'in_progress'].contains(status))
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Badge(
            isLabelVisible: ((r['chat_unread'] as num?) ?? 0) > 0,
            label: Text('${r['chat_unread']}'),
            child: OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DropChatScreen(rideId: (r['id'] as num).toInt(), peerNameHint: driver['name']?.toString()))),
              icon: const Icon(Icons.chat_bubble_outline, size: 18),
              label: const Text('Message your driver'),
              style: OutlinedButton.styleFrom(foregroundColor: primaryColor, side: BorderSide(color: primaryColor), minimumSize: const Size.fromHeight(44)),
            ),
          ),
        ),
      if (driver.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: OutlinedButton.icon(
            onPressed: _share,
            icon: const Icon(Icons.share_outlined, size: 18),
            label: const Text('Share trip for safety'),
            style: OutlinedButton.styleFrom(foregroundColor: primaryColor, side: BorderSide(color: primaryColor), minimumSize: const Size.fromHeight(44)),
          ),
        ),
      if (driver.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: OutlinedButton.icon(
            onPressed: () => showDropSos(context, rideId: (r['id'] as num?)?.toInt()),
            icon: const Icon(Icons.sos, size: 18),
            label: const Text('SOS \u2013 I need help'),
            style: OutlinedButton.styleFrom(foregroundColor: Colors.red, side: const BorderSide(color: Colors.red), minimumSize: const Size.fromHeight(44)),
          ),
        ),
      if (r['payment_method'] != 'wallet')
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: OutlinedButton.icon(
            onPressed: _payLink,
            icon: const Icon(Icons.request_quote_outlined, size: 18),
            label: const Text('Let someone pay for this ride'),
            style: OutlinedButton.styleFrom(foregroundColor: primaryColor, side: BorderSide(color: primaryColor), minimumSize: const Size.fromHeight(44)),
          ),
        ),
      const SizedBox(height: 10),
      Row(children: [
        const Icon(Icons.payments_outlined, size: 18),
        const SizedBox(width: 6),
        Text(r['payment_method'] == 'wallet' ? 'Paying from wallet' : 'Paying cash to the driver', style: TextStyle(color: DropTheme.muted)),
        const Spacer(),
        if (status != 'in_progress') TextButton(onPressed: busy ? null : _cancel, child: const Text('Cancel ride', style: TextStyle(color: Colors.red))),
      ]),
    ]));
  }

  Widget _doneSheet() {
    final f = finished ?? {};
    final status = f['status']?.toString();
    final done = status == 'completed';
    final expired = status == 'expired';
    final title = done ? 'You have arrived' : (expired ? 'No driver found' : 'Ride cancelled');
    final sub = done
        ? (f['paid_with'] == 'wallet' ? 'Paid from your wallet.' : 'Pay the driver in cash.')
        : (expired ? 'No driver accepted in time. Please try again.' : (_d(f['cancellation_fee']) > 0 ? 'A cancellation fee of ${_money(f['cancellation_fee'], f['currency'])} was charged.' : 'No charge was made.'));
    return _sheet(Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Icon(done ? Icons.check_circle : Icons.info_outline, color: done ? Colors.green : Colors.orange.shade800),
        const SizedBox(width: 10),
        Expanded(child: Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
        if (done) Text(_money(f['fare'], f['currency']), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
      ]),
      const SizedBox(height: 6),
      if (done && _m(f['cash'])['state'] != null && _m(f['cash'])['state'] != 'not_cash')
        DropCashPaidCard(collected: _cashCollected, amountText: _money(f['cash_due'] ?? f['fare'], f['currency']))
      else
        Text(sub, style: TextStyle(color: DropTheme.muted)),
      if (done) ...[
        const SizedBox(height: 6),
        Text('${_m(f['pickup'])['address'] ?? ''}  →  ${_m(f['dropoff'])['address'] ?? ''}', style: TextStyle(color: DropTheme.muted, fontSize: 12)),
        for (final stop in _l(f['stops']).map(_m))
          Padding(padding: EdgeInsets.only(top: 4), child: Text('Stop ${stop['sequence']}: ${stop['address'] ?? 'Additional stop'}', style: TextStyle(color: DropTheme.muted, fontSize: 12))),
      ],
      if (done && f['id'] != null) ...[
        const SizedBox(height: 12),
        Text(_rated ? 'Thanks for rating your driver!' : 'How was your driver?', style: const TextStyle(fontWeight: FontWeight.w700)),
        Row(
          mainAxisAlignment: MainAxisAlignment.start,
          children: [
            for (var i = 1; i <= 5; i++)
              IconButton(
                visualDensity: VisualDensity.compact,
                onPressed: _rated ? null : () => _rate(i),
                icon: Icon(i <= _stars ? Icons.star_rounded : Icons.star_outline_rounded, color: Colors.amber.shade700, size: 32),
              ),
          ],
        ),
      ],
      const SizedBox(height: 14),
      SizedBox(
        width: double.infinity,
        child: ElevatedButton(
          style: ElevatedButton.styleFrom(backgroundColor: primaryColor, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: _newRide,
          child: Text(done ? 'Done' : 'Book another ride', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        ),
      ),
    ]));
  }
}
