import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart' show Ticker;
import 'package:flutter_map/flutter_map.dart' as fm;
import 'package:google_maps_flutter/google_maps_flutter.dart' as g;
import 'package:latlong2/latlong.dart' as ll;
import 'package:maplibre_gl/maplibre_gl.dart' as ml;
import 'package:mapbox_maps_flutter/mapbox_maps_flutter.dart' as mb;

import 'MapTheme.dart';
import 'MarkerGlide.dart';
import 'VehicleIcons.dart';
import '../drop/design/drop_theme.dart';

class DropMarker {
  final String id;
  final ll.LatLng point;
  final String title;
  final Color color;
  final String? iconKey;
  final double heading;

  /// A moving vehicle: on Google and OSM maps it glides between GPS fixes instead of jumping.
  final bool glide;
  const DropMarker({required this.id, required this.point, this.title = '', this.color = Colors.red, this.iconKey, this.heading = 0, this.glide = false});
}

/// A soft ring on the map, e.g. the area drivers are searched in. Radius is in metres.
class DropRing {
  final ll.LatLng center;
  final double meters;
  const DropRing(this.center, this.meters);

  /// The ring as a closed polygon, for renderers that only draw shapes.
  List<ll.LatLng> points([int n = 72]) {
    const earth = 6378137.0;
    final lat = center.latitude * math.pi / 180;
    final d = meters / earth;
    return [
      for (var i = 0; i <= n; i++)
        ll.LatLng(
          center.latitude + (d * math.cos(2 * math.pi * i / n)) * 180 / math.pi,
          center.longitude + (d * math.sin(2 * math.pi * i / n) / math.cos(lat)) * 180 / math.pi,
        ),
    ];
  }

  @override
  bool operator ==(Object other) => other is DropRing && other.center == center && other.meters == meters;

  @override
  int get hashCode => Object.hash(center, meters);
}

class DropMapController {
  _DropMapState? _state;
  void animateTo(ll.LatLng point, {double zoom = 17}) => _state?._animateTo(point, zoom);
  void followDriver(ll.LatLng point, {double zoom = 17.5, double bearing = 0, double pitch = 55}) => _state?._followDriver(point, zoom, bearing, pitch);
  void fitPoints(List<ll.LatLng> points) => _state?._fit(points);
}

/// Shared map renderer for Passenger and Driver modes: Google, MapLibre/OSM, or Mapbox.
class DropMap extends StatefulWidget {
  final String provider;
  final String tileUrl;
  final String attribution;
  final String styleUrl;
  final String mapboxStyleUri;
  final String darkStyleUrl;
  final String mapboxDarkStyleUri;
  final bool showRegionBorders;
  final List<List<ll.LatLng>> regionBoundaries;

  /// Optional soft ring (Mapbox, Google and OpenStreetMap maps).
  final DropRing? ring;
  final ll.LatLng initialCenter;
  final double initialZoom;
  final List<DropMarker> markers;
  final List<ll.LatLng> routePoints;
  final bool showMyLocation;
  final void Function(ll.LatLng center)? onMove;
  final void Function(ll.LatLng center)? onIdle;
  final DropMapController? controller;

  /// Space (below the status bar) kept clear for the screen's own top bars before the compass starts.
  /// The compass sits at the top-right under this line, away from attribution, zoom and location buttons.
  final double topInset;

  /// Space at the bottom that attribution / logo / Google's controls must stay above (e.g. a bottom sheet's height).
  final double bottomInset;

  const DropMap({
    Key? key,
    required this.provider,
    required this.tileUrl,
    required this.initialCenter,
    this.attribution = '© OpenStreetMap contributors',
    this.styleUrl = 'https://tiles.openfreemap.org/styles/liberty',
    this.mapboxStyleUri = 'mapbox://styles/mapbox/streets-v12',
    this.darkStyleUrl = '',
    this.mapboxDarkStyleUri = '',
    this.showRegionBorders = false,
    this.regionBoundaries = const [],
    this.ring,
    this.initialZoom = 17,
    this.markers = const [],
    this.routePoints = const [],
    this.showMyLocation = false,
    this.onMove,
    this.onIdle,
    this.controller,
    this.topInset = 88,
    this.bottomInset = 0,
  }) : super(key: key);

  @override
  State<DropMap> createState() => _DropMapState();
}

