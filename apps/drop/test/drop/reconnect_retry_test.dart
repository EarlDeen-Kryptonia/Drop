import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:drop/service/net/connectivity_service.dart';
import 'package:drop/service/net/reconnect_retry.dart';

void main() {
  testWidgets('retries by itself when the connection comes back, only while an error is showing', (tester) async {
    final svc = ConnectivityService();
    var error = true;
    var retries = 0;
    final r = ReconnectRetry(hasError: () => error, retry: () => retries++, service: svc);

    svc.recoveries.value++; // the connection came back
    expect(retries, 1);

    error = false; // the screen loaded fine
    svc.recoveries.value++;
    expect(retries, 1, reason: 'a working screen is never reloaded behind the person\'s back');

    r.dispose();
    error = true;
    svc.recoveries.value++;
    expect(retries, 1, reason: 'a disposed watcher does nothing');
  });

  testWidgets('retries when the app returns from the background with the error page still showing', (tester) async {
    final svc = ConnectivityService();
    var error = true;
    var retries = 0;
    final r = ReconnectRetry(hasError: () => error, retry: () => retries++, service: svc, resumeDelay: const Duration(milliseconds: 100));

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    expect(retries, 0, reason: 'waits briefly so the connection check can finish first');
    await tester.pump(const Duration(milliseconds: 150));
    expect(retries, 1);

    // The recovery already fixed it before the delay ended: no second load.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    error = false;
    await tester.pump(const Duration(milliseconds: 150));
    expect(retries, 1);
    r.dispose();
  });
}
