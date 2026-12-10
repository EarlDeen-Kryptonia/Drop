import 'package:flutter/material.dart';

import '../../service/net/reconnect_retry.dart';
import '../../service/DriverApplicationApi.dart' show ApiFailure;
import '../../service/RideApi.dart';
import '../../widgets/drop_car_loader.dart';
import '../design/drop_design.dart';
import '../services/drop_schedule.dart';
import '../widgets/drop_money.dart';
import '../widgets/drop_ride_ui.dart';

/// Rides booked for later. Passengers see theirs and can cancel for free until the ride starts.
/// Drivers see the ones they claimed (and can hand one back until the cutoff) and open ones they can claim.
/// Every rule (window, cutoff, who can claim) is decided by the server; this screen only shows and asks.
class DropScheduledScreen extends StatefulWidget {
  const DropScheduledScreen({super.key, required this.driver});

  final bool driver;

  @override
  State<DropScheduledScreen> createState() => _DropScheduledScreenState();
}

class _DropScheduledScreenState extends State<DropScheduledScreen> {
  late final ReconnectRetry _reconnect;
  List<Map<String, dynamic>> _rides = [];
  Map<String, dynamic> _settings = {};
  bool _loading = true;
  String? _error;
  int? _busyId;

  @override
  void initState() {
    super.initState();
    _reconnect = ReconnectRetry(hasError: () => mounted && _error != null, retry: () => _load());
    _load();
  }

