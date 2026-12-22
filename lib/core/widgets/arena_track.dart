import 'package:flutter/material.dart';

class ArenaTrack extends CustomPainter {
  const ArenaTrack();
  @override
  void paint(Canvas canvas, Size size) {
    canvas.clipRect(Offset.zero & size);
    canvas.translate(size.width - 15, size.height * .5);
    canvas.rotate(-.54);
    final lane = Paint()..style = PaintingStyle.stroke;
    for (int i = 0; i < 8; i++) {
      final r = 36.0 + i * 15;
      lane
        ..strokeWidth = i == 4 ? 4 : 1.4
        ..color = i == 4
            ? const Color(0xffffba62)
            : Colors.white.withValues(alpha: .28);
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTRB(-r, -r, 240 + r, r),
          Radius.circular(r),
        ),
        lane,
      );
    }
    for (int i = 0; i < 5; i++) {
      final x = 8 + i * 7.0;
      canvas.drawLine(
        Offset(x, -140),
        Offset(x, -36),
        Paint()
          ..color = Colors.white.withValues(alpha: .34)
          ..strokeWidth = 2,
      );
    }
  }

  @override
  bool shouldRepaint(ArenaTrack oldDelegate) => false;
}
