import '../core/widgets/arena_ui.dart';
import '../core/widgets/arena_track.dart';
import 'commands.dart';
import 'scoring/play_history.dart';
import 'schedule.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../data/services/firebase/firebase_service.dart';
import '../data/models/auth/user_model.dart';
import '../presentation/blocs/auth/auth_bloc.dart';
import '../presentation/blocs/theme/theme_cubit.dart';
import '../presentation/views/organizer/organizer_page.dart';
import 'domain.dart';
import 'repository.dart';
import 'forms.dart';
import 'bracket.dart';
import 'squad.dart';
import 'scoring/football_scoring.dart';
import 'scoring/volleyball_scoring.dart';
import 'scoring/basketball_scoring.dart';
import 'scoring/cricket_scoring.dart';
import 'scoring/scoring_shell.dart';
part 'home_components.dart';
part 'registration.dart';
part 'management.dart';
part 'competition.dart';

extension SportStyle on Sport {
  IconData get icon => switch (this) {
    Sport.football => Icons.sports_soccer,
    Sport.cricket => Icons.sports_cricket,
    Sport.basketball => Icons.sports_basketball,
    Sport.volleyball => Icons.sports_volleyball,
  };
  Color get accent => switch (this) {
    Sport.football => const Color(0xFF2A7B6F),
    Sport.cricket => const Color(0xFFC84B31),
    Sport.basketball => const Color(0xFFD97706),
    Sport.volleyball => const Color(0xFF9D3C5C),
  };
}

void open(BuildContext context, Widget page) =>
    Navigator.push(context, MaterialPageRoute(builder: (_) => page));
String date(BuildContext c, Timestamp t) =>
    MaterialLocalizations.of(c).formatMediumDate(t.toDate());

class SportsHome extends StatefulWidget {
  const SportsHome({super.key});
  @override
  State<SportsHome> createState() => _HomeState();
}