class _DropMapState extends State<DropMap> with SingleTickerProviderStateMixin {
  g.GoogleMapController? _google;
  ml.MapLibreMapController? _mapLibre;
  bool _mapLibreReady = false;
  bool _mapLibreStyleReady = false;
  mb.MapboxMap? _mapbox;
  mb.PointAnnotationManager? _mbPoints;
  mb.CircleAnnotationManager? _mbCircles;
  mb.PolylineAnnotationManager? _mbLines;
  mb.PolygonAnnotationManager? _mbPolygons;
  bool _mapboxStyleReady = false;
  // Mapbox annotations are created once and then moved, never deleted and recreated, so nothing blinks.
  final Map<String, mb.PointAnnotation> _mbPointById = {};
  final Map<String, mb.CircleAnnotation> _mbCircleById = {};
  final Map<String, String> _mbMarkerSig = {};
  mb.PolylineAnnotation? _mbLine;
  String _mbLineSig = '';
  String _mbRegionSig = '';
  mb.PolygonAnnotation? _mbRing;
  String _mbRingSig = '';
  int _mbGen = 0; // bumped when annotations are dropped, so a pass that was running keeps nothing from the old style
  bool _mbSyncing = false;
  bool _mbDirty = false;
  bool _mapboxFailed = false;
  String? _mapboxFailureReason;
  final fm.MapController _osm = fm.MapController();
  bool _osmReady = false;
  Timer? _idle;
  final Map<String, Uint8List> _icons = {};
  // Google descriptors are built once per picture, never per rebuild, so markers do not flicker.
  final Map<String, g.BitmapDescriptor> _gIcons = {};
  final Map<String, MarkerGlide> _glides = {};
  Ticker? _ticker;
  List<ll.LatLng>? _gLineSource;
  Set<g.Polyline> _gLines = const {};
  final Set<String> _mlImages = {};
  late ll.LatLng _center;

  bool get _isGoogle => widget.provider == 'google';
  bool get _isMapLibre => widget.provider == 'maplibre';

  @override
  void initState() {
    super.initState();
    _center = widget.initialCenter;
    widget.controller?._state = this;
    _ensureIcons();
    _syncGlides();
  }

  /// Gliding is drawn declaratively, so only the providers that redraw from widget state use it.
  bool get _glideProvider => !_isMapLibre;

  void _syncGlides() {
    final now = DateTime.now();
    final ids = <String>{};
    var moving = false;
    for (final m in widget.markers) {
      if (!m.glide) continue;
      ids.add(m.id);
      final glide = _glides.putIfAbsent(m.id, MarkerGlide.new);
      glide.update(m.point, m.heading, now: now);
      if (glide.isGliding(now)) moving = true;
    }
    _glides.removeWhere((id, _) => !ids.contains(id));
    if (moving && _glideProvider) {
      final ticker = _ticker ??= createTicker(_onGlideTick);
      if (!ticker.isActive) ticker.start();
    }
  }

  void _onGlideTick(Duration _) {
    final now = DateTime.now();
    if (!_glides.values.any((glide) => glide.isGliding(now))) _ticker?.stop();
    if (widget.provider == 'mapbox') {
      _syncMapboxAnnotations(); // moves the existing marker; nothing is rebuilt
    } else if (mounted) {
      setState(() {});
    }
  }

  GlidePose _poseOf(DropMarker m) {
    final glide = _glides[m.id];
    if (!m.glide || !_glideProvider || glide == null) return GlidePose(m.point, m.heading);
    return glide.at(DateTime.now());
  }

  g.BitmapDescriptor? _gIcon(String? key) {
    final bytes = key == null ? null : _icons[key];
    if (key == null || bytes == null) return null;
    return _gIcons.putIfAbsent(key, () => g.BitmapDescriptor.bytes(bytes, width: VehicleIcons.logical));
  }

  void _ensureIcons() {
    for (final m in widget.markers) {
      final key = m.iconKey;
      if (key == null || _icons.containsKey(key)) continue;
      VehicleIcons.load(key).then((bytes) {
        if (bytes == null || !mounted) return;
        setState(() => _icons[key] = bytes);
        if (_isMapLibre && _mapLibreStyleReady) _syncMapLibreMarkers();
        if (widget.provider == 'mapbox' && _mapboxStyleReady) _syncMapboxAnnotations();
      });
    }
  }

  @override
  void didUpdateWidget(DropMap old) {
    super.didUpdateWidget(old);
    widget.controller?._state = this;
    _ensureIcons();
    _syncGlides();
    if (_isMapLibre && _mapLibreStyleReady && (old.markers != widget.markers || old.routePoints != widget.routePoints)) _syncMapLibreMarkers();
    if (widget.provider == 'mapbox' && _mapboxStyleReady &&
        (old.markers != widget.markers || old.routePoints != widget.routePoints || old.regionBoundaries != widget.regionBoundaries || old.showRegionBorders != widget.showRegionBorders || old.ring != widget.ring)) {
      _syncMapboxAnnotations();
    }
    if (old.provider != widget.provider) {
      _mapboxFailed = false;
      _mapboxFailureReason = null;
      _mapboxStyleReady = false;
      _mbForget();
    }
  }

