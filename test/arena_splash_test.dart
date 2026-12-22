import 'package:arenaflow/core/widgets/arena_splash.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final size in [const Size(320, 640), const Size(640, 280)]) {
    testWidgets('ArenaFlow startup fits $size without a forced delay', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(size);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        const MaterialApp(
          home: MediaQuery(
            data: MediaQueryData(
              disableAnimations: true,
              textScaler: TextScaler.linear(2),
            ),
            child: ArenaSplash(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('ArenaFlow'), findsOneWidget);
      expect(find.byType(Image), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      expect(find.byType(ArenaSplash), findsNothing);
    });
  }
}