  @override
  void dispose() {
    _reconnect.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (_rides.isEmpty) setState(() => _loading = true);
    _error = null;
    try {
      final res = widget.driver ? await RideApi.driverScheduled() : await RideApi.scheduledRides();
      _rides = ((res['data'] as List?) ?? []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      _settings = res['settings'] is Map ? Map<String, dynamic>.from(res['settings'] as Map) : {};
    } catch (_) {
      if (_rides.isEmpty) _error = 'Could not load scheduled rides. Check your connection and try again.';
    }
    if (mounted) setState(() => _loading = false);
  }

  void _say(String m) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(m)));
  }

  Future<bool> _confirm(String title, String body, String yes) async {
    final r = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep it')),
          TextButton(onPressed: () => Navigator.pop(c, true), child: Text(yes)),
        ],
      ),
    );
    return r == true;
  }

  Future<void> _act(int id, Future<Map<String, dynamic>> Function() call, String done) async {
    if (_busyId != null) return;
    setState(() => _busyId = id);
    try {
      await call();
      _say(done);
    } on ApiFailure catch (e) {
      _say(e.message);
    }
    if (mounted) setState(() => _busyId = null);
    await _load();
  }

  DateTime? _at(Map<String, dynamic> r) => DateTime.tryParse((r['scheduled_at'] ?? '').toString());

  Widget _row(Map<String, dynamic> r) {
    final id = (r['id'] as num).toInt();
    final at = _at(r);
    final now = DateTime.now();
    final mine = widget.driver ? r['mine'] == true : false;
    final pickup = (widget.driver ? r['pickup'] : (r['pickup'] as Map?)?['address'] ?? '').toString();
    final dropoff = (widget.driver ? r['dropoff'] : (r['dropoff'] as Map?)?['address'] ?? '').toString();
    final cur = r['currency'];
    final lead = (_settings['lead_minutes'] as num?)?.toInt() ?? 15;
    final busy = _busyId == id;
    String status;
    Color color;
    if (widget.driver) {
      status = mine ? 'Claimed by you' : 'Open to claim';
      color = mine ? DropColors.success : DropColors.primary;
    } else if (r['driver_claimed'] == true) {
      status = 'Driver assigned';
      color = DropColors.success;
    } else {
      status = 'Finding your driver';
      color = DropColors.primary;
    }
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: DropColors.surface(context), borderRadius: BorderRadius.circular(16), border: Border.all(color: DropColors.hairline(context))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(at == null ? '' : DropSchedule.when(at, now), style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: DropColors.text(context)))),
          DropStatusPill(text: status, color: color),
        ]),
        const SizedBox(height: 8),
        Text(pickup, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: DropColors.text(context))),
        const SizedBox(height: 2),
        Row(children: [
          Icon(Icons.arrow_downward, size: 14, color: DropColors.mutedText(context)),
          const SizedBox(width: 4),
          Expanded(child: Text(dropoff, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14, color: DropColors.mutedText(context)))),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          DropMoneyText(r['fare'], symbol: (cur is Map ? cur['symbol'] : null)?.toString() ?? DropMoney.naira, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: DropColors.text(context))),
          if (widget.driver && r['rider'] != null) ...[
            const SizedBox(width: 10),
            Text('Rider: ${r['rider']}', style: TextStyle(fontSize: 12.5, color: DropColors.mutedText(context))),
          ],
        ]),
        const SizedBox(height: 10),
        if (!widget.driver) ...[
          Text(
            r['driver_claimed'] == true
                ? 'Your driver will head to you about $lead minutes before pickup.'
                : 'We offer it to nearby drivers about $lead minutes before pickup if nobody has taken it by then.',
            style: TextStyle(fontSize: 12.5, color: DropColors.mutedText(context)),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: DropActionButton(
              key: Key('cancel_scheduled_$id'),
              label: 'Cancel ride (free)',
              danger: true,
              loading: busy,
              onPressed: _busyId != null
                  ? null
                  : () async {
                      if (await _confirm('Cancel this ride?', 'It has not started, so there is no charge.', 'Cancel ride')) {
                        await _act(id, () => RideApi.cancelScheduled(id), 'Scheduled ride cancelled.');
                      }
                    },
            ),
          ),
        ] else if (mine) ...[
          if (r['can_release'] != true)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text('It is too close to pickup to hand back. Contact DROP support if you cannot make it.', style: TextStyle(fontSize: 12.5, color: DropColors.mutedText(context))),
            ),
          if (r['can_release'] == true)
            SizedBox(
              width: double.infinity,
              child: DropActionButton(
                key: Key('release_scheduled_$id'),
                label: 'Hand back',
                danger: true,
                loading: busy,
                onPressed: _busyId != null
                    ? null
                    : () async {
                        if (await _confirm('Hand this ride back?', 'Another driver can then claim it.', 'Hand back')) {
                          await _act(id, () => RideApi.releaseScheduled(id), 'Ride handed back.');
                        }
                      },
              ),
            ),
        ] else
          SizedBox(
            width: double.infinity,
            child: DropActionButton(key: Key('claim_scheduled_$id'), label: 'Claim this ride', primary: true, loading: busy, onPressed: _busyId != null ? null : () => _act(id, () => RideApi.claimScheduled(id), 'Ride claimed. We will remind you before pickup.')),
          ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    Widget body;
    if (_loading) {
      body = const Center(child: DropCarLoader(size: 72));
    } else if (_error != null) {
      body = Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(_error!, textAlign: TextAlign.center, style: TextStyle(fontSize: 15, color: DropColors.mutedText(context))),
            const SizedBox(height: 16),
            SizedBox(width: 200, child: DropActionButton(label: 'Try again', onPressed: _load)),
          ]),
        ),
      );
    } else if (_rides.isEmpty) {
      body = Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            widget.driver ? 'No scheduled rides to claim right now. New ones show here as passengers book them.' : 'No scheduled rides. Choose Schedule when you book a ride to plan one ahead.',
            key: const Key('scheduled_empty'),
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 15, color: DropColors.mutedText(context)),
          ),
        ),
      );
    } else {
      body = RefreshIndicator(
        onRefresh: _load,
        child: ListView.separated(padding: const EdgeInsets.all(16), itemCount: _rides.length, separatorBuilder: (_, __) => const SizedBox(height: 10), itemBuilder: (_, i) => _row(_rides[i])),
      );
    }
    return Scaffold(appBar: AppBar(title: const Text('Scheduled rides')), body: body);
  }
}