  @override
  void dispose() {
    _idle?.cancel();
    _ticker?.dispose();
    if (widget.controller?._state == this) widget.controller?._state = null;
    super.dispose();
  }

  void _animateTo(ll.LatLng p, double zoom) {
    try {
      if (_isGoogle) {
        _google?.animateCamera(g.CameraUpdate.newLatLngZoom(g.LatLng(p.latitude, p.longitude), zoom));
      } else if (_isMapLibre && _mapLibreReady) {
        _mapLibre?.animateCamera(ml.CameraUpdate.newLatLngZoom(ml.LatLng(p.latitude, p.longitude), zoom));
      } else if (widget.provider == 'mapbox' && _mapboxFailed && _mapLibreReady) {
        _mapLibre?.animateCamera(ml.CameraUpdate.newLatLngZoom(ml.LatLng(p.latitude, p.longitude), zoom));
      } else if (widget.provider == 'mapbox' && !_mapboxFailed && _mapbox != null) {
        _mapbox!.flyTo(mb.CameraOptions(center: mb.Point(coordinates: mb.Position(p.longitude, p.latitude)), zoom: zoom), mb.MapAnimationOptions(duration: 650, startDelay: 0));
      } else if (_osmReady) {
        _osm.move(p, zoom);
      }
    } catch (_) {}
  }

  void _followDriver(ll.LatLng point, double zoom, double bearing, double pitch) {
    try {
      if (_isGoogle) {
        _google?.animateCamera(g.CameraUpdate.newCameraPosition(g.CameraPosition(target: g.LatLng(point.latitude, point.longitude), zoom: zoom, bearing: bearing, tilt: pitch)));
      } else if (_isMapLibre && _mapLibreReady) {
        _mapLibre?.animateCamera(ml.CameraUpdate.newCameraPosition(ml.CameraPosition(target: ml.LatLng(point.latitude, point.longitude), zoom: zoom, bearing: bearing, tilt: pitch)));
      } else if (widget.provider == 'mapbox' && _mapboxFailed && _mapLibreReady) {
        _mapLibre?.animateCamera(ml.CameraUpdate.newCameraPosition(ml.CameraPosition(target: ml.LatLng(point.latitude, point.longitude), zoom: zoom, bearing: bearing, tilt: pitch)));
      } else if (widget.provider == 'mapbox' && !_mapboxFailed && _mapbox != null) {
        _mapbox!.flyTo(mb.CameraOptions(center: mb.Point(coordinates: mb.Position(point.longitude, point.latitude)), zoom: zoom, bearing: bearing, pitch: pitch), mb.MapAnimationOptions(duration: 700, startDelay: 0));
      } else if (_osmReady) {
        _osm.move(point, zoom);
      }
    } catch (_) {}
  }

  void _fit(List<ll.LatLng> points) {
    if (points.isEmpty) return;
    final south = points.map((p) => p.latitude).reduce((a, b) => a < b ? a : b);
    final north = points.map((p) => p.latitude).reduce((a, b) => a > b ? a : b);
    final west = points.map((p) => p.longitude).reduce((a, b) => a < b ? a : b);
    final east = points.map((p) => p.longitude).reduce((a, b) => a > b ? a : b);
    if (south == north && west == east) { _animateTo(points.first, 17); return; }
    final center = ll.LatLng((south + north) / 2, (west + east) / 2);
    final span = math.max((north - south).abs(), (east - west).abs());
    final zoom = span <= 0.01 ? 14.0 : span <= 0.05 ? 12.0 : span <= 0.2 ? 10.0 : 8.0;
    try {
      if (_isGoogle) {
        _google?.animateCamera(g.CameraUpdate.newLatLngBounds(g.LatLngBounds(southwest: g.LatLng(south, west), northeast: g.LatLng(north, east)), 80));
      } else if (_isMapLibre && _mapLibreReady) {
        _mapLibre?.animateCamera(ml.CameraUpdate.newLatLngZoom(ml.LatLng(center.latitude, center.longitude), zoom));
      } else if (widget.provider == 'mapbox' && _mapboxFailed && _mapLibreReady) {
        _mapLibre?.animateCamera(ml.CameraUpdate.newLatLngZoom(ml.LatLng(center.latitude, center.longitude), zoom));
      } else if (widget.provider == 'mapbox' && !_mapboxFailed && _mapbox != null) {
        _mapbox!.flyTo(mb.CameraOptions(center: mb.Point(coordinates: mb.Position(center.longitude, center.latitude)), zoom: zoom), mb.MapAnimationOptions(duration: 650, startDelay: 0));
      } else if (_osmReady) {
        _osm.fitCamera(fm.CameraFit.bounds(bounds: fm.LatLngBounds(ll.LatLng(south, west), ll.LatLng(north, east)), padding: const EdgeInsets.all(80)));
      }
    } catch (_) {}
  }

