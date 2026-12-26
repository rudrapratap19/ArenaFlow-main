part of 'home.dart';

class ArenaNavigation extends StatelessWidget {
  const ArenaNavigation(this.index, this.select, {super.key});
  final int index;
  final ValueChanged<int> select;
  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final compact =
        MediaQuery.textScalerOf(context).scale(12) > 16 ||
        MediaQuery.sizeOf(context).width < 340;
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: colors.outlineVariant)),
      ),
      child: NavigationBar(
        height: 68,
        backgroundColor: colors.surface,
        indicatorColor: colors.primaryContainer,
        labelBehavior: compact
            ? NavigationDestinationLabelBehavior.onlyShowSelected
            : NavigationDestinationLabelBehavior.alwaysShow,
        selectedIndex: index,
        onDestinationSelected: select,
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home_rounded),
            label: 'Home',
          ),
          NavigationDestination(
            icon: Icon(Icons.explore_outlined),
            selectedIcon: Icon(Icons.explore),
            label: 'Explore',
          ),
          NavigationDestination(
            icon: Icon(Icons.groups_outlined),
            selectedIcon: Icon(Icons.groups),
            label: 'My teams',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline),
            selectedIcon: Icon(Icons.person),
            label: 'Profile',
          ),
        ],
      ),
    );
  }
}

class _Profile extends StatelessWidget {
  const _Profile(this.user, this.organize);
  final UserModel user;
  final VoidCallback organize;
  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ArenaBanner(
          label: user.isOrganizer ? 'Organizer' : 'Participant',
          title: user.name,
          icon: Icons.account_circle_outlined,
          detail: context.read<FirebaseService>().auth.currentUser?.email,
        ),
        const ArenaHeading('Account'),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const ArenaBadge(Icons.badge_outlined),
                title: Text(
                  user.isOrganizer ? 'Manage tournaments' : 'Organizer access',
                ),
                subtitle: Text(
                  user.isOrganizer
                      ? user.approvedSports
                            .map((s) => Sport.values.byName(s).label)
                            .join(' · ')
                      : 'Apply to manage tournaments',
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: organize,
              ),
              const Divider(height: 1),
              SwitchListTile(
                secondary: const ArenaBadge(Icons.dark_mode_outlined),
                value: dark,
                onChanged: (_) => context.read<ThemeCubit>().toggle(),
                title: const Text('Dark mode'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        OutlinedButton.icon(
          icon: const Icon(Icons.logout),
          label: const Text('Sign out'),
          onPressed: () async {
            final ok = await showDialog<bool>(
              context: context,
              builder: (c) => AlertDialog(
                title: const Text('Sign out of ArenaFlow?'),
                actions: [
                  TextButton(
                    onPressed: () => Navigator.pop(c),
                    child: const Text('Cancel'),
                  ),
                  FilledButton(
                    onPressed: () => Navigator.pop(c, true),
                    child: const Text('Sign out'),
                  ),
                ],
              ),
            );
            if (ok == true && context.mounted) {
              context.read<AuthBloc>().add(AuthLogoutRequested());
            }
          },
        ),
      ],
    );
  }
}

class _Discovery extends StatefulWidget {
  final Listing query;
  final SportsRepository Function(Sport) repo;
  final bool explore;
  const _Discovery(this.query, this.repo, this.explore, {super.key});
  @override
  State<_Discovery> createState() => _DiscoveryState();
}

