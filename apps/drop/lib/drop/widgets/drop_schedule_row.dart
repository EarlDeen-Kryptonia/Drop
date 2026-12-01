import 'package:flutter/material.dart';

import '../design/drop_design.dart';
import '../services/drop_schedule.dart';

/// "Ride now / Schedule" choice shown on the fares sheet. When a time is chosen it shows that time and lets the
/// passenger change it. The window comes from the server (Admin settings); this widget only asks and shows.
class DropScheduleRow extends StatelessWidget {
  const DropScheduleRow({super.key, required this.scheduledFor, required this.onNow, required this.onPick, this.now});

  final DateTime? scheduledFor;
  final VoidCallback onNow;
  final VoidCallback onPick;
  final DateTime? now; // for tests

  @override
  Widget build(BuildContext context) {
    final at = scheduledFor;
    return Row(children: [
      ChoiceChip(key: const Key('schedule_now'), label: const Text('Ride now'), selected: at == null, onSelected: (_) => onNow()),
      const SizedBox(width: 8),
      ChoiceChip(
        key: const Key('schedule_later'),
        avatar: const Icon(Icons.event_outlined, size: 18),
        label: Text(at == null ? 'Schedule' : DropSchedule.when(at, now ?? DateTime.now())),
        selected: at != null,
        onSelected: (_) => onPick(),
      ),
    ]);
  }
}

/// Asks for a date, then a time, and returns a pickup moment inside the allowed window, or null if the person backs out.
Future<DateTime?> dropPickPickupTime(BuildContext context, {required int minNoticeMinutes, required int maxDaysAhead, DateTime? initial}) async {
  final now = DateTime.now();
  final first = DropSchedule.earliest(now, minNoticeMinutes);
  final last = DropSchedule.latest(now, maxDaysAhead);
  final start = (initial != null && !initial.isBefore(first) && !initial.isAfter(last)) ? initial : first;
  final date = await showDatePicker(context: context, initialDate: start, firstDate: DateTime(first.year, first.month, first.day), lastDate: last, helpText: 'Pickup date');
  if (date == null || !context.mounted) return null;
  final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(start), helpText: 'Pickup time');
  if (time == null) return null;
  return DateTime(date.year, date.month, date.day, time.hour, time.minute);
}