  void _moved(ll.LatLng c) {
    _center = c;
    widget.onMove?.call(c);
    _idle?.cancel();
    if (!_isGoogle && !_isMapLibre && (widget.provider != 'mapbox' || _mapboxFailed)) _idle = Timer(const Duration(milliseconds: 450), () => widget.onIdle?.call(_center));
  }

  bool get _dark => DropTheme.isDark;

  /// Light/dark map style. Only the default style of each provider is swapped; a custom style chosen in Admin is respected.
  String get _mapboxStyle => MapTheme.mapbox(dark: _dark, lightUri: widget.mapboxStyleUri, darkUri: widget.mapboxDarkStyleUri);
  String get _libreStyle => MapTheme.maplibre(dark: _dark, lightUrl: widget.styleUrl, darkUrl: widget.darkStyleUrl);

  /// Style the MapLibre view was created with. Later changes go through setStyle so the camera is never reset.
  late final String _libreInitialStyle = _libreStyle;
  String? _libreAppliedStyle;

  void _syncLibreStyle() {
    final ctl = _mapLibre;
    final want = _libreStyle;
    if (ctl == null || !_mapLibreReady) return;
    _libreAppliedStyle ??= _libreInitialStyle;
    if (_libreAppliedStyle == want) return;
    _libreAppliedStyle = want;
    _mapLibreStyleReady = false;
    _mlImages.clear();
    try { ctl.setStyle(want); } catch (_) {}
  }

  double _top(BuildContext c) => MediaQuery.paddingOf(c).top + widget.topInset;
  double _bottom(BuildContext c) => MediaQuery.paddingOf(c).bottom + widget.bottomInset + 8;

  /// The Mapbox Standard style has switches for business, place and road labels. Turn them on explicitly so the
  /// map shows the same names Mapbox's own map does. Other styles ignore this.
  Future<void> _showStandardLabels() async {
    final map = _mapbox;
    if (map == null || !widget.mapboxStyleUri.contains('/standard')) return;
    try {
      for (final key in const ['showPointOfInterestLabels', 'showPlaceLabels', 'showRoadLabels']) {
        await map.style.setStyleImportConfigProperty('basemap', key, true);
      }
    } catch (_) {
      // Labels are a nicety; never fail the map over them.
    }
  }

  Future<void> _applyMapboxOrnaments() async {
    final map = _mapbox;
    if (map == null || !mounted) return;
    final top = _top(context), bottom = _bottom(context);
    try {
      await map.compass.updateSettings(mb.CompassSettings(position: mb.OrnamentPosition.TOP_RIGHT, marginTop: top, marginRight: 12, marginLeft: 0, marginBottom: 0));
      await map.scaleBar.updateSettings(mb.ScaleBarSettings(enabled: false));
      await map.logo.updateSettings(mb.LogoSettings(position: mb.OrnamentPosition.BOTTOM_LEFT, marginBottom: bottom, marginLeft: 8));
      await map.attribution.updateSettings(mb.AttributionSettings(position: mb.OrnamentPosition.BOTTOM_LEFT, marginBottom: bottom, marginLeft: 92));
    } catch (_) {
      // Ornament placement is cosmetic; never fail the map over it.
    }
  }

  String? _lastMapboxStyle;

  void _syncMapboxStyle() {
    final want = _mapboxStyle;
    final map = _mapbox;
    if (map == null || _lastMapboxStyle == null || _lastMapboxStyle == want) return;
    _lastMapboxStyle = want;
    _mapboxStyleReady = false;
    // Style reload drops annotation layers; they are recreated in onStyleLoaded.
    map.style.setStyleURI(want).catchError((_) {});
  }

  Future<void> _recreateMapboxAnnotations() async {
    _mbForget(); // the reloaded style dropped every annotation
    final map = _mapbox;
    if (map == null) return;
    try {
      _mbPolygons = await map.annotations.createPolygonAnnotationManager();
      _mbLines = await map.annotations.createPolylineAnnotationManager();
      _mbCircles = await map.annotations.createCircleAnnotationManager();
      _mbPoints = await map.annotations.createPointAnnotationManager();
    } catch (_) {}
    await _syncMapboxAnnotations();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // Re-place ornaments when safe-area / sheet insets change, and restyle when Light/Dark flips.
    _applyMapboxOrnaments();
    _syncMapboxStyle();
    _syncLibreStyle();
  }