class _HomeState extends State<SportsHome> {
  Sport? selected;
  late final user = (context.read<AuthBloc>().state as AuthAuthenticated).user;
  late final db = context.read<FirebaseService>().firestore;
  late final commands = LocalCommands(
    context.read<FirebaseService>().auth,
    user.uid,
  );
  SportsRepository repo(Sport s) => SportsRepository(db, user.uid, s, commands);
  @override
  Widget build(BuildContext context) {
    final sport = selected;
    final palette = Theme.of(context).colorScheme;
    final dark = palette.brightness == Brightness.dark;
    return Scaffold(
      backgroundColor: dark
          ? palette.surfaceContainerLowest
          : Theme.of(context).scaffoldBackgroundColor,
      appBar: AppBar(
        centerTitle: false,
        automaticallyImplyLeading: false,
        toolbarHeight: 70,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        backgroundColor: palette.surface,
        foregroundColor: palette.onSurface,
        shape: Border(bottom: BorderSide(color: palette.outline)),
        title: Row(
          children: [
            const ArenaLogo(),
            const SizedBox(width: 10),
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  'ArenaFlow',
                  style: TextStyle(
                    fontSize: 23,
                    color: palette.onSurface,
                    letterSpacing: -.8,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Change theme',
            onPressed: () => context.read<ThemeCubit>().toggle(),
            icon: Icon(
              dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
            ),
          ),
          IconButton(
            tooltip: 'Sign out',
            onPressed: () =>
                context.read<AuthBloc>().add(AuthLogoutRequested()),
            icon: const Icon(Icons.logout_rounded),
          ),
          const SizedBox(width: 6),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 840),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(18, 18, 18, 30),
              children: [
                HomeHeader(
                  name: user.name,
                  approval: user.isOrganizer
                      ? user.approvedSports
                            .map((s) => Sport.values.byName(s).label)
                            .join(', ')
                      : null,
                  onAccess: () => open(context, const OrganizerPage()),
                ),
                _homeSection(
                  'Sports',
                  trailing: sport == null
                      ? null
                      : TextButton.icon(
                          icon: const Icon(Icons.apps, size: 18),
                          label: const Text('All sports'),
                          onPressed: () => setState(() => selected = null),
                        ),
                ),
                SportTiles(
                  selected: sport,
                  onSelect: (s) =>
                      setState(() => selected = s == sport ? null : s),
                ),
                if (sport == null)
                  Column(
                    key: const ValueKey('all-sports'),
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _homeSection('All events'),
                      Pages(
                        db
                            .collection('publicEvents')
                            .where('visibility', isEqualTo: 'public')
                            .orderBy('startsAt'),
                        (r) => eventCard(
                          context,
                          repo(Sport.values.byName(r['sport'])),
                          r,
                        ),
                      ),
                      _homeSection('Organizers'),
                      Pages(
                        db
                            .collection('organizerProfiles')
                            .where('active', isEqualTo: true),
                        (r) => Card(
                          shape: _panelShape(context),
                          elevation: 0,
                          child: ListTile(
                            leading: const ArenaBadge(Icons.badge_outlined),
                            title: Text(r['displayName']),
                            subtitle: Text(
                              (r.data()['approvedSports'] as List? ??
                                      [r.data()['sport']])
                                  .join(' • '),
                            ),
                          ),
                        ),
                      ),
                    ],
                  )
                else
                  Column(
                    key: ValueKey(sport),
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 18),
                      SportPanel(repo(sport), user),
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

Widget heading(BuildContext context, String text) => ArenaHeading(text);

class SportPanel extends StatelessWidget {
  final SportsRepository repo;
  final UserModel user;
  const SportPanel(this.repo, this.user, {super.key});
  @override
  Widget build(BuildContext c) {
    final sport = repo.sport;
    final manage = user.isOrganizer && user.approvedSports.contains(sport.name);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 10,
          children: [
            FilledButton.icon(
              onPressed: () => open(c, EntryPage(repo, EntryKind.team)),
              icon: const Icon(Icons.group_add),
              label: const Text('Create team'),
            ),
            if (manage && localCommands)
              OutlinedButton(
                onPressed: () => open(c, EntryPage(repo, EntryKind.draft)),
                child: const Text('New tournament'),
              ),
          ],
        ),
        heading(c, 'My ${sport.name} teams'),
        Pages(
          repo.teams,
          (r) => Card(
            child: ListTile(
              leading: ArenaBadge(sport.icon),
              title: Text(r['name']),
              subtitle: Text('${r['playerCount']} players'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => open(c, Roster(repo, r)),
            ),
          ),
        ),
        if (manage) ManagedEvents(repo),
        heading(c, '${sport.label} events'),
        Pages(repo.events, (r) => eventCard(c, repo, r)),
      ],
    );
  }
}

String details(Settings s) =>
    s.toMap().entries.map((e) => '${caption(e.key)} ${e.value}').join(' • ');
Widget eventCard(BuildContext c, SportsRepository repo, SportRow r) =>
    HomeEventTile(
      repo.sport,
      r.data(),
      () => open(c, EventPage(repo, r['tournamentId'])),
    );

class Roster extends StatelessWidget {
  final SportsRepository repo;
  final SportRow team;
  const Roster(this.repo, this.team, {super.key});
  @override
  Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(title: Text('${repo.sport.label} roster')),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          StreamBuilder(
            stream: team.reference.snapshots(),
            builder: (_, snap) => ArenaBanner(
              label: '${repo.sport.label} roster',
              icon: repo.sport.icon,
              title: snap.data?.data()?['name'] ?? team['name'],
              detail:
                  "${snap.data?.data()?['playerCount'] ?? team['playerCount']}/30 active players",
              action: IconButton(
                color: Colors.white,
                tooltip: 'Rename team',
                icon: const Icon(Icons.edit),
                onPressed: () => open(
                  c,
                  EntryPage(
                    repo,
                    EntryKind.team,
                    record: EditRecord.fromRow(team),
                  ),
                ),
              ),
            ),
          ),
          if (localCommands)
            FilledButton(
              onPressed: () =>
                  open(c, EntryPage(repo, EntryKind.player, team: team.id)),
              child: const Text('Add player'),
            ),
          PlayerList(repo, team.id),
        ],
      ),
    ),
  );
}

class EventPage extends StatefulWidget {
  final SportsRepository repo;
  final String id;
  final Fields? preview;
  const EventPage(this.repo, this.id, {super.key, this.preview});
  @override
  State<EventPage> createState() => _EventState();
}

class _EventState extends State<EventPage> {
  late final event = widget.preview == null
      ? widget.repo.event(widget.id)
      : Stream<Fields>.value(widget.preview!);
  int tab = 0;