class _DiscoveryState extends State<_Discovery> {
  int filter = 0;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (widget.explore) ...[
        const SizedBox(height: 14),
        Wrap(
          spacing: 8,
          children: [
            for (final (i, label) in const [
              'All',
              'Open',
              'Upcoming',
              'Underway',
            ].indexed)
              ChoiceChip(
                label: Text(label),
                selected: filter == i,
                showCheckmark: false,
                onSelected: (_) => setState(() => filter = i),
              ),
          ],
        ),
        if (filter != 0)
          Row(
            children: [
              Expanded(
                child: Text(
                  'Filtering this page of events',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ),
              TextButton(
                onPressed: () => setState(() => filter = 0),
                child: const Text('Clear filter'),
              ),
            ],
          ),
      ],
      Pages(
        widget.query,
        (r) =>
            eventCard(context, widget.repo(Sport.values.byName(r['sport'])), r),
        page: (rows, render) {
          final active = rows
              .map((r) => r.data())
              .where(
                (d) =>
                    d['competitionStatus'] == 'inProgress' &&
                    d['bracketPublished'] == true &&
                    d['bracketVersion'] is int &&
                    d['tournamentId'] is String &&
                    Sport.values.any((s) => s.name == d['sport']),
              )
              .firstOrNull;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!widget.explore && active != null)
                _LiveSpotlight(
                  widget.repo(Sport.values.byName(active['sport'])),
                  active,
                  key: ValueKey((
                    active['sport'],
                    active['tournamentId'],
                    active['bracketVersion'],
                  )),
                ),
              _homeSection(widget.explore ? 'Tournaments' : 'All events'),
              if (rows.isEmpty)
                const ArenaNotice(
                  'No tournaments here yet.',
                  icon: Icons.event_outlined,
                )
              else
                _EventRows(rows, filter, render),
            ],
          );
        },
      ),
    ],
  );
}

class _LiveSpotlight extends StatefulWidget {
  final SportsRepository repo;
  final Fields event;
  const _LiveSpotlight(this.repo, this.event, {super.key});
  @override
  State<_LiveSpotlight> createState() => _LiveSpotlightState();
}

class _LiveSpotlightState extends State<_LiveSpotlight> {
  late final fixtures = widget.repo
      .publicFixtures(
        widget.event['tournamentId'],
        widget.event['bracketVersion'],
      )
      .limit(30)
      .snapshots(includeMetadataChanges: true);
  @override
  Widget build(BuildContext context) => StreamBuilder(
    stream: fixtures,
    builder: (context, snap) {
      if (!snap.hasData ||
          snap.hasError ||
          snap.requireData.metadata.isFromCache) {
        return const SizedBox.shrink();
      }
      final e = widget.event, s = widget.repo.sport;
      try {
        final bracket = LiveBracket.parse(
          s,
          e['tournamentId'],
          e['bracketVersion'],
          snap.requireData.docs.map((r) => r.data()).toList(),
          expectedCount: e['publishedFixtureCount'],
        );
        final games = bracket.fixtures
            .where((f) => f.status == 'inProgress')
            .toList();
        if (games.isEmpty) return const SizedBox.shrink();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _homeSection(
              'Live now',
              trailing: TextButton(
                onPressed: () =>
                    open(context, EventPage(widget.repo, e['tournamentId'])),
                child: const Text('View event'),
              ),
            ),
            for (final f in games)
              Semantics(
                button: true,
                child: GestureDetector(
                  onTap: () => Navigator.pushNamed(
                    context,
                    '/${s.root}/publicFixtures/${f.id}',
                  ),
                  child: ArenaScoreboard(
                    accent: s.accent,
                    builder: (c) => Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            '●  LIVE   ·   ${e['name']}',
                            style: Theme.of(c).textTheme.labelLarge,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            '${f.homeName} vs ${f.awayName}',
                            style: Theme.of(c).textTheme.titleMedium,
                          ),
                          Text(
                            f.scoreSummary ??
                                f.periodLabel ??
                                'Match in progress',
                            style: Theme.of(c).textTheme.headlineSmall,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        );
      } catch (_) {
        return const SizedBox.shrink();
      }
    },
  );
}

bool eventMatchesFilter(Fields d, int filter, DateTime now) {
  final start = d['startsAt'],
      end = d['registrationDeadline'],
      count = d['confirmedCount'],
      capacity = d['capacity'];
  return switch (filter) {
    1 =>
      d['status'] == 'open' &&
          end is Timestamp &&
          end.toDate().isAfter(now) &&
          count is int &&
          capacity is int &&
          count < capacity,
    2 =>
      start is Timestamp &&
          start.toDate().isAfter(now) &&
          d['status'] != 'cancelled',
    3 => d['competitionStatus'] == 'inProgress',
    _ => true,
  };
}

class _EventRows extends StatefulWidget {
  final List<SportRow> rows;
  final int filter;
  final Widget Function(SportRow) render;
  const _EventRows(this.rows, this.filter, this.render);
  @override
  State<_EventRows> createState() => _EventRowsState();
}

class _EventRowsState extends State<_EventRows> {
  Timer? refresh;
  void schedule() {
    refresh?.cancel();
    if (widget.filter != 1 && widget.filter != 2) return;
    final now = DateTime.now();
    final times =
        widget.rows
            .map(
              (r) =>
                  r.data()[widget.filter == 1
                      ? 'registrationDeadline'
                      : 'startsAt'],
            )
            .whereType<Timestamp>()
            .map((t) => t.toDate())
            .where((t) => t.isAfter(now))
            .toList()
          ..sort();
    if (times.isNotEmpty) {
      refresh = Timer(
        times.first.difference(now) + const Duration(milliseconds: 10),
        () {
          if (mounted) setState(schedule);
        },
      );
    }
  }

  @override
  void initState() {
    super.initState();
    schedule();
  }

  @override
  void didUpdateWidget(_EventRows oldWidget) {
    super.didUpdateWidget(oldWidget);
    schedule();
  }

  @override
  void dispose() {
    refresh?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final visible = widget.rows
        .where((r) => eventMatchesFilter(r.data(), widget.filter, now))
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.rows.isNotEmpty && visible.isEmpty)
          const ArenaNotice('No matching events on this page.'),
        for (final r in visible) widget.render(r),
      ],
    );
  }
}

