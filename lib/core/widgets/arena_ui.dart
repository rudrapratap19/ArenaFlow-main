import 'package:flutter/material.dart';
import 'arena_track.dart';

class ArenaLogo extends StatelessWidget {
  const ArenaLogo({super.key, this.size = 38});
  final double size;
  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(size * .22),
    child: Image.asset(
      'assets/app icon.png',
      width: size,
      height: size,
      fit: BoxFit.cover,
      cacheWidth: (size * 4).round(),
      excludeFromSemantics: true,
    ),
  );
}

class ArenaHeading extends StatelessWidget {
  const ArenaHeading(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        children: [
          Container(
            width: 4,
            height: 18,
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.primary,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontSize: 18,
                fontWeight: FontWeight.w800,
                letterSpacing: -.35,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

class ArenaBadge extends StatelessWidget {
  const ArenaBadge(this.icon, {super.key, this.number});
  final IconData icon;
  final int? number;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      width: 40,
      height: 40,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(9),
        color: scheme.primaryContainer,
      ),
      child: number == null
          ? Icon(icon, size: 21, color: scheme.onPrimaryContainer)
          : FittedBox(
              child: Text(
                '$number',
                style: TextStyle(
                  fontWeight: FontWeight.w800,
                  fontSize: 17,
                  color: scheme.onPrimaryContainer,
                ),
              ),
            ),
    );
  }
}

class ArenaNotice extends StatelessWidget {
  const ArenaNotice(
    this.text, {
    super.key,
    this.icon = Icons.info_outline_rounded,
  });
  final String text;
  final IconData icon;
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(14),
      margin: const EdgeInsets.symmetric(vertical: 6),
      decoration: BoxDecoration(
        color: scheme.surface,
        border: Border.all(color: scheme.outline),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Icon(icon, size: 20, color: scheme.onSurfaceVariant),
          const SizedBox(width: 12),
          Expanded(
            child: Text(text, style: Theme.of(context).textTheme.bodyMedium),
          ),
        ],
      ),
    );
  }
}

class ArenaBanner extends StatelessWidget {
  const ArenaBanner({
    super.key,
    required this.label,
    required this.title,
    required this.icon,
    this.detail,
    this.action,
  });
  final String label, title;
  final IconData icon;
  final String? detail;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(bottom: 14),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(12),
      gradient: const LinearGradient(
        colors: [Color(0xff241d24), Color(0xff58262c), Color(0xff9c3726)],
      ),
    ),
    clipBehavior: Clip.antiAlias,
    child: Stack(
      children: [
        const Positioned(
          right: -45,
          top: -38,
          width: 200,
          height: 208,
          child: Opacity(
            opacity: .45,
            child: CustomPaint(painter: ArenaTrack()),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 16, 16, 18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(icon, color: const Color(0xffffbf8b), size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      label.toUpperCase(),
                      style: const TextStyle(
                        color: Color(0xffffd4b1),
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.25,
                      ),
                    ),
                  ),
                  if (action != null)
                    IconTheme(
                      data: const IconThemeData(color: Colors.white),
                      child: action!,
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 22,
                  fontWeight: FontWeight.w800,
                  height: 1.2,
                  letterSpacing: -.5,
                ),
              ),
              if (detail != null) ...[
                const SizedBox(height: 7),
                Text(
                  detail!,
                  style: const TextStyle(
                    color: Color(0xffffeee4),
                    fontSize: 14,
                    height: 1.4,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    ),
  );
}

/// Use a local theme for the scoreboard so badges stay legible in both modes.
class ArenaScoreboard extends StatelessWidget {
  const ArenaScoreboard({
    super.key,
    required this.builder,
    required this.accent,
  });
  final WidgetBuilder builder;
  final Color accent;
  @override
  Widget build(BuildContext context) {
    final base = Theme.of(context);
    final tint = Color.lerp(accent, Colors.white, .65)!;
    final text = base.textTheme.apply(
      bodyColor: Colors.white,
      displayColor: Colors.white,
    );
    return Container(
      clipBehavior: Clip.antiAlias,
      margin: const EdgeInsets.only(bottom: 14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            const Color(0xff211c22),
            Color.lerp(const Color(0xff211c22), accent, .48)!,
          ],
        ),
      ),
      child: Stack(
        children: [
          const Positioned(
            top: -64,
            right: -45,
            width: 200,
            height: 255,
            child: Opacity(
              opacity: .22,
              child: CustomPaint(painter: ArenaTrack()),
            ),
          ),
          Positioned.fill(
            child: Align(
              alignment: Alignment.topCenter,
              child: Container(height: 3, color: accent),
            ),
          ),
          Theme(
            data: base.copyWith(
              textTheme: text.copyWith(
                labelLarge: text.labelLarge?.copyWith(
                  color: tint,
                  fontWeight: FontWeight.w700,
                ),
                headlineSmall: text.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
                headlineMedium: text.headlineMedium?.copyWith(
                  fontWeight: FontWeight.w900,
                  fontSize: 32,
                ),
                headlineLarge: text.headlineLarge?.copyWith(
                  fontWeight: FontWeight.w900,
                  fontSize: 36,
                ),
              ),
              chipTheme: base.chipTheme.copyWith(
                backgroundColor: Colors.white12,
                side: const BorderSide(color: Colors.white30),
                labelStyle: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                  fontSize: 13,
                ),
                iconTheme: const IconThemeData(color: Colors.white),
              ),
            ),
            child: DefaultTextStyle(
              style: const TextStyle(
                fontSize: 14,
                color: Colors.white,
                height: 1.35,
              ),
              child: IconTheme(
                data: IconThemeData(color: tint),
                child: Builder(builder: builder),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class ArenaStatePage extends StatelessWidget {
  const ArenaStatePage(this.message, {super.key, this.actions = const []});
  final String message;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 390),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Center(child: ArenaLogo(size: 56)),
                const SizedBox(height: 20),
                Text(
                  message,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 20),
                ...actions,
                if (actions.isEmpty && Navigator.canPop(context))
                  const Center(child: BackButton()),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
