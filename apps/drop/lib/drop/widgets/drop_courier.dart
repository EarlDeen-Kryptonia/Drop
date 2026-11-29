import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../service/DriverApplicationApi.dart' show ApiFailure;
import '../../service/RideApi.dart';
import '../design/drop_design.dart';
import 'drop_ride_ui.dart';

/// Sender: the delivery PIN, big and easy to read out. The recipient gives it to the driver; shown until the parcel is delivered.
class DropDeliveryPinCard extends StatelessWidget {
  const DropDeliveryPinCard({super.key, required this.pin, this.recipientName});
  final String pin;
  final String? recipientName;

  @override
  Widget build(BuildContext context) {
    final who = (recipientName ?? '').trim().isEmpty ? 'the recipient' : recipientName!.trim();
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      decoration: BoxDecoration(
        color: DropColors.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(DropRadius.card),
        border: Border.all(color: DropColors.primary.withValues(alpha: 0.35)),
      ),
      child: Semantics(
        label: 'Delivery PIN is ${pin.split('').join(' ')}',
        child: Column(children: [
          Text('Delivery PIN', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: DropColors.mutedText(context))),
          const SizedBox(height: 6),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            for (final d in pin.split(''))
              Container(
                width: 46,
                height: 56,
                margin: const EdgeInsets.symmetric(horizontal: 4),
                alignment: Alignment.center,
                decoration: BoxDecoration(color: DropColors.surface(context), borderRadius: BorderRadius.circular(12)),
                child: Text(d, style: TextStyle(fontSize: 30, fontWeight: FontWeight.w900, color: DropColors.text(context))),
              ),
          ]),
          const SizedBox(height: 8),
          Text('Give this PIN to $who. The driver needs it to complete the delivery. Do not share it with anyone else.',
              textAlign: TextAlign.center, style: TextStyle(fontSize: 13, height: 1.3, color: DropColors.mutedText(context))),
        ]),
      ),
    );
  }
}

/// Driver: what is being delivered and to whom. Never shows the PIN.
class DropCourierParcelCard extends StatelessWidget {
  const DropCourierParcelCard({super.key, required this.courier});
  final Map<String, dynamic> courier;

  @override
  Widget build(BuildContext context) {
    final door = courier['delivery_type'] == 'door';
    final name = (courier['recipient_name'] ?? '').toString();
    final phone = (courier['recipient_phone'] ?? '').toString();
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: DropColors.surface(context), borderRadius: BorderRadius.circular(DropRadius.card)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.inventory_2_outlined, size: 20, color: DropColors.primary),
          const SizedBox(width: 8),
          Expanded(child: Text('Parcel · ${door ? 'To door' : 'To building'}', style: TextStyle(fontWeight: FontWeight.w800, color: DropColors.text(context)))),
        ]),
        const SizedBox(height: 8),
        Text((courier['parcel_description'] ?? '').toString(), style: TextStyle(fontSize: 15, color: DropColors.text(context))),
        const SizedBox(height: 6),
        Text('Recipient: $name${phone.isEmpty ? '' : ' · $phone'}', style: TextStyle(fontSize: 13, color: DropColors.mutedText(context))),
      ]),
    );
  }
}

/// Driver: enter the recipient's four-digit PIN. Returns true once the server accepts it.
Future<bool> showDropVerifyDeliverySheet(BuildContext context, {required int rideId}) async {
  final ok = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (c) => _VerifyDeliverySheet(rideId: rideId),
  );
  return ok == true;
}

class _VerifyDeliverySheet extends StatefulWidget {
  const _VerifyDeliverySheet({required this.rideId});
  final int rideId;
  @override
  State<_VerifyDeliverySheet> createState() => _VerifyDeliverySheetState();
}

class _VerifyDeliverySheetState extends State<_VerifyDeliverySheet> {
  final _ctrl = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_ctrl.text.length != 4) {
      setState(() => _error = 'Enter all four digits.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await RideApi.verifyDelivery(widget.rideId, _ctrl.text);
      HapticFeedback.mediumImpact();
      if (mounted) Navigator.pop(context, true);
    } on ApiFailure catch (e) {
      HapticFeedback.heavyImpact();
      _ctrl.clear();
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: DropSheet(
        maxHeightFactor: 0.8,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Confirm delivery', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: DropColors.text(context))),
            const SizedBox(height: 6),
            Text('Hand over the parcel, then ask the recipient for their four-digit delivery PIN and enter it here.',
                style: TextStyle(fontSize: 15, height: 1.35, color: DropColors.mutedText(context))),
            const SizedBox(height: 18),
            TextField(
              key: const Key('delivery_pin_field'),
              controller: _ctrl,
              autofocus: true,
              enabled: !_busy,
              textAlign: TextAlign.center,
              keyboardType: TextInputType.number,
              maxLength: 4,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w900, letterSpacing: 12),
              decoration: InputDecoration(
                counterText: '',
                filled: true,
                fillColor: DropColors.surface(context),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide.none),
              ),
              onChanged: (_) => setState(() => _error = null),
              onSubmitted: (_) => _verify(),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(_error!, textAlign: TextAlign.center, style: TextStyle(color: Theme.of(context).colorScheme.error, fontWeight: FontWeight.w700)),
            ],
            const SizedBox(height: 18),
            DropActionButton(label: 'Confirm delivery', primary: true, loading: _busy, onPressed: _busy ? null : _verify),
          ]),
        ),
      ),
    );
  }
}