  @override
  Widget build(BuildContext context) {
    _syncMapboxStyle();
    _syncLibreStyle();
    if (_isGoogle) return _googleMap();
    if (_isMapLibre) return _mapLibreMap();
    if (widget.provider == 'mapbox') {
      if (_mapboxFailed) return Stack(children: [_mapLibreMap(), Positioned(left: 8, right: 8, bottom: 8, child: Material(color: Colors.black87, borderRadius: const BorderRadius.all(Radius.circular(8)), child: Padding(padding: const EdgeInsets.all(8), child: Text('Mapbox is unavailable. Showing OpenStreetMap instead. ${_mapboxFailureReason ?? ''}', style: const TextStyle(color: Colors.white, fontSize: 12)))))]);
      return _mapboxMap();
    }
    return _osmMap();
  }

  Future<void> _onMapboxCreated(mb.MapboxMap map) async {
    _mapbox = map;
    _lastMapboxStyle = _mapboxStyle;
    _mbForget();
    try {
      await _applyMapboxOrnaments();
      // Set the starting camera once. Supplying a new CameraViewportState on every
      // Flutter rebuild can re-assert the initial camera and fight user gestures.
      await map.setCamera(mb.CameraOptions(
        center: mb.Point(coordinates: mb.Position(widget.initialCenter.longitude, widget.initialCenter.latitude)),
        zoom: widget.initialZoom,
      ));
      _mbPolygons = await map.annotations.createPolygonAnnotationManager();
      _mbLines = await map.annotations.createPolylineAnnotationManager();
      _mbCircles = await map.annotations.createCircleAnnotationManager();
      _mbPoints = await map.annotations.createPointAnnotationManager();
      if (_mapboxStyleReady) await _syncMapboxAnnotations();
    } catch (e) {
      if (mounted) setState(() { _mapboxFailed = true; _mapboxFailureReason = 'Mapbox initialization failed: $e'; });
    }
  }

  void _mbForget() {
    _mbGen++;
    _mbPointById.clear();
    _mbCircleById.clear();
    _mbMarkerSig.clear();
    _mbLine = null;
    _mbLineSig = '';
    _mbRegionSig = '';
    _mbRing = null;
    _mbRingSig = '';
  }

  /// One pass at a time. A call that arrives while a pass is running asks for one more pass, so passes never overlap.
  Future<void> _syncMapboxAnnotations() async {
    if (_mbSyncing) {
      _mbDirty = true;
      return;
    }
    _mbSyncing = true;
    try {
      do {
        _mbDirty = false;
        await _applyMapboxAnnotations();
      } while (_mbDirty && mounted);
    } finally {
      _mbSyncing = false;
    }
  }

  String _lineSig(List<ll.LatLng> pts) {
    if (pts.length < 2) return '';
    final mid = pts[pts.length ~/ 2];
    return '${pts.length}|${pts.first.latitude},${pts.first.longitude}|${mid.latitude},${mid.longitude}|${pts.last.latitude},${pts.last.longitude}';
  }

