import 'package:drop/components/CourierForm.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, String> _check({
  String type = 'door',
  String pickup = 'Wuse',
  bool pickupOk = true,
  String sender = '08031234567',
  String drop = 'Gwarinpa',
  bool dropOk = true,
  String name = 'Ada Obi',
  String recipient = '+2348091234567',
  String parcel = 'Documents',
  String value = '5000',
  double max = 20000,
  List<String> stops = const [],
  int maxStops = 1,
  bool confirmed = true,
}) =>
    CourierForm.validate(
      deliveryType: type,
      pickupAddress: pickup,
      pickupResolved: pickupOk,
      senderPhone: sender,
      dropAddress: drop,
      dropResolved: dropOk,
      recipientName: name,
      recipientPhone: recipient,
      parcel: parcel,
      declaredValue: value,
      maxValue: max,
      stops: stops,
      maxStops: maxStops,
      prohibitedConfirmed: confirmed,
    );

void main() {
  test('phone formats normalise like the server', () {
    expect(CourierForm.phone('0803 123 4567'), '+2348031234567');
    expect(CourierForm.phone('2348031234567'), '+2348031234567');
    expect(CourierForm.phone('+2348031234567'), '+2348031234567');
    expect(CourierForm.phone('abc'), isNull);
    expect(CourierForm.phone('123'), isNull);
  });

  test('a complete form has no errors', () => expect(_check(), isEmpty));

  test('each missing field is reported', () {
    expect(_check(pickup: '').containsKey('pickup'), true);
    expect(_check(pickupOk: false).containsKey('pickup'), true);
    expect(_check(sender: '12').containsKey('sender_phone'), true);
    expect(_check(drop: '').containsKey('dropoff'), true);
    expect(_check(name: '').containsKey('recipient_name'), true);
    expect(_check(recipient: '').containsKey('recipient_phone'), true);
    expect(_check(parcel: '').containsKey('parcel'), true);
    expect(_check(type: 'roof').containsKey('delivery_type'), true);
  });

  test('declared value above the Admin cap is refused, at the cap is fine, empty means zero', () {
    expect(_check(value: '20001').containsKey('declared_value'), true);
    expect(_check(value: '20000').containsKey('declared_value'), false);
    expect(_check(value: '').containsKey('declared_value'), false);
    expect(_check(value: '-5').containsKey('declared_value'), true);
    expect(_check(value: '1,500').containsKey('declared_value'), false);
  });

  test('stops above the Admin maximum and an unconfirmed prohibited list are refused', () {
    expect(_check(stops: ['a', 'b']).containsKey('stops'), true);
    expect(_check(stops: ['a']).containsKey('stops'), false);
    expect(_check(confirmed: false).containsKey('prohibited'), true);
  });
}
