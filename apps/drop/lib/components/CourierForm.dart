/// Courier order form rules. Pure Dart, so they can be tested without a screen.
/// The server repeats every check; these only save the sender a round trip.
class CourierForm {
  CourierForm._();

  /// Accepts 0803..., 234803... and +234803...; returns +234803... or null when it is not a phone number.
  static String? phone(String raw) {
    final s = raw.trim().replaceAll(RegExp(r'[\s\-().]'), '');
    if (!RegExp(r'^\+?\d{7,15}$').hasMatch(s)) return null;
    if (RegExp(r'^0\d{10}$').hasMatch(s)) return '+234${s.substring(1)}';
    if (RegExp(r'^234\d{10}$').hasMatch(s)) return '+$s';
    if (s.startsWith('+')) return s;
    return null;
  }

  /// Field name to message. Empty when the form can be sent.
  static Map<String, String> validate({
    required String deliveryType,
    required String pickupAddress,
    required bool pickupResolved,
    required String senderPhone,
    required String dropAddress,
    required bool dropResolved,
    required String recipientName,
    required String recipientPhone,
    required String parcel,
    required String declaredValue,
    required double maxValue,
    required List<String> stops,
    required int maxStops,
    required bool prohibitedConfirmed,
  }) {
    final e = <String, String>{};
    if (deliveryType != 'building' && deliveryType != 'door') e['delivery_type'] = 'Choose To building or To door.';
    if (pickupAddress.trim().isEmpty || !pickupResolved) e['pickup'] = 'Enter a pick-up address we can find.';
    if (phone(senderPhone) == null) e['sender_phone'] = 'Enter a valid phone number for the sender.';
    if (dropAddress.trim().isEmpty || !dropResolved) e['dropoff'] = 'Enter a drop-off address we can find.';
    if (recipientName.trim().length < 2) e['recipient_name'] = 'Enter the recipient\'s name.';
    if (phone(recipientPhone) == null) e['recipient_phone'] = 'Enter a valid phone number for the recipient.';
    if (parcel.trim().length < 3) e['parcel'] = 'Say what you are sending.';
    final v = double.tryParse(declaredValue.trim().isEmpty ? '0' : declaredValue.trim().replaceAll(',', ''));
    if (v == null || v < 0) {
      e['declared_value'] = 'Enter the value of the parcel.';
    } else if (v > maxValue) {
      e['declared_value'] = 'Parcels worth more than ${maxValue.toStringAsFixed(0)} cannot be sent with DROP Courier.';
    }
    if (stops.length > maxStops) e['stops'] = 'You can add up to $maxStops extra stop(s).';
    if (!prohibitedConfirmed) e['prohibited'] = 'Confirm that your parcel has no prohibited items.';
    return e;
  }
}
