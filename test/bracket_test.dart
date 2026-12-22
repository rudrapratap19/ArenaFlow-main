import 'dart:convert';
import 'dart:io';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/bracket.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final draws =
      jsonDecode(File('backend/test/draws.json').readAsStringSync()) as List;
  for (final sport in Sport.values) {
    final rows = (draws[sport.index]['matches'] as List).cast<Fields>();
    Bracket decode(List<Fields> matches) =>
        Bracket.parse(sport, 'demo-cup', 1, matches);
    test(
      '$sport decodes unordered backend fixtures without the private manifest',
      () {
        final bracket = decode(rows.reversed.toList());
        expect(bracket.matches.length, [2, 4, 7, 15][sport.index]);
        expect(bracket.matches.last.next, isNull);
        expect(bracket.matches.first.ready, isTrue);
        if (sport == Sport.cricket) {
          final semis = bracket.matches.where((m) => m.round == 2);
          expect(semis.where((m) => m.ready).length, 1);
        }
      },
    );
    test('$sport rejects broken links and mismatched records', () {
      for (final patch in <Fields>[
        {'sport': 'unknown'},
        {'tournamentId': 'other'},
        {'next': null},
        {'rulesVersion': 2},
        {'home': rows.first['away']},
      ]) {
        expect(
          () => decode([
            {...rows.first, ...patch},
            ...rows.skip(1),
          ]),
          throwsFormatException,
        );
      }
      expect(() => decode(rows.skip(1).toList()), throwsFormatException);
    });
  }
}
