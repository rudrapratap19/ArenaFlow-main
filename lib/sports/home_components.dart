part of 'home.dart';

const _corners = BorderRadius.all(Radius.circular(10));

ShapeBorder _panelShape(BuildContext context, [Color? color]) =>
    RoundedRectangleBorder(
      borderRadius: _corners,
      side: BorderSide(color: color ?? Theme.of(context).colorScheme.outline),
    );

class HomeHeader extends StatelessWidget {
  final String name;
  final String? approval;
  final VoidCallback onAccess;
  const HomeHeader({
    required this.name,
    required this.approval,
    required this.onAccess,
    super.key,
  });
  @override
  Widget build(BuildContext context) => Container(
    clipBehavior: Clip.antiAlias,
    decoration: const BoxDecoration(
      borderRadius: _corners,
      gradient: LinearGradient(
        colors: [Color(0xff231c24), Color(0xff652b30), Color(0xffcb4e32)],
      ),
    ),
    child: Stack(
      children: [
        const Positioned.fill(child: CustomPaint(painter: ArenaTrack())),
        const Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [
                  Color(0xff231c24),
                  Color(0xd849222c),
                  Color(0x0049222c),
                ],
                stops: [0, .50, .88],
              ),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'WELCOME BACK',
                style: TextStyle(
                  color: Color(0xffffc8ac),
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 1.8,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                name,
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                  fontSize: 23,
                  letterSpacing: -.6,
                  height: 1.2,
                ),
              ),
              const SizedBox(height: 6),
              if (approval != null)
                Text(
                  'Organizer · $approval',
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                  ),
                )
              else
                TextButton.icon(
                  style: TextButton.styleFrom(
                    backgroundColor: const Color(0xfffff5ec),
                    foregroundColor: const Color(0xff592b25),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(6),
                    ),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 10,
                    ),
                  ),
                  onPressed: onAccess,
                  icon: const Icon(Icons.badge_outlined, size: 18),
                  label: const Text(
                    'Organizer access',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
            ],
          ),
        ),
      ],
    ),
  );
}

