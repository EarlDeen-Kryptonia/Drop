import 'package:flutter/material.dart';

/// One pickable cancellation reason, as served by the backend (the fault flag is never sent to the app).
class DropCancelReason {
  const DropCancelReason(this.code, this.label);
  final String code;
  final String label;

  static List<DropCancelReason> parse(dynamic raw) {
    if (raw is! List) return const [];
    return [
      for (final x in raw)
        if (x is Map && x['code'] != null && x['label'] != null) DropCancelReason(x['code'].toString(), x['label'].toString()),
    ];
  }
}

/// What the person chose in the cancel sheet.
class DropCancelChoice {
  const DropCancelChoice(this.code, this.note);
  final String? code;
  final String note;
}

/// Bottom sheet that asks for a cancellation reason. Returns null when the person keeps the ride/trip.
/// [feeNote] is the exact fee line (or free-window line) shown above the reasons, when there is one.
Future<DropCancelChoice?> showDropCancelSheet(
  BuildContext context, {
  required String title,
  required String message,
  required List<DropCancelReason> reasons,
  required String keepLabel,
  required String confirmLabel,
  String? feeNote,
}) {
  return showModalBottomSheet<DropCancelChoice>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (c) => _CancelSheet(title: title, message: message, reasons: reasons, keepLabel: keepLabel, confirmLabel: confirmLabel, feeNote: feeNote),
  );
}

class _CancelSheet extends StatefulWidget {
  const _CancelSheet({required this.title, required this.message, required this.reasons, required this.keepLabel, required this.confirmLabel, this.feeNote});
  final String title;
  final String message;
  final List<DropCancelReason> reasons;
  final String keepLabel;
  final String confirmLabel;
  final String? feeNote;

  @override
  State<_CancelSheet> createState() => _CancelSheetState();
}

class _CancelSheetState extends State<_CancelSheet> {
  String? picked;
  final note = TextEditingController();

  @override
  void dispose() {
    note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final needReason = widget.reasons.isNotEmpty;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(widget.title, style: t.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text(widget.message, style: t.textTheme.bodyMedium),
            if (widget.feeNote != null) ...[
              const SizedBox(height: 10),
              Container(
                key: const ValueKey('cancel-fee-note'),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: t.colorScheme.errorContainer.withValues(alpha: 0.55), borderRadius: BorderRadius.circular(12)),
                child: Row(children: [
                  Icon(Icons.info_outline, size: 18, color: t.colorScheme.onErrorContainer),
                  const SizedBox(width: 8),
                  Expanded(child: Text(widget.feeNote!, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onErrorContainer, fontWeight: FontWeight.w600))),
                ]),
              ),
            ],
            if (needReason) ...[
              const SizedBox(height: 14),
              Text('Why are you cancelling?', style: t.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              Flexible(
                child: SingleChildScrollView(
                  child: RadioGroup<String>(
                    groupValue: picked,
                    onChanged: (v) => setState(() => picked = v),
                    child: Column(children: [
                      for (final r in widget.reasons)
                        RadioListTile<String>(
                          key: ValueKey('cancel-reason-${r.code}'),
                          value: r.code,
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          title: Text(r.label),
                        ),
                    ]),
                  ),
                ),
              ),
              if (picked == 'other')
                TextField(
                  key: const ValueKey('cancel-note'),
                  controller: note,
                  maxLength: 200,
                  maxLines: 2,
                  decoration: const InputDecoration(hintText: 'Add a short note (optional)', border: OutlineInputBorder()),
                ),
            ],
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(context), child: Text(widget.keepLabel))),
              const SizedBox(width: 10),
              Expanded(
                child: FilledButton(
                  key: const ValueKey('cancel-confirm'),
                  style: FilledButton.styleFrom(backgroundColor: t.colorScheme.error, foregroundColor: t.colorScheme.onError),
                  onPressed: needReason && picked == null ? null : () => Navigator.pop(context, DropCancelChoice(picked, note.text.trim())),
                  child: Text(widget.confirmLabel),
                ),
              ),
            ]),
          ],
        ),
      ),
    );
  }
}