  @override
  Widget build(BuildContext c) {
    final repo = widget.repo;
    final sport = repo.sport;
    return Scaffold(
      appBar: AppBar(title: Text('${sport.label} event')),
      body: SafeArea(
        child: StreamBuilder(
          stream: event,
          builder: (_, snap) {
            if (snap.hasError) {
              return const Center(
                child: Text('Event unavailable. Check your connection.'),
              );
            }
            if (!snap.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            final d = snap.requireData;
            final settings = sport.settings(d['config']);
            final hasBracket = d['bracketPublished'] == true;
            return DeadlineView(
              d,
              (_) => ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (widget.preview != null)
                    const Text('Participant preview • Unpublished'),
                  if (d['cached'] == true)
                    const Text('Cached event • Waiting for server'),
                  ArenaBanner(
                    label: '${sport.label} tournament',
                    title: d['name'],
                    icon: sport.icon,
                    detail: d['venue'],
                  ),
                  championBanner(c, d),
                  if (widget.preview == null && hasBracket) ...[
                    const SizedBox(height: 12),
                    SegmentedButton<int>(
                      style: SegmentedButton.styleFrom(
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      segments: const [
                        ButtonSegment(value: 0, label: Text('Overview')),
                        ButtonSegment(value: 1, label: Text('Bracket')),
                        ButtonSegment(value: 2, label: Text('Schedule')),
                      ],
                      selected: {tab},
                      onSelectionChanged: (s) => setState(() => tab = s.first),
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (tab == 0 || !hasBracket || widget.preview != null) ...[
                    const SizedBox(height: 4),
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: Theme.of(c).colorScheme.surface,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: Theme.of(c).colorScheme.outline,
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const ArenaHeading('Event details'),
                          EventFacts(d),
                          const Divider(height: 28),
                          const Text(
                            'Single elimination',
                            style: TextStyle(fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            details(settings),
                            style: Theme.of(c).textTheme.bodyMedium,
                          ),
                          if (widget.preview == null && !hasBracket) ...[
                            const SizedBox(height: 8),
                            const Text('Bracket not published yet'),
                          ],
                        ],
                      ),
                    ),
                    if (widget.preview == null && localCommands) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: Theme.of(c).colorScheme.surface,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: Theme.of(c).colorScheme.outline,
                          ),
                        ),
                        child: RegistrationPanel(repo, widget.id, d),
                      ),
                    ],
                  ] else if (tab == 1)
                    LiveBracketLoader(
                      repo: repo,
                      tournamentId: widget.id,
                      event: d,
                    )
                  else
                    LiveBracketLoader(
                      repo: repo,
                      tournamentId: widget.id,
                      event: d,
                      scheduleTab: true,
                    ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}

class Pages extends StatefulWidget {
  final Listing query;
  final Widget Function(SportRow) render;
  const Pages(this.query, this.render, {super.key});
  @override
  State<Pages> createState() => _PagesState();
}

class _PagesState extends State<Pages> {
  final cursors = <SportRow>[];
  late Stream<QuerySnapshot<Fields>> stream = watch();
  Stream<QuerySnapshot<Fields>> watch() =>
      (cursors.isEmpty
              ? widget.query
              : widget.query.startAfterDocument(cursors.last))
          .limit(11)
          .snapshots(includeMetadataChanges: true);
  @override
  void didUpdateWidget(Pages old) {
    super.didUpdateWidget(old);
    if (old.query != widget.query) {
      cursors.clear();
      stream = watch();
    }
  }

  Widget row(SportRow r) {
    try {
      return widget.render(r);
    } catch (_) {
      return const Text('Unsupported record');
    }
  }

  @override
  Widget build(BuildContext c) => StreamBuilder(
    key: ObjectKey(stream),
    stream: stream,
    builder: (_, s) {
      if (s.hasError) {
        return TextButton(
          onPressed: () => setState(() => stream = watch()),
          child: const Text('Unable to load. Retry'),
        );
      }
      if (!s.hasData) return const LinearProgressIndicator();
      final rows = s.requireData.docs;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (s.requireData.metadata.isFromCache)
            const Text('Cached data • Waiting for server'),
          if (s.requireData.metadata.hasPendingWrites)
            const Text('Saving changes…'),
          if (rows.isEmpty)
            const ArenaNotice('Nothing here yet', icon: Icons.inbox_outlined),
          for (final r in rows.take(10)) row(r),
          Wrap(
            children: [
              if (cursors.isNotEmpty)
                TextButton(
                  onPressed: () => setState(() {
                    cursors.removeLast();
                    stream = watch();
                  }),
                  child: const Text('Previous'),
                ),
              if (rows.length > 10)
                TextButton(
                  onPressed: () => setState(() {
                    cursors.add(rows[9]);
                    stream = watch();
                  }),
                  child: const Text('Next'),
                ),
            ],
          ),
        ],
      );
    },
  );
}

Widget scoreCard(BuildContext c, Sport sport, Fields r) {
  if (r['sport'] != sport.name ||
      r['schemaVersion'] != 2 ||
      r['rulesVersion'] != 1 ||
      r['visibility'] != 'public') {
    throw const FormatException('Unsupported fixture');
  }
  final score = r['score'];
  final summary = score == null ? 'Scheduled' : sport.score(score).summary;
  final stats = r['stats'];
  return Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text("${r['status']} • ${date(c, r['scheduledTime'])}"),
          Text(
            "${r['homeName']} vs ${r['awayName']}",
            style: Theme.of(c).textTheme.titleMedium,
          ),
          Text(summary, style: Theme.of(c).textTheme.titleLarge),
          if (r['outcome'] != null) Text(r['outcome']),
          if (stats != null)
            Text(
              sport
                  .stats(stats)
                  .entries
                  .map((e) => '${caption(e.key)} ${e.value}')
                  .join(' • '),
            ),
        ],
      ),
    ),
  );
}
