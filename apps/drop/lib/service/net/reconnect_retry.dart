import 'dart:async';

import 'package:flutter/widgets.dart';

import 'connectivity_service.dart';

/// Makes a screen that is showing a "could not load / Try again" page try again by itself, so the person
/// never has to tap. It retries when
///
///  * the connection comes back (the connectivity service goes from a bad state to online), and
///  * the app returns from the background while that page is still showing.
///
/// It does nothing while the screen has no error, so a working screen is never reloaded behind the person's back.
/// Create it in `initState`, call [dispose] in `dispose`.
class ReconnectRetry with WidgetsBindingObserver {
  ReconnectRetry({required this.hasError, required this.retry, ConnectivityService? service, this.resumeDelay = const Duration(milliseconds: 900)})
      : _svc = service ?? ConnectivityService.instance {
    WidgetsBinding.instance.addObserver(this);
    _seen = _svc.recoveries.value;
    _svc.recoveries.addListener(_recovered);
  }

  /// True while the screen is showing its error page.
  final bool Function() hasError;

  /// Loads the screen again (the same thing the Try again button does).
  final void Function() retry;

  final Duration resumeDelay;
  final ConnectivityService _svc;
  int _seen = 0;
  Timer? _later;
  bool _disposed = false;

  void _recovered() {
    if (_svc.recoveries.value == _seen) return;
    _seen = _svc.recoveries.value;
    _go();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    // Give the connectivity check a moment to finish first. If it reports a recovery, that retries sooner and this one finds no error.
    _later?.cancel();
    _later = Timer(resumeDelay, _go);
  }

  void _go() {
    if (_disposed || !hasError()) return;
    retry();
  }

  void dispose() {
    _disposed = true;
    _later?.cancel();
    _svc.recoveries.removeListener(_recovered);
    WidgetsBinding.instance.removeObserver(this);
  }
}
