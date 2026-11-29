import 'package:flutter/material.dart';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';

import '../components/CourierForm.dart';
import '../drop/design/drop_design.dart';
import '../drop/services/drop_money.dart';
import '../drop/widgets/drop_ride_ui.dart';
import '../service/DriverApplicationApi.dart' show ApiFailure;
import '../service/RideApi.dart';
import '../widgets/drop_car_loader.dart';

/// DROP Courier order form. Every price, limit and state comes from the server; this screen only collects the details.
/// Pops with the created ride (same shape as /ride/current) so the booking home can track it like any other ride.
class CourierOrderScreen extends StatefulWidget {
  const CourierOrderScreen({super.key, this.pickupLat, this.pickupLng, this.pickupAddress});
  final double? pickupLat;
  final double? pickupLng;
  final String? pickupAddress;

  @override
  State<CourierOrderScreen> createState() => _CourierOrderScreenState();
}

class _Place {
  _Place(String text) : ctrl = TextEditingController(text: text);
  final TextEditingController ctrl;
  double? lat;
  double? lng;
  bool get resolved => lat != null && lng != null;
  void dispose() => ctrl.dispose();
}

class _CourierOrderScreenState extends State<CourierOrderScreen> {
  bool _loading = true;
  bool _busy = false;
  bool _review = false;
  String? _unavailable;
  String? _banner;
  Map<String, String> _errors = {};

  double _maxValue = 0;
  int _maxStops = 0;
  List<String> _prohibited = const [];

  String _deliveryType = 'door';
  late final _Place _pickup = _Place(widget.pickupAddress ?? '');
  final _Place _drop = _Place('');
  final List<_Place> _stops = [];
  final _senderPhone = TextEditingController(text: '+234');
  final _recipientName = TextEditingController();
  final _recipientPhone = TextEditingController(text: '+234');
  final _parcel = TextEditingController();
  final _value = TextEditingController();
  bool _noProhibited = false;

  Map<String, dynamic> _type = {};
  Map<String, dynamic> _quote = {};
  String _payment = 'cash';

  @override
  void initState() {
    super.initState();
    if (widget.pickupLat != null && widget.pickupLng != null) {
      _pickup.lat = widget.pickupLat;
      _pickup.lng = widget.pickupLng;
    }
    _init();
  }

  @override
  void dispose() {
    _pickup.dispose();
    _drop.dispose();
    for (final s in _stops) {
      s.dispose();
    }
    _senderPhone.dispose();
    _recipientName.dispose();
    _recipientPhone.dispose();
    _parcel.dispose();
    _value.dispose();
    super.dispose();
  }