class SportTiles extends StatelessWidget {
  final Sport? selected;
  final ValueChanged<Sport> onSelect;
  const SportTiles({required this.selected, required this.onSelect, super.key});
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (c, b) {
      final scale = MediaQuery.textScalerOf(c).scale(13) / 13;
      final n = b.maxWidth >= 318 * scale
          ? 4
          : b.maxWidth >= 206 * scale
          ? 2
          : 1;
      final scheme = Theme.of(c).colorScheme;
      return Wrap(
        spacing: 10,
        runSpacing: 10,
        children: [
          for (final s in Sport.values)
            SizedBox(
              width: (b.maxWidth - (n - 1) * 10) / n,
              child: Semantics(
                button: true,
                selected: selected == s,
                child: Material(
                  shape: _panelShape(c, s == selected ? s.accent : null),
                  clipBehavior: Clip.antiAlias,
                  color: s == selected
                      ? scheme.primaryContainer
                      : scheme.surface,
                  child: InkWell(
                    onTap: () => onSelect(s),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        vertical: 11,
                        horizontal: 3,
                      ),
                      child: Column(
                        children: [
                          Icon(
                            s == selected ? Icons.check_circle_rounded : s.icon,
                            size: 27,
                            color: s == selected
                                ? scheme.onPrimaryContainer
                                : Color.lerp(
                                    s.accent,
                                    scheme.brightness == Brightness.dark
                                        ? Colors.white
                                        : Colors.black,
                                    scheme.brightness == Brightness.dark
                                        ? .38
                                        : .07,
                                  ),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            s.label,
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: s == selected
                                  ? scheme.onPrimaryContainer
                                  : scheme.onSurface,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      );
    },
  );
}

Widget _homeSection(String title, {Widget? trailing}) => Padding(
  padding: const EdgeInsets.only(top: 22, bottom: 12),
  child: Row(
    children: [
      Expanded(
        child: Text(
          title,
          style: const TextStyle(
            fontWeight: FontWeight.w800,
            fontSize: 20,
            letterSpacing: -.4,
          ),
        ),
      ),
      if (trailing != null) trailing,
    ],
  ),
);

String _availability(Fields data) {
  final status = registrationStatus(data);
  if (status == 'open' && data['confirmedCount'] >= data['capacity']) {
    return 'full';
  }
  return status;
}

class HomeEventTile extends StatelessWidget {
  final Sport sport;
  final Fields data;
  final VoidCallback onTap;
  const HomeEventTile(this.sport, this.data, this.onTap, {super.key});
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final dark = scheme.brightness == Brightness.dark;
    final accent = Color.lerp(
      sport.accent,
      dark ? Colors.white : Colors.black,
      dark ? .45 : .23,
    )!;
    Widget meta(IconData icon, String label) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 16, color: scheme.onSurfaceVariant),
        const SizedBox(width: 6),
        Flexible(
          child: Text(
            label,
            style: TextStyle(
              fontSize: 13,
              color: scheme.onSurfaceVariant,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ],
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Material(
        color: scheme.surface,
        shape: _panelShape(context),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Wrap(
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          Icon(sport.icon, color: accent, size: 19),
                          Text(
                            sport.label.toUpperCase(),
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              letterSpacing: 1,
                              color: accent,
                              fontSize: 11,
                            ),
                          ),
                          DeadlineView(data, (_) {
                            final status = _availability(data);
                            final tint = status == 'open'
                                ? (dark
                                      ? const Color(0xff85f4d5)
                                      : const Color(0xff08634b))
                                : scheme.onSurfaceVariant;
                            return Container(
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(4),
                                color: tint.withValues(alpha: .09),
                              ),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 4,
                              ),
                              child: Text(
                                ['open', 'closed'].contains(status)
                                    ? 'Registration $status'
                                    : status.toUpperCase(),
                                style: TextStyle(
                                  color: tint,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            );
                          }),
                        ],
                      ),
                    ),
                    Icon(
                      Icons.chevron_right_rounded,
                      color: scheme.onSurfaceVariant,
                    ),
                  ],
                ),
                const SizedBox(height: 7),
                Text(
                  data['name'],
                  style: const TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -.3,
                    height: 1.25,
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 16,
                  runSpacing: 6,
                  children: [
                    meta(Icons.calendar_today_outlined, when(data, 'startsAt')),
                    meta(Icons.place_outlined, data['venue']),
                  ],
                ),
                const SizedBox(height: 6),
                meta(
                  Icons.schedule_rounded,
                  "Deadline · ${when(data, 'registrationDeadline')} · ${data['timeZone']}",
                ),
                const SizedBox(height: 14),
                ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    minHeight: 4,
                    color: accent,
                    backgroundColor: scheme.surfaceContainerHighest,
                    value: data['capacity'] > 0
                        ? (data['confirmedCount'] / data['capacity']).clamp(
                            0.0,
                            1.0,
                          )
                        : 0,
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 18,
                  runSpacing: 6,
                  children: [
                    meta(
                      Icons.groups_outlined,
                      "${data['confirmedCount']}/${data['capacity']} teams",
                    ),
                    meta(Icons.confirmation_number_outlined, 'Free'),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class EventFacts extends StatelessWidget {
  const EventFacts(this.data, {super.key});
  final Fields data;
  @override
  Widget build(BuildContext context) {
    final total = data['capacity'] as int;
    final count = (data['confirmedCount'] as int?) ?? 0;
    Widget line(IconData icon, String value) => Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 19, color: Theme.of(context).colorScheme.primary),
          const SizedBox(width: 10),
          Expanded(child: Text(value)),
        ],
      ),
    );
    return Column(
      children: [
        line(Icons.place_outlined, "${data['venue']} • ${data['timeZone']}"),
        line(Icons.calendar_today_outlined, "Starts ${when(data, 'startsAt')}"),
        line(
          Icons.timer_outlined,
          "Registration deadline ${when(data, 'registrationDeadline')}",
        ),
        line(
          Icons.groups_outlined,
          '${caption(_availability(data))} • $count/$total teams • Free',
        ),
        LinearProgressIndicator(
          value: total > 0 ? (count / total).clamp(0.0, 1.0) : 0,
        ),
        const SizedBox(height: 12),
      ],
    );
  }
}
