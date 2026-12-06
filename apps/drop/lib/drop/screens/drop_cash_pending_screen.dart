import 'package:flutter/material.dart';

import '../../service/DriverApplicationApi.dart' show ApiFailure;
import '../../service/RideApi.dart';
import '../design/drop_design.dart';
import '../widgets/drop_cash_handover.dart';
import '../widgets/drop_money.dart';

/// Finished cash trips the driver has not confirmed yet ("Confirm later", or the signal dropped). Each one has a
/// Cash collected button; the passenger's screen flips to "Cash paid" as soon as it is tapped.
class DropCashPendingScreen extends StatefulWidget {
  const DropCashPendingScreen({super.key, this.loader, this.confirm});

  /// Replaceable so the screen can be tested without a server.
  final Future<List<Map<String, dynamic>>> Function()? loader;
  final Future<void> Function(int rideId)? confirm;

  @override
  State<DropCashPendingScreen> createState() => _DropCashPendingScreenState();
}

class _DropCashPendingScreenState extends State<DropCashPendingScreen> {
  List<Map<String, dynamic>> _rows = [];
  final Set<int> _done = {};
  int? _busy;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<List<Map<String, dynamic>>> _fetch() async {
    final r = await RideApi.cashPending();
    return ((r['data'] as List?) ?? []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<void> _load() async {
    try {
      final rows = await (widget.loader ?? _fetch)();
      if (mounted) setState(() { _rows = rows; _loading = false; _error = null; });
    } on ApiFailure catch (e) {
      if (mounted) setState(() { _loading = false; _error = e.message; });
    } catch (_) {
      if (mounted) setState(() { _loading = false; _error = 'Could not load. Check your connection.'; });
    }
  }

  Future<void> _collect(int id) async {
    setState(() { _busy = id; _error = null; });
    try {
      if (widget.confirm != null) {
        await widget.confirm!(id);
      } else {
        await RideApi.cashCollected(id);
      }
      if (mounted) setState(() { _busy = null; _done.add(id); });
    } on ApiFailure catch (e) {
      if (mounted) setState(() { _busy = null; _error = e.message; });
    } catch (_) {
      if (mounted) setState(() { _busy = null; _error = 'Could not confirm. Check your connection and try again.'; });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Cash to confirm')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                Text('Tap Cash collected once the passenger has paid you. They are told straight away.', style: TextStyle(color: DropColors.mutedText(context))),
                if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, key: const Key('pending-error'), style: const TextStyle(color: Colors.red))),
                const SizedBox(height: 12),
                if (_rows.isEmpty) Padding(padding: const EdgeInsets.only(top: 40), child: Center(child: Text('Nothing waiting. All your cash trips are confirmed.', key: const Key('pending-empty'), style: TextStyle(color: DropColors.mutedText(context))))),
                for (final r in _rows) _row(context, r),
              ]),
            ),
    );
  }

  Widget _row(BuildContext context, Map<String, dynamic> r) {
    final id = (r['id'] as num).toInt();
    final done = _done.contains(id);
    final amount = DropMoney.format(r['amount']);
    return Card(
      key: Key('pending-$id'),
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: done
            ? Row(children: [
                const DropSuccessBurst(size: 36),
                const SizedBox(width: 8),
                Expanded(child: Text('$amount collected from ${r['passenger'] ?? 'passenger'}', key: Key('pending-done-$id'), style: const TextStyle(fontWeight: FontWeight.w700))),
              ])
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('$amount from ${r['passenger'] ?? 'passenger'}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                if ((r['pickup'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text('${r['pickup']} → ${r['dropoff'] ?? ''}', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: DropColors.mutedText(context), fontSize: 13))),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(backgroundColor: DropColors.primary, foregroundColor: Theme.of(context).colorScheme.onPrimary, minimumSize: const Size.fromHeight(48)),
                    onPressed: _busy == null ? () => _collect(id) : null,
                    child: _busy == id ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.2)) : const Text('Cash collected', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
              ]),
      ),
    );
  }
}
