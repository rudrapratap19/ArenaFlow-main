import 'package:flutter/material.dart';
import '../domain.dart';

Map<String, Fields> actionTemplates(Sport sport) {
  const side = {'side': 'home'};
  const time = {'minute': 1, 'stoppageMinute': 0};
  const clock = {'secondsLeft': 0};
  const player = {'playerId': null};
  const sub = {...side, 'outPlayerId': null, 'inPlayerId': null};
  const openers = {'strikerId': null, 'nonStrikerId': null, 'bowlerId': null};
  return switch (sport) {
    Sport.football => {
      'goal': {
        ...side,
        ...time,
        'scorerPlayerId': null,
        'assistPlayerId': null,
        'ownGoal': false,
      },
      'card': {...side, ...time, ...player, 'card': 'yellow'},
      'substitution': {...sub, ...time},
      'penalty': {...side, ...player, 'scored': true},
      'period': {'transition': 'endRegulation'},
    },
    Sport.basketball => {
      'shot': {
        ...side,
        ...clock,
        ...player,
        'points': 2,
        'assistPlayerId': null,
      },
      for (final kind in ['rebound', 'foul'])
        kind: {...side, ...clock, ...player},
      'timeout': {...side, ...clock},
      'substitution': {...sub, ...clock},
      'period': {'transition': 'endPeriod'},
    },
    Sport.volleyball => {
      'rally': {'winnerSide': 'home', 'rallyType': 'point', ...player},
      'timeout': {...side},
      'substitution': {...sub},
      for (final kind in ['startMatchServe', 'startNextSet'])
        kind: {'firstServingSide': 'home'},
    },
    Sport.cricket => {
      'delivery': {'extra': 'none', 'runs': 0, 'wicket': null},
      'retire': {'batterId': null, 'nextBatterId': null},
      'selectBowler': {'bowlerId': null},
      'startMatch': {'tossWinnerSide': 'home', 'decision': 'bat', ...openers},
      'startInnings2': {...openers},
      'startSuperOver': {'firstSide': 'home', ...openers},
    },
  };
}

String actionTitle(String key) => key
    .replaceAllMapped(RegExp('[A-Z]'), (m) => ' ${m[0]}')
    .replaceFirstMapped(RegExp('^.'), (m) => m[0]!.toUpperCase());

Future<Fields?> editPlay(
  BuildContext context,
  Sport sport,
  Fields state, {
  Fields? original,
}) async {
  final templates = actionTemplates(sport);
  final kind =
      original?['kind'] as String? ??
      await showDialog<String>(
        context: context,
        builder: (c) => SimpleDialog(
          title: const Text('Append action'),
          children: [
            for (final k in templates.keys)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(c, k),
                child: Text(actionTitle(k)),
              ),
          ],
        ),
      );
  if (!context.mounted || kind == null) return null;
  final draft = <String, dynamic>{
    'kind': kind,
    ...?templates[kind],
    ...?original,
  };
  if (draft['wicket'] != null) {
    draft['wicket'] = Fields.from(draft['wicket'] as Map);
  }
  final teams = {
    for (final s in ['home', 'away']) s: state[s]['teamName'].toString(),
  };
  final players = {
    for (final s in teams.keys)
      for (final p in state[s]['players'])
        p['playerId'].toString():
            '${teams[s]} · #${p['jerseyNumber']} ${p['displayName']}',
  };
  final form = GlobalKey<FormState>();
  return showDialog<Fields>(
    context: context,
    builder: (c) => StatefulBuilder(
      builder: (c, refresh) {
        Widget field(Fields values, String key) {
          final value = values[key];
          final label = actionTitle(key);
          if (value is bool) {
            return SwitchListTile(
              title: Text(label),
              value: value,
              onChanged: (v) => refresh(() => values[key] = v),
            );
          }
          if (value is int) {
            return TextFormField(
              initialValue: '$value',
              decoration: InputDecoration(labelText: label),
              keyboardType: TextInputType.number,
              validator: (s) => (int.tryParse(s ?? '') ?? -1) < 0
                  ? 'Enter a whole number'
                  : null,
              onSaved: (s) => values[key] = int.parse(s!),
            );
          }
          final choices = switch (key) {
            'card' => ['yellow', 'red'],
            'rallyType' => ['point', 'ace', 'kill', 'block', 'error'],
            'extra' => ['none', 'wide', 'noBall', 'bye', 'legBye'],
            'decision' => ['bat', 'bowl'],
            'kind' => [
              'bowled',
              'caught',
              'lbw',
              'runOut',
              'stumped',
              'hitWicket',
            ],
            'transition' =>
              sport == Sport.football
                  ? [
                      'endFirstHalf',
                      'startSecondHalf',
                      'endRegulation',
                      'startExtraFirst',
                      'endExtraFirst',
                      'startExtraSecond',
                      'endExtraTime',
                      'startShootout',
                    ]
                  : ['endPeriod', 'startNextPeriod'],
            _ => <String>[],
          };
          final options = key.endsWith('Id')
              ? {'': 'None', ...players}
              : choices.isEmpty
              ? teams
              : {for (final x in choices) x: actionTitle(x)};
          return DropdownButtonFormField<String>(
            isExpanded: true,
            decoration: InputDecoration(labelText: label),
            initialValue: options.containsKey(value ?? '') ? value ?? '' : null,
            items: [
              for (final e in options.entries)
                DropdownMenuItem(
                  value: e.key,
                  child: Text(e.value, overflow: TextOverflow.ellipsis),
                ),
            ],
            onChanged: (v) => refresh(() => values[key] = v == '' ? null : v),
          );
        }

        return AlertDialog(
          scrollable: true,
          title: Text(actionTitle(kind)),
          content: Form(
            key: form,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final k in draft.keys)
                  if (k != 'kind' && k != 'wicket') field(draft, k),
                if (kind == 'delivery') ...[
                  SwitchListTile(
                    title: const Text('Wicket'),
                    value: draft['wicket'] != null,
                    onChanged: (yes) => refresh(
                      () => draft['wicket'] = yes
                          ? <String, dynamic>{
                              'kind': 'bowled',
                              'outPlayerId': null,
                              'crossed': false,
                              'nextBatterId': null,
                            }
                          : null,
                    ),
                  ),
                  if (draft['wicket'] != null)
                    for (final k in (draft['wicket'] as Fields).keys)
                      field(draft['wicket'], k),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                if (form.currentState!.validate()) {
                  form.currentState!.save();
                  Navigator.pop(c, draft);
                }
              },
              child: const Text('Use action'),
            ),
          ],
        );
      },
    ),
  );
}
