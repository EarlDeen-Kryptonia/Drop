import 'package:drop/drop/widgets/drop_courier.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('sender sees the four PIN digits and who to give it to', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: DropDeliveryPinCard(pin: '4827', recipientName: 'Ada'))));
    for (final d in ['4', '8', '2', '7']) {
      expect(find.text(d), findsOneWidget);
    }
    expect(find.textContaining('Give this PIN to Ada'), findsOneWidget);
  });

  testWidgets('driver parcel card shows the parcel and recipient but never a PIN', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: Scaffold(body: DropCourierParcelCard(courier: {
        'delivery_type': 'building',
        'recipient_name': 'Ada Obi',
        'recipient_phone': '+2348091234567',
        'parcel_description': 'Envelope of documents',
        'pin_required': true,
      })),
    ));
    expect(find.textContaining('To building'), findsOneWidget);
    expect(find.text('Envelope of documents'), findsOneWidget);
    expect(find.textContaining('Ada Obi'), findsOneWidget);
    expect(find.textContaining('PIN'), findsNothing);
  });
}
