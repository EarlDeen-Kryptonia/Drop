import 'dart:typed_data';

import 'package:drop/driver/utils/Extensions/Loader.dart';
import 'package:drop/widgets/drop_car_loader.dart';
import 'package:drop/widgets/drop_car_marker.dart' show DropCarIcon;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('DropCarLoader builds, animates and disposes cleanly', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: Center(child: DropCarLoader(size: 120)))));
    expect(find.byType(DropCarLoader), findsOneWidget);
    expect(find.byType(CustomPaint), findsWidgets);
    expect(tester.hasRunningAnimations, isTrue);
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: SizedBox())));
    expect(tester.hasRunningAnimations, isFalse);
  });

  testWidgets('with reduced motion it shows a still frame and does not animate', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: Center(child: DropCarLoader()))));
    expect(tester.hasRunningAnimations, isFalse);
  });

  testWidgets('DropLoadingOverlay follows the theme, not pure black', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: ThemeData(scaffoldBackgroundColor: const Color(0xFFFFFFFF)),
      home: const DropLoadingOverlay(),
    ));
    final material = tester.widget<Material>(find.descendant(of: find.byType(DropLoadingOverlay), matching: find.byType(Material)).first);
    expect(material.color, const Color(0xFFFFFFFF));
  });

  testWidgets('the old Loader API still works and shows the car at least 56 px wide', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Loader(size: 40, color: Colors.red, value: 0.5))));
    final loader = tester.widget<DropCarLoader>(find.byType(DropCarLoader));
    expect(loader.size, greaterThanOrEqualTo(56));
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: SizedBox())));
  });

  testWidgets('the car map icon renders a PNG of the requested size', (tester) async {
    final Uint8List bytes = (await tester.runAsync(() => DropCarIcon.png(logical: 72, pixelRatio: 2)))!;
    expect(bytes.length, greaterThan(200));
    // PNG signature.
    expect(bytes.sublist(0, 8), [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    // IHDR width/height are big-endian at bytes 16..23.
    final data = ByteData.sublistView(bytes);
    expect(data.getUint32(16), 144);
    expect(data.getUint32(20), 144);
  });
}
