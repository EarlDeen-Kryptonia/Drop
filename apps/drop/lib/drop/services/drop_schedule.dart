import 'package:intl/intl.dart';

/// Rules for choosing a pickup time. The server enforces the same window, so this only keeps people from picking a time
/// that would be refused. Pure functions so they are tested without a screen.
class DropSchedule {
  DropSchedule._();

  /// Pickup times are offered in steps of this many minutes.
  static const int stepMinutes = 5;

  static DateTime _roundUp(DateTime t) {
    final extra = (stepMinutes - t.minute % stepMinutes) % stepMinutes;
    final r = DateTime(t.year, t.month, t.day, t.hour, t.minute).add(Duration(minutes: extra));
    return r;
  }

  /// The earliest pickup that can be booked: now plus the minimum notice, rounded up to the next step (plus a small
  /// margin so it is still allowed by the time the request reaches the server).
  static DateTime earliest(DateTime now, int minNoticeMinutes) => _roundUp(now.add(Duration(minutes: minNoticeMinutes + 2)));

  /// The latest pickup that can be booked.
  static DateTime latest(DateTime now, int maxDaysAhead) => now.add(Duration(days: maxDaysAhead));

  /// A plain message when [at] is outside the window, or null when it is fine.
  static String? check(DateTime at, DateTime now, {required int minNoticeMinutes, required int maxDaysAhead}) {
    final mins = at.difference(now).inMinutes;
    if (mins < minNoticeMinutes) return 'Choose a time at least $minNoticeMinutes minutes from now.';
    if (at.isAfter(latest(now, maxDaysAhead))) return 'You can book up to $maxDaysAhead day${maxDaysAhead == 1 ? '' : 's'} ahead.';
    return null;
  }

  /// What the server receives: an exact moment in UTC, so the time zone of the phone never changes the booking.
  static String apiTime(DateTime at) => at.toUtc().toIso8601String();

  /// "Today, 3:30 PM", "Tomorrow, 9:00 AM" or "Thu 4 Dec, 9:00 AM".
  static String when(DateTime at, DateTime now) {
    final local = at.toLocal();
    final today = DateTime(now.year, now.month, now.day);
    final day = DateTime(local.year, local.month, local.day);
    final diff = day.difference(today).inDays;
    final clock = DateFormat('h:mm a').format(local);
    if (diff == 0) return 'Today, $clock';
    if (diff == 1) return 'Tomorrow, $clock';
    return '${DateFormat('EEE d MMM').format(local)}, $clock';
  }
}