  Future<void> _applyMapboxAnnotations() async {
    final map = _mapbox;
    final gen = _mbGen;
    final points = _mbPoints, circles = _mbCircles, lines = _mbLines, polygons = _mbPolygons;
    if (!_mapboxStyleReady || map == null || points == null || circles == null || lines == null || polygons == null) return;
    try {
      // Region borders: only when they change.
      final regionSig = widget.showRegionBorders ? widget.regionBoundaries.map((r) => '${r.length}:${r.isEmpty ? '' : '${r.first.latitude},${r.first.longitude}'}').join(';') : '';
      if (regionSig != _mbRegionSig) {
        _mbRegionSig = regionSig;
        await polygons.deleteAll();
        _mbRing = null; // deleteAll took the ring with it
        _mbRingSig = '';
        if (widget.showRegionBorders) {
          for (final ring in widget.regionBoundaries) {
            if (ring.length < 4) continue;
            final coordinates = ring.map((p) => mb.Position(p.longitude, p.latitude)).toList();
            if (coordinates.first.lng != coordinates.last.lng || coordinates.first.lat != coordinates.last.lat) coordinates.add(coordinates.first);
            await polygons.create(mb.PolygonAnnotationOptions(
              geometry: mb.Polygon(coordinates: [coordinates]),
              fillColor: const Color(0xFF1769AA).toARGB32(),
              fillOpacity: 0.08,
              fillOutlineColor: const Color(0xFF1769AA).toARGB32(),
            ));
          }
        }
      }

      // Soft ring (the search area): one polygon, redrawn only when it moves or changes size.
      final r = widget.ring;
      final ringSig = r == null ? '' : '${r.center.latitude.toStringAsFixed(5)},${r.center.longitude.toStringAsFixed(5)},${r.meters.round()}';
      if (ringSig != _mbRingSig) {
        _mbRingSig = ringSig;
        final old = _mbRing;
        _mbRing = null;
        if (old != null) await polygons.delete(old);
        if (r != null) {
          final created = await polygons.create(mb.PolygonAnnotationOptions(
            geometry: mb.Polygon(coordinates: [r.points().map((p) => mb.Position(p.longitude, p.latitude)).toList()]),
            fillColor: const Color(0xFFE8470F).toARGB32(),
            fillOpacity: 0.10,
            fillOutlineColor: const Color(0xFFE8470F).toARGB32(),
          ));
          if (gen != _mbGen) return;
          _mbRing = created;
        }
      }

      // Route line: one annotation, redrawn only when the route itself changes.
      final lineSig = _lineSig(widget.routePoints);
      if (lineSig != _mbLineSig) {
        _mbLineSig = lineSig;
        if (lineSig.isEmpty) {
          if (_mbLine != null) await lines.delete(_mbLine!);
          _mbLine = null;
        } else {
          final geometry = mb.LineString(coordinates: widget.routePoints.map((p) => mb.Position(p.longitude, p.latitude)).toList());
          final line = _mbLine;
          if (line == null) {
            final created = await lines.create(mb.PolylineAnnotationOptions(
              geometry: geometry,
              lineColor: const Color(0xFF1A73E8).toARGB32(),
              lineWidth: 5,
              lineOpacity: 0.9,
              lineJoin: mb.LineJoin.ROUND,
            ));
            if (gen != _mbGen) return;
            _mbLine = created;
          } else {
            line.geometry = geometry;
            await lines.update(line);
          }
        }
      }

      // Markers: create the first time, move afterwards, delete only when the marker is gone.
      final live = <String>{};
      for (final marker in widget.markers) {
        live.add(marker.id);
        final pose = _poseOf(marker);
        final bytes = marker.iconKey == null ? null : _icons[marker.iconKey!];
        final sig = '${pose.point.latitude.toStringAsFixed(7)},${pose.point.longitude.toStringAsFixed(7)},${pose.heading.toStringAsFixed(1)},${marker.iconKey},${bytes != null},${marker.color.toARGB32()}';
        if (_mbMarkerSig[marker.id] == sig) continue;
        final prev = _mbMarkerSig[marker.id];
        final geometry = mb.Point(coordinates: mb.Position(pose.point.longitude, pose.point.latitude));
        final kindChanged = prev != null && (prev.split(',')[4] != '${bytes != null}' || prev.split(',')[3] != '${marker.iconKey}' || prev.split(',')[5] != '${marker.color.toARGB32()}');
        if (kindChanged) {
          final p = _mbPointById.remove(marker.id);
          if (p != null) await points.delete(p);
          final c = _mbCircleById.remove(marker.id);
          if (c != null) await circles.delete(c);
        }
        if (bytes != null) {
          final existing = _mbPointById[marker.id];
          if (existing == null) {
            final created = await points.create(mb.PointAnnotationOptions(
              geometry: geometry,
              image: bytes,
              iconSize: VehicleIcons.logical / VehicleIcons.size,
              iconRotate: pose.heading,
              iconAnchor: mb.IconAnchor.CENTER,
            ));
            if (gen != _mbGen) return;
            _mbPointById[marker.id] = created;
          } else {
            existing.geometry = geometry;
            existing.iconRotate = pose.heading;
            await points.update(existing);
          }
        } else {
          final existing = _mbCircleById[marker.id];
          if (existing == null) {
            final created = await circles.create(mb.CircleAnnotationOptions(
              geometry: geometry,
              circleRadius: 8,
              circleColor: marker.color.toARGB32(),
              circleStrokeColor: Colors.white.toARGB32(),
              circleStrokeWidth: 2,
            ));
            if (gen != _mbGen) return;
            _mbCircleById[marker.id] = created;
          } else {
            existing.geometry = geometry;
            await circles.update(existing);
          }
        }
        if (gen != _mbGen) return;
        _mbMarkerSig[marker.id] = sig;
      }
      for (final id in _mbMarkerSig.keys.where((id) => !live.contains(id)).toList()) {
        final p = _mbPointById.remove(id);
        if (p != null) await points.delete(p);
        final c = _mbCircleById.remove(id);
        if (c != null) await circles.delete(c);
        _mbMarkerSig.remove(id);
      }
    } catch (_) {
      // A transient style reload can interrupt annotations; the style callback retries from a clean slate.
    }
  }

