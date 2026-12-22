import 'package:arenaflow/core/theme/app_theme.dart';
import 'package:arenaflow/core/widgets/arena_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final theme in [AppTheme.lightTheme, AppTheme.darkTheme]) {
    testWidgets('Narrow screen with larger text in ${theme.brightness}', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(320, 640));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: MediaQuery(
            data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
            child: Scaffold(
              appBar: AppBar(leading: const Center(child: ArenaLogo())),
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    const ArenaBanner(
                      label: 'Tournament management',
                      title: 'Intercity championship',
                      icon: Icons.sports,
                      action: BackButton(),
                    ),
                    const ArenaHeading('Recent events'),
                    ArenaScoreboard(
                      accent: Colors.teal,
                      builder: (context) => Text(
                        '2 – 1',
                        style: Theme.of(context).textTheme.headlineMedium,
                      ),
                    ),
                    const ArenaNotice('Waiting for the next match.'),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      final provider =
          tester.widget<Image>(find.byType(Image)).image as ResizeImage;
      expect(
        (provider.imageProvider as AssetImage).assetName,
        'assets/app icon.png',
      );
      expect(
        tester.widget<Text>(find.text('2 – 1')).style!.color,
        Colors.white,
      );
      expect(tester.takeException(), isNull);
    });
  }
}