class ArenaQuickActions extends StatelessWidget {
  final ValueChanged<int> navigate;
  const ArenaQuickActions(this.navigate, {super.key});
  @override
  Widget build(BuildContext context) {
    final stacked =
        MediaQuery.textScalerOf(context).scale(14) > 18 ||
        MediaQuery.sizeOf(context).width < 350;
    final teams = OutlinedButton.icon(
      onPressed: () => navigate(2),
      icon: const Icon(Icons.groups_outlined, size: 18),
      label: const Text('Teams'),
    );
    final events = FilledButton.icon(
      onPressed: () => navigate(1),
      icon: const Icon(Icons.search, size: 18),
      label: const Text('Find events'),
    );
    if (stacked) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [teams, const SizedBox(height: 6), events],
      );
    }
    return Row(
      children: [
        Expanded(child: teams),
        const SizedBox(width: 10),
        Expanded(child: events),
      ],
    );
  }
}

class _OrganizerHub extends StatefulWidget {
  final List<Sport> sports;
  final SportsRepository Function(Sport) repo;
  final Sport? initial;
  const _OrganizerHub(this.sports, this.repo, this.initial);
  @override
  State<_OrganizerHub> createState() => _OrganizerHubState();
}

class _OrganizerHubState extends State<_OrganizerHub> {
  late Sport? selected = widget.sports.contains(widget.initial)
      ? widget.initial
      : widget.sports.firstOrNull;
  @override
  Widget build(BuildContext context) {
    final sport = selected;
    return Scaffold(
      appBar: AppBar(title: const Text('Organizer dashboard')),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (sport == null)
                  const ArenaNotice('No approved sports yet.')
                else ...[
                  ArenaBanner(
                    label: 'Tournament management',
                    title: sport.label,
                    icon: sport.icon,
                    detail: 'Manage registration, fixtures and results.',
                  ),
                  if (widget.sports.length > 1)
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final s in widget.sports)
                          ChoiceChip(
                            label: Text(s.label),
                            selected: s == sport,
                            onSelected: (_) => setState(() => selected = s),
                          ),
                      ],
                    ),
                  if (commandsEnabled)
                    FilledButton.icon(
                      onPressed: () => open(
                        context,
                        EntryPage(widget.repo(sport), EntryKind.draft),
                      ),
                      icon: const Icon(Icons.add),
                      label: const Text('New tournament'),
                    ),
                  ManagedEvents(widget.repo(sport), key: ValueKey(sport)),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
