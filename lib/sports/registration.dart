part of 'home.dart';

class RegistrationPanel extends StatefulWidget {
  final SportsRepository repo;
  final String id;
  final Fields event;
  const RegistrationPanel(this.repo, this.id, this.event, {super.key});
  @override
  State<RegistrationPanel> createState() => _RegistrationState();
}

class _RegistrationState extends State<RegistrationPanel> {
  late final latest = repo
      .history(widget.id)
      .limit(1)
      .snapshots(includeMetadataChanges: true);
  bool busy = false;
  String? message;
  SportsRepository get repo => widget.repo;
  String get route =>
      '${repo.sport.root}/tournaments/${widget.id}/registrations';
  Future<void> run(Future<void> Function() action) async {
    if (busy) return;
    setState(() {
      busy = true;
      message = null;
    });
    try {
      await action();
    } on FormatException catch (e) {
      message = e.message;
    } catch (_) {
      message = 'Unable to confirm. Check your registration history and retry.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> choose(String teamId, [EditRecord? entry]) => run(() async {
    final team = await repo.currentTeam(teamId);
    final rows = await repo
        .roster(teamId, 'active')
        .limit(30)
        .get(const GetOptions(source: Source.server));
    if (!mounted) return;
    final result = await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => SquadEditor(
          repo,
          route,
          team,
          repo.sport.settings(widget.event['config']),
          rows.docs.map(EditRecord.fromRow).toList(),
          entry,
        ),
      ),
    );
    if (result != null) message = result;
  });
  Future<void> withdraw(EditRecord entry) => run(() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Release your place?'),
        content: const Text(
          'Another team can take this place immediately. Re-entry depends on availability.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Keep place'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Withdraw'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await repo.commands.send('$route/${entry.id}/withdraw', {
      'revision': entry.revision,
      'confirm': true,
    });
    message = 'Place released.';
  });
  Future<void> view(String id, int version) => run(() async {
    final data = await repo.snapshot(id, version);
    if (!mounted) return;
    final assignment = data['selection'];
    final starters = assignment['starters'] as List;
    final previous = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        scrollable: true,
        title: Text('Submitted squad · v$version'),
        content: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final p in data['players'])
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text("#${p['jerseyNumber']} ${p['displayName']}"),
                subtitle: Text(
                  [
                    p['role'],
                    if (starters.contains(p['playerId']))
                      'Starter ${starters.indexOf(p['playerId']) + 1}'
                    else
                      'Bench',
                    if (assignment['captain'] == p['playerId']) 'Captain',
                    if (assignment['keeper'] == p['playerId'])
                      'Designated keeper',
                    if (assignment['libero'] == p['playerId'])
                      'Designated libero',
                    if (assignment['bowlers']?.contains(p['playerId']) == true)
                      'Bowling',
                  ].join(' · '),
                ),
              ),
          ],
        ),
        actions: [
          if (version > 1)
            TextButton(
              onPressed: () => Navigator.pop(c, true),
              child: const Text('Previous version'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('Done'),
          ),
        ],
      ),
    );
    if (previous == true && mounted) {
      busy = false;
      await view(id, version - 1);
    }
  });
  @override
  Widget build(BuildContext context) {
    final d = widget.event;
    final settings = repo.sport.settings(d['config']);
    final editable =
        d['cached'] != true &&
        d['status'] == 'open' &&
        (d['registrationDeadline'] as Timestamp).toDate().isAfter(
          DateTime.now(),
        );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        heading(context, 'My registrations'),
        if (message != null) Text(message!),
        if (busy) const LinearProgressIndicator(),
        Pages(repo.history(widget.id), (r) {
          final entry = EditRecord.fromRow(r);
          final canChange =
              editable && r['status'] == 'confirmed' && r['locked'] == false;
          return Card(
            child: Column(
              children: [
                ListTile(
                  title: Text(r['teamName']),
                  subtitle: Text(
                    "${r['locked'] ? 'Locked' : r['status']} · ${r['selectedCount']} players · v${r['rosterVersion']}",
                  ),
                ),
                Wrap(
                  children: [
                    TextButton(
                      onPressed: busy
                          ? null
                          : () => view(r.id, r['rosterVersion']),
                      child: const Text('View squad'),
                    ),
                    if (canChange) ...[
                      TextButton(
                        onPressed: busy
                            ? null
                            : () => choose(r['teamId'], entry),
                        child: const Text('Replace squad'),
                      ),
                      TextButton(
                        onPressed: busy ? null : () => withdraw(entry),
                        child: const Text('Withdraw'),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          );
        }),
        if (editable)
          StreamBuilder(
            stream: latest,
            builder: (context, snapshot) {
              if (!snapshot.hasData ||
                  snapshot.requireData.metadata.isFromCache ||
                  snapshot.requireData.docs.firstOrNull?.data()['status'] ==
                      'confirmed') {
                return const SizedBox.shrink();
              }
              if (d['confirmedCount'] >= d['capacity']) {
                return const Text('All places taken.');
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  heading(context, 'Register a team'),
                  const Text(
                    'One team per owner. Only submitted players enter the tournament.',
                  ),
                  Pages(repo.teams, (r) {
                    final team = Team(
                      repo.sport,
                      r.id,
                      r['name'],
                      r['playerCount'],
                    );
                    final ready = settings.accepts(team);
                    return ListTile(
                      title: Text(team.name),
                      subtitle: Text(
                        ready
                            ? 'Choose squad'
                            : 'Need at least ${settings.side} active players',
                      ),
                      onTap: !ready || busy ? null : () => choose(team.id),
                    );
                  }),
                ],
              );
            },
          ),
      ],
    );
  }
}

class SquadEditor extends StatefulWidget {
  final SportsRepository repo;
  final String route;
  final EditRecord team;
  final Settings settings;
  final List<EditRecord> players;
  final EditRecord? entry;
  const SquadEditor(
    this.repo,
    this.route,
    this.team,
    this.settings,
    this.players,
    this.entry, {
    super.key,
  });
  @override
  State<SquadEditor> createState() => _SquadState();
}

class _SquadState extends State<SquadEditor> {
  final starters = <String>[], bench = <String>[], bowlers = <String>[];
  String? captain, keeper, libero, error;
  bool busy = false;
  Sport get sport => widget.repo.sport;
  Fields get selection => {
    'starters': starters,
    'bench': bench,
    if (sport == Sport.cricket) ...{
      'bowlers': bowlers,
      'captain': captain,
      'keeper': keeper,
    },
    if (sport == Sport.volleyball) 'libero': libero,
  };
  void assign(String id, String group) => setState(() {
    starters.remove(id);
    bench.remove(id);
    bowlers.remove(id);
    if (id == captain) captain = null;
    if (id == keeper) keeper = null;
    if (id == libero) libero = null;
    if (group == 'start') starters.add(id);
    if (group == 'bench') bench.add(id);
  });
  Future<void> submit() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    final entry = widget.entry;
    try {
      final result = await widget.repo.commands.send(
        entry == null ? widget.route : '${widget.route}/${entry.id}/roster',
        {
          'team': {'sport': sport.name, 'id': widget.team.id},
          'sourceRosterVersion': widget.team.fields['rosterVersion'],
          'rulesVersion': 1,
          'selection': selection,
          if (entry != null) 'revision': entry.revision,
        },
        put: entry != null,
      );
      if (mounted) {
        Navigator.pop(context, "Confirmed · squad v${result['rosterVersion']}");
      }
    } on FormatException catch (e) {
      error = e.message;
    } catch (_) {
      error = 'Unable to confirm. Retry this same selection.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final settings = widget.settings;
    final roles = {
      for (final p in widget.players) p.id: p.fields['role'] as String,
    };
    final warning = squadError(settings, selection, roles);
    final cricket = sport == Sport.cricket;
    final rotation = sport == Sport.volleyball;
    return Scaffold(
      appBar: AppBar(title: Text(widget.team.fields['name'])),
      body: SafeArea(
        child: AbsorbPointer(
          absorbing: busy,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              ArenaBanner(
                label: sport.label,
                icon: sport.icon,
                title: widget.entry == null ? 'Select squad' : 'Update squad',
                detail: details(settings),
              ),
              LinearProgressIndicator(
                value: starters.length / settings.side,
                semanticsLabel: 'Starting lineup',
              ),
              const SizedBox(height: 10),
              if (widget.entry != null)
                const Text(
                  'Choose the complete replacement squad. Prior versions stay in your history.',
                ),
              if (widget.entry != null &&
                  widget.entry!.fields['sourceRosterVersion'] !=
                      widget.team.fields['rosterVersion'])
                const Text('The team roster changed since submission.'),
              if (rotation)
                const Text(
                  'Select starters in rotation order. Remove and reselect to move a player to the end.',
                ),
              Text(
                '${starters.length}/${settings.side} starters · ${bench.length} substitutes',
              ),
              if (settings is FootballSettings)
                Text(
                  '${settings.squad - starters.length - bench.length} squad places left',
                ),
              if (settings is CricketSettings)
                Text(
                  '${bowlers.length * settings.bowlerOvers} of ${settings.overs} overs covered',
                ),
              const ArenaHeading("Select players"),
              for (final p in widget.players)
                Card(
                  color: starters.contains(p.id)
                      ? Theme.of(
                          context,
                        ).colorScheme.primaryContainer.withValues(alpha: .35)
                      : null,
                  child: Padding(
                    padding: const EdgeInsets.all(10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            ArenaBadge(
                              Icons.person_outline,
                              number: p.fields['jerseyNumber'],
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                "${p.fields['displayName']} · ${p.fields['role']}",
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                            ),
                          ],
                        ),
                        Wrap(
                          spacing: 6,
                          children: [
                            ChoiceChip(
                              label: Text(
                                rotation && starters.contains(p.id)
                                    ? 'Position ${starters.indexOf(p.id) + 1}'
                                    : 'Starter',
                              ),
                              selected: starters.contains(p.id),
                              onSelected: (v) => assign(p.id, v ? 'start' : ''),
                            ),
                            if (!cricket)
                              ChoiceChip(
                                label: const Text('Bench'),
                                selected: bench.contains(p.id),
                                onSelected: (v) =>
                                    assign(p.id, v ? 'bench' : ''),
                              ),
                            if (cricket && starters.contains(p.id)) ...[
                              ChoiceChip(
                                label: const Text('Captain'),
                                selected: captain == p.id,
                                onSelected: (v) =>
                                    setState(() => captain = v ? p.id : null),
                              ),
                              if (p.fields['role'] == 'Wicketkeeper')
                                ChoiceChip(
                                  label: const Text('Keeper'),
                                  selected: keeper == p.id,
                                  onSelected: (v) =>
                                      setState(() => keeper = v ? p.id : null),
                                ),
                              if ([
                                'Bowler',
                                'All-rounder',
                              ].contains(p.fields['role']))
                                FilterChip(
                                  label: const Text('Bowling'),
                                  selected: bowlers.contains(p.id),
                                  onSelected: (v) => setState(() {
                                    if (v) {
                                      bowlers.add(p.id);
                                    } else {
                                      bowlers.remove(p.id);
                                    }
                                  }),
                                ),
                            ],
                            if (rotation &&
                                bench.contains(p.id) &&
                                p.fields['role'] == 'Libero')
                              ChoiceChip(
                                label: const Text('Designate libero'),
                                selected: libero == p.id,
                                onSelected: (v) =>
                                    setState(() => libero = v ? p.id : null),
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              if (warning != null)
                ArenaNotice(warning, icon: Icons.warning_amber_rounded),
              if (error != null) Text(error!),
              if (busy) const LinearProgressIndicator(),
              FilledButton(
                onPressed: warning == null && !busy ? submit : null,
                child: Text(
                  widget.entry == null
                      ? 'Confirm free registration'
                      : 'Confirm replacement',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
