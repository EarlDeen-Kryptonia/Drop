import 'package:flutter/material.dart';
import '../../../widgets/drop_car_loader.dart';


/// Circular Loader Widget
class Loader extends StatefulWidget {
  final Color? color;

  @Deprecated(
      'accentColor is now deprecated and not being used. use defaultLoaderAccentColorGlobal instead')
  final Color? accentColor;
  final Decoration? decoration;
  final int? size;
  final double? value;
  final Animation<Color?>? valueColor;

  Loader({
    this.color,
    this.decoration,
    this.size,
    this.value,
    this.valueColor,
    this.accentColor,
  });

  @override
  LoaderState createState() => LoaderState();
}

class LoaderState extends State<Loader> {
  @override
  void initState() {
    super.initState();
    init();
  }

  init() async {
    //
  }

  @override
  void setState(fn) {
    if (mounted) super.setState(fn);
  }

  @override
  Widget build(BuildContext context) {
    // Every spinner in the app is the Drop car. The old circle/decoration/value options are kept
    // so existing call sites compile, but they no longer change how it looks.
    final double side = (widget.size ?? 72).toDouble().clamp(56.0, 240.0).toDouble();
    return Center(
      child: DropCarLoader(size: side, strokeWidth: side * 0.045),
    );
  }
}
