import '../core/widgets/arena_ui.dart';
import 'schedule.dart';
import 'package:cloud_firestore/cloud_firestore.dart' show Timestamp;
import 'package:flutter/material.dart';
import 'domain.dart';
import 'repository.dart';

String caption(String key) => key == 'side'
    ? 'Players per side'
    : key[0].toUpperCase() +
          key
              .substring(1)
              .replaceAllMapped(
                RegExp('[A-Z]'),
                (m) => ' ${m[0]!.toLowerCase()}',
              );

enum EntryKind { team, player, draft }

class EntryPage extends StatefulWidget {
  final SportsRepository repo;
  final EntryKind kind;
  final String? team;
  final EditRecord? record;
  const EntryPage(this.repo, this.kind, {super.key, this.team, this.record});
  @override
  State<EntryPage> createState() => _EntryState();
}

class _EntryState extends State<EntryPage> {
  final form = GlobalKey<FormState>();
  Sport get sport => widget.repo.sport;
  late final Fields config = draft && existing != null
      ? Map<String, dynamic>.from(existing!['config'])
      : sport.defaults;
  Fields? get existing => widget.record?.fields;
  late String role = existing?['role'] ?? sport.roles.first;
  String name = '', venue = '', number = '';
  String? error;
  bool busy = false, dirty = false;
  late String zone = existing?['timeZone'] ?? 'Asia/Kolkata';
  late DateTime start = existing == null
      ? wall(DateTime.now().add(const Duration(days: 7)), zone)
      : wall((existing!['startsAt'] as Timestamp).toDate(), zone);
  late DateTime deadline = existing == null
      ? start.subtract(const Duration(days: 1))
      : wall((existing!['registrationDeadline'] as Timestamp).toDate(), zone);
  Widget dateTile(bool closing) {
    final value = closing ? deadline : start;
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.calendar_month),
      title: Text(closing ? 'Registration deadline' : 'Tournament starts'),
      subtitle: Text(clock(value)),
      onTap: () async {
        final now = wall(DateTime.now(), zone);
        final first = DateTime(now.year, now.month, now.day);
        final last = DateTime(now.year + 10, 12, 31);
        final initial = DateTime(value.year, value.month, value.day);
        final date = await showDatePicker(
          context: context,
          initialDate: initial.isBefore(first)
              ? first
              : initial.isAfter(last)
              ? last
              : initial,
          firstDate: first,
          lastDate: last,
        );
        if (date == null || !mounted) return;
        final time = await showTimePicker(
          context: context,
          initialTime: TimeOfDay.fromDateTime(value),
        );
        if (time == null || !mounted) return;
        final picked = DateTime.utc(
          date.year,
          date.month,
          date.day,
          time.hour,
          time.minute,
        );
        setState(() {
          dirty = true;
          if (closing) {
            deadline = picked;
          } else {
            start = picked;
          }
        });
      },
    );
  }

  bool get player => widget.kind == EntryKind.player;
  bool get draft => widget.kind == EntryKind.draft;
  Future<void> save() async {
    if (!form.currentState!.validate()) return;
    form.currentState!.save();
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final repo = widget.repo;
      if (!draft && !player && widget.record != null) {
        await repo.rename('teams', widget.record!.id, name);
      } else if (player) {
        final input = Player(sport, name, role, int.parse(number));
        if (widget.record == null) {
          await repo.addPlayer(widget.team!, input);
        } else {
          await repo.savePlayer(widget.team!, input, current: widget.record);
        }
      } else if (draft) {
        if (!deadline.isBefore(start) ||
            !instant(deadline, zone).isAfter(DateTime.now())) {
          throw const FormatException(
            'Choose a future deadline before the tournament starts.',
          );
        }
        if (sport == Sport.cricket &&
            config['side'] * config['bowlerOvers'] < config['overs']) {
          throw const FormatException(
            'Increase the bowling limit or reduce overs.',
          );
        }
        await repo.draft(
          name,
          venue,
          instant(start, zone),
          int.parse(number),
          sport.settings(config),
          zone: zone,
          deadline: instant(deadline, zone),
          current: widget.record,
        );
      } else {
        await repo.createTeam(name);
      }
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() {
          busy = false;
          error = e is FormatException
              ? e.message
              : 'Could not save. Check your connection and access.';
        });
      }
    }
  }

  Widget field(
    String label,
    ValueChanged<String> save, {
    int? max,
    String? value,
  }) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: TextFormField(
      initialValue: value,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
      keyboardType: max == null ? TextInputType.text : TextInputType.number,
      onSaved: (v) => save(v!.trim()),
      validator: (v) {
        if (max == null) {
          return (v ?? '').trim().length < 2 || v!.trim().length > 80
              ? 'Enter 2 to 80 characters'
              : null;
        }
        final n = int.tryParse(v ?? '') ?? 0;
        return n < (player ? 1 : 2) || n > max
            ? 'Enter ${player ? 1 : 2} to $max'
            : null;
      },
    ),
  );
  Widget choice(
    String label,
    List<Object> items,
    Object selected,
    ValueChanged<Object> update,
  ) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: DropdownButtonFormField<Object>(
      initialValue: selected,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
      items: [
        for (final v in items) DropdownMenuItem(value: v, child: Text('$v')),
      ],
      onChanged: items.length == 1 ? null : (v) => update(v!),
    ),
  );
  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !dirty && !busy,
    onPopInvokedWithResult: (done, _) async {
      if (done || busy) return;
      final discard = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Discard changes?'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Keep editing'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(c, true),
              child: const Text('Discard'),
            ),
          ],
        ),
      );
      if (discard == true && context.mounted) Navigator.pop(context);
    },
    child: Scaffold(
      appBar: AppBar(title: Text('${sport.label} ${widget.kind.name}')),
      body: SafeArea(
        child: AbsorbPointer(
          absorbing: busy,
          child: Form(
            key: form,
            onChanged: () {
              if (!dirty) setState(() => dirty = true);
            },
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ArenaBanner(
                    label: sport.label,
                    icon: player
                        ? Icons.person_outline_rounded
                        : draft
                        ? Icons.emoji_events_outlined
                        : Icons.groups_outlined,
                    title: player
                        ? (existing == null ? 'Add player' : 'Edit player')
                        : draft
                        ? (existing == null
                              ? 'Create tournament'
                              : 'Edit tournament')
                        : (existing == null ? 'Create team' : 'Rename team'),
                  ),
                  field(
                    player
                        ? 'Player name'
                        : draft
                        ? 'Tournament name'
                        : 'Team name',
                    (v) => name = v,
                    value: existing?[player ? 'displayName' : 'name'],
                  ),
                  if (player) ...[
                    field(
                      'Jersey number',
                      (v) => number = v,
                      max: 99,
                      value: existing?['jerseyNumber']?.toString(),
                    ),
                    choice(
                      'Playing role',
                      sport.roles,
                      role,
                      (v) => role = v as String,
                    ),
                  ],
                  if (draft) ...[
                    field('Venue', (v) => venue = v, value: existing?['venue']),
                    field(
                      'Teams (2 to 16)',
                      (v) => number = v,
                      max: 16,
                      value: existing?['capacity']?.toString() ?? '8',
                    ),
                    choice(
                      'Event time zone',
                      zones.keys.toList(),
                      zone,
                      (v) => setState(() => zone = v as String),
                    ),
                    const ArenaHeading('Schedule'),
                    dateTile(false),
                    dateTile(true),
                    if (sport == Sport.cricket)
                      Text(
                        'Minimum bowlers: ${(config['overs'] / config['bowlerOvers']).ceil()}',
                      ),
                    if (sport == Sport.volleyball)
                      Text('Sets to win: ${config['bestOf'] ~/ 2 + 1}'),
                    const ArenaHeading('Competition rules'),
                    const Text('Free entry • Single elimination'),
                    for (final e in sport.options.entries)
                      choice(
                        caption(e.key),
                        e.value,
                        config[e.key],
                        (v) => setState(() => config[e.key] = v),
                      ),
                  ],
                  if (error != null)
                    Text(
                      error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  if (busy) const LinearProgressIndicator(),
                  FilledButton(
                    onPressed: busy ? null : save,
                    child: Text(
                      busy
                          ? 'Saving…'
                          : draft && widget.record == null
                          ? 'Save private draft'
                          : 'Save',
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