  Map<String, dynamic> _m(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

  Future<void> _init() async {
    try {
      final info = _m((await RideApi.courierInfo())['data']);
      if (info['enabled'] == false) {
        _unavailable = 'DROP Courier is not available right now.';
      } else {
        _maxValue = (info['max_declared_value'] as num?)?.toDouble() ?? 0;
        _maxStops = (info['max_stops'] as num?)?.toInt() ?? 0;
        _prohibited = (info['prohibited_items'] is List) ? (info['prohibited_items'] as List).map((e) => e.toString()).toList() : const [];
      }
    } on ApiFailure catch (e) {
      _unavailable = e.message;
    }
    if (mounted) setState(() => _loading = false);
    if (_unavailable == null && !_pickup.resolved) _useMyLocation();
  }

  Future<void> _useMyLocation() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) return;
      var p = await Geolocator.checkPermission();
      if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
      if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return;
      final pos = await Geolocator.getCurrentPosition(desiredAccuracy: LocationAccuracy.high, timeLimit: const Duration(seconds: 8));
      var text = 'My location';
      try {
        final list = await placemarkFromCoordinates(pos.latitude, pos.longitude);
        if (list.isNotEmpty) {
          final x = list.first;
          final parts = <String>[if ((x.street ?? '').isNotEmpty) x.street!, if ((x.subLocality ?? '').isNotEmpty) x.subLocality!, if ((x.locality ?? '').isNotEmpty) x.locality!];
          if (parts.isNotEmpty) text = parts.take(3).join(', ');
        }
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _pickup.ctrl.text = text;
        _pickup.lat = pos.latitude;
        _pickup.lng = pos.longitude;
      });
    } catch (_) {
      // The sender can still type the pick-up address.
    }
  }

  Future<void> _resolve(_Place p) async {
    if (p.resolved || p.ctrl.text.trim().isEmpty) return;
    try {
      final list = await locationFromAddress(p.ctrl.text.trim());
      if (list.isNotEmpty) {
        p.lat = list.first.latitude;
        p.lng = list.first.longitude;
      }
    } catch (_) {}
  }

  Map<String, dynamic> _point(_Place p) => {'lat': p.lat, 'lng': p.lng, 'address': p.ctrl.text.trim()};

  Map<String, dynamic> _courierBody() => {
        'delivery_type': _deliveryType,
        'sender_phone': _senderPhone.text.trim(),
        'recipient_name': _recipientName.text.trim(),
        'recipient_phone': _recipientPhone.text.trim(),
        'parcel_description': _parcel.text.trim(),
        'declared_value': double.tryParse(_value.text.trim().replaceAll(',', '')) ?? 0,
      };

  /// "Enter details": check the form, find the addresses, ask the server for the courier price.
  Future<void> _enterDetails() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _banner = null;
    });
    await _resolve(_pickup);
    await _resolve(_drop);
    for (final s in _stops) {
      await _resolve(s);
    }
    final errors = CourierForm.validate(
      deliveryType: _deliveryType,
      pickupAddress: _pickup.ctrl.text,
      pickupResolved: _pickup.resolved,
      senderPhone: _senderPhone.text,
      dropAddress: _drop.ctrl.text,
      dropResolved: _drop.resolved,
      recipientName: _recipientName.text,
      recipientPhone: _recipientPhone.text,
      parcel: _parcel.text,
      declaredValue: _value.text,
      maxValue: _maxValue,
      stops: _stops.map((s) => s.ctrl.text).toList(),
      maxStops: _maxStops,
      prohibitedConfirmed: _noProhibited || _prohibited.isEmpty,
    );
    final stopErrors = _stops.any((s) => s.ctrl.text.trim().isEmpty || !s.resolved);
    if (stopErrors) errors['stops'] = 'Enter an address we can find for every extra stop, or remove it.';
    if (errors.isNotEmpty) {
      setState(() {
        _errors = errors;
        _busy = false;
      });
      return;
    }
    try {
      final q = await RideApi.estimate(
        pickupLat: _pickup.lat!,
        pickupLng: _pickup.lng!,
        pickupAddress: _pickup.ctrl.text.trim(),
        dropLat: _drop.lat!,
        dropLng: _drop.lng!,
        dropAddress: _drop.ctrl.text.trim(),
        stops: _stops.map(_point).toList(),
      );
      final types = (q['ride_types'] is List) ? (q['ride_types'] as List).map(_m).toList() : <Map<String, dynamic>>[];
      final courier = types.where((t) => t['category'] == 'delivery').toList();
      if (courier.isEmpty) {
        setState(() {
          _banner = 'DROP Courier is not available for this trip right now.';
          _busy = false;
        });
        return;
      }
      final methods = (courier.first['payment_methods'] is List) ? (courier.first['payment_methods'] as List).map((e) => e.toString()).toList() : <String>[];
      setState(() {
        _quote = q;
        _type = courier.first;
        _payment = methods.contains(_payment) ? _payment : (methods.contains('cash') || methods.isEmpty ? 'cash' : methods.first);
        _errors = {};
        _review = true;
        _busy = false;
      });
    } on ApiFailure catch (e) {
      setState(() {
        _banner = e.message;
        _busy = false;
      });
    }
  }

  Future<void> _request() async {
    if (_busy || _type.isEmpty) return;
    setState(() {
      _busy = true;
      _banner = null;
    });
    try {
      final res = await RideApi.request(
        pickupLat: _pickup.lat!,
        pickupLng: _pickup.lng!,
        pickupAddress: _pickup.ctrl.text.trim(),
        dropLat: _drop.lat!,
        dropLng: _drop.lng!,
        dropAddress: _drop.ctrl.text.trim(),
        serviceId: (_type['id'] as num).toInt(),
        paymentMethod: _payment,
        stops: _stops.map(_point).toList(),
        courier: _courierBody(),
      );
      if (mounted) Navigator.of(context).pop(_m(res['data']));
    } on ApiFailure catch (e) {
      if (e.unconfirmed) {
        // The request may have reached DROP. Never send it twice: ask the server what really happened.
        try {
          final r = _m((await RideApi.current())['data']);
          if (r.isNotEmpty && mounted) {
            Navigator.of(context).pop(r);
            return;
          }
        } on ApiFailure {
          // fall through to the message below
        }
        setState(() => _banner = 'We could not confirm your order. Check your connection and your current ride before ordering again.');
      } else {
        setState(() {
          _banner = e.message;
          if (e.fields.isNotEmpty) _review = false;
        });
      }
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _error(String key) => _errors[key] == null
      ? const SizedBox.shrink()
      : Padding(padding: const EdgeInsets.only(top: 4), child: Text(_errors[key]!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 13)));

  Widget _field(String label, TextEditingController c, {String? errorKey, TextInputType? type, int maxLines = 1, String? hint, ValueChanged<String>? onChanged, Key? key}) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          TextField(
            key: key,
            controller: c,
            keyboardType: type,
            maxLines: maxLines,
            onChanged: (v) {
              if (errorKey != null && _errors.containsKey(errorKey)) setState(() => _errors = Map.of(_errors)..remove(errorKey));
              onChanged?.call(v);
            },
            decoration: InputDecoration(labelText: label, hintText: hint, border: const OutlineInputBorder()),
          ),
          if (errorKey != null) _error(errorKey),
        ]),
      );

  Widget _typeChip(String id, String label, IconData icon) => Expanded(
        child: ChoiceChip(
          selected: _deliveryType == id,
          showCheckmark: false,
          avatar: Icon(icon, size: 18),
          label: SizedBox(width: double.infinity, child: Text(label, textAlign: TextAlign.center)),
          onSelected: (_) => setState(() => _deliveryType = id),
        ),
      );

  Widget _formView() => ListView(padding: const EdgeInsets.all(16), children: [
        Row(children: [
          _typeChip('building', 'To building', Icons.apartment),
          const SizedBox(width: 10),
          _typeChip('door', 'To door', Icons.door_front_door_outlined),
        ]),
        const SizedBox(height: 16),
        _field('Pick-up address', _pickup.ctrl, errorKey: 'pickup', onChanged: (_) => _pickup.lat = _pickup.lng = null, key: const Key('pickup_field')),
        _field('Sender phone', _senderPhone, errorKey: 'sender_phone', type: TextInputType.phone, key: const Key('sender_phone_field')),
        _field('Drop-off address', _drop.ctrl, errorKey: 'dropoff', onChanged: (_) => _drop.lat = _drop.lng = null, key: const Key('drop_field')),
        _field('Recipient name', _recipientName, errorKey: 'recipient_name', key: const Key('recipient_name_field')),
        _field('Recipient phone', _recipientPhone, errorKey: 'recipient_phone', type: TextInputType.phone, key: const Key('recipient_phone_field')),
        if (_maxStops > 0) ...[
          for (var i = 0; i < _stops.length; i++)
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: _field('Extra stop ${i + 1}', _stops[i].ctrl, onChanged: (_) => _stops[i].lat = _stops[i].lng = null)),
              IconButton(
                tooltip: 'Remove stop',
                icon: const Icon(Icons.close),
                onPressed: () => setState(() => _stops.removeAt(i).dispose()),
              ),
            ]),
          if (_stops.length < _maxStops)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(onPressed: () => setState(() => _stops.add(_Place(''))), icon: const Icon(Icons.add), label: const Text('Add a stop')),
            ),
          _error('stops'),
          const SizedBox(height: 8),
        ],
        _field('What are you sending?', _parcel, errorKey: 'parcel', maxLines: 2, hint: 'e.g. documents, a phone, clothes', key: const Key('parcel_field')),
        _field('Value of the parcel', _value, errorKey: 'declared_value', type: TextInputType.number, hint: 'Highest accepted: ${DropMoney.format(_maxValue)}', key: const Key('value_field')),
        if (_prohibited.isNotEmpty)
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: DropColors.surface(context), borderRadius: BorderRadius.circular(DropRadius.card)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Items we do not carry', style: TextStyle(fontWeight: FontWeight.w800, color: DropColors.text(context))),
              const SizedBox(height: 6),
              for (final item in _prohibited) Padding(padding: const EdgeInsets.only(top: 2), child: Text('• $item', style: TextStyle(color: DropColors.mutedText(context)))),
              CheckboxListTile(
                key: const Key('prohibited_check'),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _noProhibited,
                onChanged: (v) => setState(() {
                  _noProhibited = v ?? false;
                  _errors = Map.of(_errors)..remove('prohibited');
                }),
                title: const Text('My parcel has none of these items'),
              ),
              _error('prohibited'),
            ]),
          ),
        if (_banner != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_banner!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontWeight: FontWeight.w700))),
        const SizedBox(height: 16),
        DropActionButton(label: 'Enter details', primary: true, loading: _busy, onPressed: _busy ? null : _enterDetails),
      ]);

  Widget _row(String k, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 110, child: Text(k, style: TextStyle(color: DropColors.mutedText(context)))),
          Expanded(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w600))),
        ]),
      );

  Widget _reviewView() {
    final methods = (_type['payment_methods'] is List) ? (_type['payment_methods'] as List).map((e) => e.toString()).toList() : <String>['cash'];
    return ListView(padding: const EdgeInsets.all(16), children: [
      Text(DropMoney.format(_type['fare'], _quote['currency']), style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w900)),
      Text('${_type['name'] ?? 'DROP Courier'} · ${_deliveryType == 'door' ? 'To door' : 'To building'}', style: TextStyle(color: DropColors.mutedText(context))),
      const SizedBox(height: 16),
      _row('Pick-up', _pickup.ctrl.text.trim()),
      _row('Drop-off', _drop.ctrl.text.trim()),
      for (var i = 0; i < _stops.length; i++) _row('Stop ${i + 1}', _stops[i].ctrl.text.trim()),
      _row('Sender', CourierForm.phone(_senderPhone.text) ?? ''),
      _row('Recipient', '${_recipientName.text.trim()} · ${CourierForm.phone(_recipientPhone.text) ?? ''}'),
      _row('Parcel', _parcel.text.trim()),
      const SizedBox(height: 12),
      Text('Pay with', style: TextStyle(fontWeight: FontWeight.w800, color: DropColors.text(context))),
      Wrap(spacing: 8, children: [
        for (final m in methods)
          ChoiceChip(label: Text(m == 'cash' ? 'Cash' : m == 'wallet' ? 'Wallet' : m.replaceAll('_', ' ')), selected: _payment == m, onSelected: (_) => setState(() => _payment = m)),
      ]),
      const SizedBox(height: 12),
      Text('After you order, you get a 4-digit delivery PIN. Give it to the recipient: the driver needs it to complete the delivery.', style: TextStyle(color: DropColors.mutedText(context), height: 1.35)),
      if (_banner != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_banner!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontWeight: FontWeight.w700))),
      const SizedBox(height: 16),
      DropActionButton(label: 'Request courier', primary: true, loading: _busy, onPressed: _busy ? null : _request),
      const SizedBox(height: 8),
      TextButton(onPressed: _busy ? null : () => setState(() => _review = false), child: const Text('Edit details')),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_review,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _review) setState(() => _review = false);
      },
      child: Scaffold(
        appBar: AppBar(title: const Text('Send a parcel')),
        body: _loading
            ? const Center(child: DropCarLoader(size: 72))
            : _unavailable != null
                ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_unavailable!, textAlign: TextAlign.center)))
                : SafeArea(child: _review ? _reviewView() : _formView()),
      ),
    );
  }
}
