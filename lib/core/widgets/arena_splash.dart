import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../constants/app_constants.dart';
import 'arena_track.dart';

class ArenaSplash extends StatelessWidget {
  const ArenaSplash({super.key});

  @override
  Widget build(BuildContext context) {
    const background = Color(0xff231c24);
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light.copyWith(
        systemNavigationBarColor: background,
      ),
      child: Scaffold(
        backgroundColor: background,
        body: Stack(
          fit: StackFit.expand,
          children: [
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: Alignment(1, -1),
                  radius: 1.1,
                  colors: [Color(0xffa63822), Color(0xff652b30), background],
                ),
              ),
            ),
            const Positioned(
              top: -70,
              right: -22,
              width: 240,
              height: 340,
              child: Opacity(
                opacity: .65,
                child: CustomPaint(painter: ArenaTrack()),
              ),
            ),
            const Positioned(
              bottom: -90,
              left: -40,
              width: 240,
              height: 340,
              child: RotatedBox(
                quarterTurns: 2,
                child: Opacity(
                  opacity: .23,
                  child: CustomPaint(painter: ArenaTrack()),
                ),
              ),
            ),
            SafeArea(
              child: LayoutBuilder(
                builder: (context, box) {
                  final compact = box.maxHeight < 340;
                  final side = compact ? 64.0 : 96.0;
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 28),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (!compact) const SizedBox(height: 100),
                            ClipRRect(
                              borderRadius: BorderRadius.circular(side * .22),
                              child: Image.asset(
                                'assets/app icon.png',
                                width: side,
                                height: side,
                                cacheWidth: 384,
                                excludeFromSemantics: true,
                              ),
                            ),
                            const SizedBox(height: 18),
                            const Text(
                              AppConstants.appName,
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 36,
                                fontWeight: FontWeight.w900,
                                letterSpacing: -1.2,
                              ),
                            ),
                            const SizedBox(height: 28),
                            SizedBox(
                              width: 96,
                              child: LinearProgressIndicator(
                                semanticsLabel: 'Starting ArenaFlow',
                                minHeight: 3,
                                value: MediaQuery.disableAnimationsOf(context)
                                    ? 1
                                    : null,
                                color: const Color(0xffffba62),
                                backgroundColor: Colors.white24,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
