import 'dart:convert';
import 'dart:io';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/squad.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final cases =
      jsonDecode(File('test/fixtures/squads.json').readAsStringSync()) as List;
  for (final (i, c) in cases.indexed) {
    test('squad $i', () {
      final sport = Sport.values.byName(c['sport']);
      final settings = sport.settings({...sport.defaults, ...c['config']});
      expect(
        squadError(
              settings,
              c['selection'],
              Map<String, String>.from(c['roles']),
            ) ==
            null,
        c['valid'],
      );
      expect(settings.accepts(Team(sport, 'club', 'Club', 22)), isTrue);
    });
  }
}