  Widget _mapboxMap() => mb.MapWidget(
    key: ValueKey('drop-mapbox-${widget.mapboxStyleUri}'),
    styleUri: _mapboxStyle,
    onMapCreated: _onMapboxCreated,
    onStyleLoadedListener: (_) {
      final first = _mbPoints == null;
      _mapboxStyleReady = true;
      _showStandardLabels();
      if (first) { _syncMapboxAnnotations(); } else { _recreateMapboxAnnotations(); }
    },
    onCameraChangeListener: (event) {
      final c = event.cameraState.center.coordinates;
      _moved(ll.LatLng(c.lat.toDouble(), c.lng.toDouble()));
    },
    onMapIdleListener: (_) => widget.onIdle?.call(_center),
    onMapLoadErrorListener: (event) { if (mounted) setState(() { _mapboxFailed = true; _mapboxFailureReason = event.toString(); }); },
  );

  String _colorHex(Color color) => '#${color.toARGB32().toRadixString(16).padLeft(8, '0').substring(2)}';

  Future<void> _syncMapLibreMarkers() async {
    if (!_mapLibreStyleReady || _mapLibre == null) return;
    try {
      await _mapLibre!.clearLines();
      await _mapLibre!.clearCircles();
      await _mapLibre!.clearSymbols();
      if (widget.routePoints.length > 1) {
        await _mapLibre!.addLine(ml.LineOptions(geometry: [for (final p in widget.routePoints) ml.LatLng(p.latitude, p.longitude)], lineColor: '#1A73E8', lineWidth: 5, lineOpacity: 0.9, lineJoin: 'round'));
      }
      for (final marker in widget.markers) {
        final bytes = marker.iconKey == null ? null : _icons[marker.iconKey!];
        if (bytes != null) {
          final name = 'veh_${marker.iconKey}';
          if (_mlImages.add(name)) await _mapLibre!.addImage(name, bytes);
          await _mapLibre!.addSymbol(ml.SymbolOptions(geometry: ml.LatLng(marker.point.latitude, marker.point.longitude), iconImage: name, iconSize: VehicleIcons.logical / VehicleIcons.size, iconRotate: marker.heading, iconAnchor: 'center'));
        } else {
          await _mapLibre!.addCircle(ml.CircleOptions(geometry: ml.LatLng(marker.point.latitude, marker.point.longitude), circleRadius: 8, circleColor: _colorHex(marker.color), circleStrokeColor: '#FFFFFF', circleStrokeWidth: 2));
        }
      }
    } catch (_) {}
  }

  Widget _mapLibreMap() => ml.MapLibreMap(
    styleString: _libreInitialStyle,
    compassEnabled: true,
    compassViewPosition: ml.CompassViewPosition.topRight,
    compassViewMargins: math.Point<num>(12, _top(context)),
    attributionButtonPosition: ml.AttributionButtonPosition.bottomLeft,
    attributionButtonMargins: math.Point<num>(8, _bottom(context)),
    initialCameraPosition: ml.CameraPosition(target: ml.LatLng(widget.initialCenter.latitude, widget.initialCenter.longitude), zoom: widget.initialZoom),
    trackCameraPosition: true,
    onMapCreated: (controller) { _mapLibre = controller; _mapLibreReady = true; _libreAppliedStyle = _libreInitialStyle; _syncLibreStyle(); },
    onStyleLoadedCallback: () { _mapLibreStyleReady = true; _mlImages.clear(); _syncMapLibreMarkers(); },
    onCameraMove: (position) => _moved(ll.LatLng(position.target.latitude, position.target.longitude)),
    onCameraIdle: () => widget.onIdle?.call(_center),
  );

