import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../design/drop_design.dart';

/// A green tick that pops in with a ring spreading out behind it. Used when cash is confirmed, on both phones.
class DropSuccessBurst extends StatefulWidget {
  const DropSuccessBurst({super.key, this.size = 96, this.haptic = true});

  final double size;
  final bool haptic;

  @override
  State<DropSuccessBurst> createState() => _DropSuccessBurstState();
}

class _DropSuccessBurstState extends State<DropSuccessBurst> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));

  @override
  void initState() {
    super.initState();
    if (widget.haptic) HapticFeedback.mediumImpact();
    _c.forward();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.maybeOf(context)?.disableAnimations ?? false;
    if (reduce) _c.value = 1;
    return Semantics(
      label: 'Success',
      child: SizedBox(
        width: widget.size * 1.5,
        height: widget.size * 1.5,
        child: AnimatedBuilder(
          animation: _c,
          builder: (context, _) {
            final pop = Curves.elasticOut.transform(math.min(1, _c.value / 0.7));
            final ring = Curves.easeOut.transform(_c.value);
            return Stack(alignment: Alignment.center, children: [
              Opacity(
                opacity: (1 - ring).clamp(0.0, 1.0),
                child: Container(
                  width: widget.size * (0.9 + 0.6 * ring),
                  height: widget.size * (0.9 + 0.6 * ring),
                  decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: DropColors.success, width: 4)),
                ),
              ),
              Transform.scale(
                scale: pop,
                child: Container(
                  width: widget.size,
                  height: widget.size,
                  decoration: BoxDecoration(color: DropColors.success, shape: BoxShape.circle, boxShadow: [BoxShadow(color: DropColors.success.withValues(alpha: 0.35), blurRadius: 24, spreadRadius: 2)]),
                  child: Icon(Icons.check_rounded, color: Theme.of(context).colorScheme.onPrimary, size: widget.size * 0.62),
                ),
              ),
            ]);
          },
        ),
      ),
    );
  }
}

/// Driver side: "Collect ₦X in cash" and one big button. After the server accepts it the panel plays the success
/// animation, then calls [onFinished] (automatically after a moment, or at once when the driver taps Done).
class DropCashCollectPanel extends StatefulWidget {
  const DropCashCollectPanel({super.key, required this.amountText, required this.onConfirm, required this.onFinished, this.finishAfter = const Duration(milliseconds: 2200)});

  final String amountText;

  /// Tells the server the cash was collected. Throw to show the message and let the driver try again.
  final Future<void> Function() onConfirm;
  final VoidCallback onFinished;
  final Duration finishAfter;

  @override
  State<DropCashCollectPanel> createState() => _DropCashCollectPanelState();
}

class _DropCashCollectPanelState extends State<DropCashCollectPanel> {
  bool _busy = false;
  bool _done = false;
  String? _error;
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _confirm() async {
    if (_busy || _done) return;
    setState(() { _busy = true; _error = null; });
    try {
      await widget.onConfirm();
      if (!mounted) return;
      setState(() { _busy = false; _done = true; });
      _timer = Timer(widget.finishAfter, () { if (mounted) widget.onFinished(); });
    } catch (e) {
      if (!mounted) return;
      final m = e.toString().replaceFirst('Exception: ', '');
      setState(() { _busy = false; _error = m.isEmpty ? 'Could not confirm. Check your connection and try again.' : m; });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_done) {
      return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Center(child: DropSuccessBurst()),
        const SizedBox(height: 4),
        Text('Cash collected', textAlign: TextAlign.center, key: const Key('cash-collected-title'), style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: DropColors.text(context))),
        const SizedBox(height: 4),
        Text('${widget.amountText} received. Your passenger has been told.', textAlign: TextAlign.center, style: TextStyle(fontSize: 14, color: DropColors.mutedText(context))),
        const SizedBox(height: 14),
        ElevatedButton(
          style: ElevatedButton.styleFrom(backgroundColor: DropColors.success, foregroundColor: Theme.of(context).colorScheme.onPrimary, minimumSize: const Size.fromHeight(52), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
          onPressed: () { _timer?.cancel(); widget.onFinished(); },
          child: const Text('Done', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
        ),
      ]);
    }
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: DropColors.primary.withValues(alpha: 0.10), borderRadius: BorderRadius.circular(14), border: Border.all(color: DropColors.primary, width: 1.2)),
        child: Row(children: [
          Icon(Icons.payments_outlined, color: DropColors.primary),
          const SizedBox(width: 12),
          Expanded(
            child: Text.rich(TextSpan(style: TextStyle(fontSize: 16, color: DropColors.text(context)), children: [
              const TextSpan(text: 'Collect '),
              TextSpan(text: widget.amountText, style: const TextStyle(fontWeight: FontWeight.w900)),
              const TextSpan(text: ' in cash from the passenger.'),
            ])),
          ),
        ]),
      ),
      if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, key: const Key('cash-error'), style: const TextStyle(color: Colors.red, fontSize: 13))),
      const SizedBox(height: 12),
      ElevatedButton(
        style: ElevatedButton.styleFrom(backgroundColor: DropColors.primary, foregroundColor: Theme.of(context).colorScheme.onPrimary, minimumSize: const Size.fromHeight(54), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
        onPressed: _busy ? null : _confirm,
        child: _busy
            ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Theme.of(context).colorScheme.onPrimary))
            : Text(_error == null ? 'Cash collected' : 'Try again', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
      ),
      TextButton(onPressed: _busy ? null : widget.onFinished, child: const Text('Confirm later')),
    ]);
  }
}

/// Passenger side: "Pay your driver in cash" while waiting, and "Cash paid" with the same animation once the driver confirms.
class DropCashPaidCard extends StatelessWidget {
  const DropCashPaidCard({super.key, required this.collected, required this.amountText});

  final bool collected;
  final String amountText;

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 350),
      child: collected
          ? Column(key: const ValueKey('paid'), mainAxisSize: MainAxisSize.min, children: [
              const DropSuccessBurst(size: 84),
              Text('Cash paid', key: const Key('cash-paid-title'), style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: DropColors.text(context))),
              const SizedBox(height: 4),
              Text('$amountText confirmed by your driver. Thank you!', textAlign: TextAlign.center, style: TextStyle(fontSize: 14, color: DropColors.mutedText(context))),
            ])
          : Container(
              key: const ValueKey('waiting'),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: Colors.amber.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.amber.shade700)),
              child: Row(children: [
                Icon(Icons.payments_outlined, color: Colors.amber.shade800),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('Pay your driver $amountText in cash', key: const Key('cash-waiting-title'), style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: DropColors.text(context))),
                    const SizedBox(height: 2),
                    Text('This screen updates when your driver confirms they have received it.', style: TextStyle(fontSize: 13, color: DropColors.mutedText(context))),
                  ]),
                ),
                const SizedBox(width: 10),
                const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.2)),
              ]),
            ),
    );
  }
}