  Widget _googleMap() => g.GoogleMap(
    initialCameraPosition: g.CameraPosition(target: g.LatLng(widget.initialCenter.latitude, widget.initialCenter.longitude), zoom: widget.initialZoom),
    onMapCreated: (c) => _google = c,
    myLocationEnabled: widget.showMyLocation,
    myLocationButtonEnabled: false,
    compassEnabled: true,
    // Google moves its compass, logo and attribution with `padding`, so keep them clear of the top bars and sheets.
    padding: EdgeInsets.only(top: _top(context), bottom: _bottom(context), right: 4),
    style: _dark ? DropTheme.googleDarkMapStyle : null,
    zoomControlsEnabled: false,
    mapToolbarEnabled: false,
    onCameraMove: (p) => _moved(ll.LatLng(p.target.latitude, p.target.longitude)),
    onCameraIdle: () => widget.onIdle?.call(_center),
    polylines: _googlePolylines(),
    circles: {
      if (widget.ring != null)
        g.Circle(
          circleId: const g.CircleId('ring'),
          center: g.LatLng(widget.ring!.center.latitude, widget.ring!.center.longitude),
          radius: widget.ring!.meters,
          fillColor: const Color(0xFFE8470F).withValues(alpha: 0.10),
          strokeColor: const Color(0xFFE8470F),
          strokeWidth: 2,
        ),
    },
    markers: {for (final m in widget.markers) _googleMarker(m)},
  );

  /// Rebuilt only when the route list itself changes (TripRoute hands back the same list until it does).
  Set<g.Polyline> _googlePolylines() {
    final pts = widget.routePoints;
    if (!identical(pts, _gLineSource)) {
      _gLineSource = pts;
      _gLines = {if (pts.length > 1) g.Polyline(polylineId: const g.PolylineId('route'), points: [for (final p in pts) g.LatLng(p.latitude, p.longitude)], color: const Color(0xFF1A73E8), width: 5, jointType: g.JointType.round, startCap: g.Cap.roundCap, endCap: g.Cap.roundCap)};
    }
    return _gLines;
  }

  g.Marker _googleMarker(DropMarker m) {
    final pose = _poseOf(m);
    final icon = _gIcon(m.iconKey);
    return g.Marker(
      markerId: g.MarkerId(m.id), position: g.LatLng(pose.point.latitude, pose.point.longitude), infoWindow: g.InfoWindow(title: m.title),
      icon: icon ?? g.BitmapDescriptor.defaultMarkerWithHue(HSVColor.fromColor(m.color).hue),
      anchor: icon != null ? const Offset(0.5, 0.5) : const Offset(0.5, 1.0),
      rotation: m.iconKey != null ? pose.heading : 0, flat: m.iconKey != null, zIndexInt: m.iconKey != null ? 2 : 1,
    );
  }

  Widget _osmMap() => fm.FlutterMap(
    mapController: _osm,
    options: fm.MapOptions(initialCenter: widget.initialCenter, initialZoom: widget.initialZoom, onMapReady: () => _osmReady = true, onPositionChanged: (camera, hasGesture) => _moved(camera.center)),
    children: [
      _dark
          ? ColorFiltered(colorFilter: const ColorFilter.matrix(_osmDarkMatrix), child: fm.TileLayer(urlTemplate: widget.tileUrl, userAgentPackageName: 'com.kryptonia.drop'))
          : fm.TileLayer(urlTemplate: widget.tileUrl, userAgentPackageName: 'com.kryptonia.drop'),
      if (widget.routePoints.length > 1) fm.PolylineLayer(polylines: [fm.Polyline(points: widget.routePoints, strokeWidth: 5, color: const Color(0xFF1A73E8), strokeCap: StrokeCap.round, strokeJoin: StrokeJoin.round)]),
      if (widget.ring != null) fm.CircleLayer(circles: [fm.CircleMarker(point: widget.ring!.center, radius: widget.ring!.meters, useRadiusInMeter: true, color: const Color(0xFFE8470F).withValues(alpha: 0.10), borderColor: const Color(0xFFE8470F), borderStrokeWidth: 2)]),
      fm.MarkerLayer(markers: [for (final m in widget.markers)
        if (m.iconKey != null && _icons[m.iconKey!] != null) fm.Marker(point: _poseOf(m).point, width: VehicleIcons.logical, height: VehicleIcons.logical, alignment: Alignment.center, child: Transform.rotate(angle: _poseOf(m).heading * math.pi / 180, child: Image.memory(_icons[m.iconKey!]!, gaplessPlayback: true)))
        else fm.Marker(point: m.point, width: 44, height: 44, alignment: Alignment.topCenter, child: Icon(Icons.location_pin, color: m.color, size: 40))]),
      Padding(padding: EdgeInsets.only(bottom: _bottom(context) - 8), child: fm.SimpleAttributionWidget(source: Text(widget.attribution))),
    ],
  );
}

/// Inverts and slightly desaturates raster OSM tiles for dark mode (no separate dark tile server needed).
const List<double> _osmDarkMatrix = <double>[
  -0.8, 0, 0, 0, 255, //
  0, -0.8, 0, 0, 255,
  0, 0, -0.8, 0, 255,
  0, 0, 0, 1, 0,
];


