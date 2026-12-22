import 'package:arenaflow/sports/commands.dart';
import 'package:arenaflow/sports/domain.dart';
import 'package:arenaflow/sports/forms.dart';
import 'package:arenaflow/sports/repository.dart';
import 'package:arenaflow/sports/schedule.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class StoreStub extends Fake implements FirebaseFirestore {}

class CommandStub implements CommandClient {
  String? path;
  Fields? data;
  bool? updated;
  @override
  Future<Fields> send(
    String path,
    Fields body, {
    bool patch = false,
    bool put = false,
    bool emptyBody = false,
  }) async {
    this.path = path;
    data = body;
    updated = patch;
    return {};
  }

  @override
  Future<Fields> get(String path) async => {};

  @override
  Future<Fields?> lookupOperation(Sport sport, String key) async => null;
}

void main() {
  test('supported zones round trip through UTC across midnight', () {
    final utc = DateTime.utc(2027, 3, 31, 20, 59);
    for (final zone in zones.keys) {
      expect(instant(wall(utc, zone), zone), utc);
    }
    expect(wall(utc, 'Asia/Kolkata'), DateTime.utc(2027, 4, 1, 2, 29));
  });
  for (final sport in Sport.values) {
    testWidgets('$sport keeps stable player ID during a jersey change', (
      t,
    ) async {
      final client = CommandStub();
      final repo = SportsRepository(StoreStub(), 'owner', sport, client);
      final record = EditRecord('permanent', {
        'displayName': 'Robin',
        'sport': sport.name,
        'role': sport.roles.last,
        'jerseyNumber': 7,
        'revision': 3,
      });
      await t.pumpWidget(
        MaterialApp(
          home: EntryPage(repo, EntryKind.player, team: 'team', record: record),
        ),
      );
      expect(find.text(sport.roles.last), findsOneWidget);
      await t.enterText(find.byType(TextFormField).at(1), '10');
      await t.tap(find.text('Save'));
      await t.pump();
      expect(client.path, 'sports/${sport.name}/teams/team/players/permanent');
      expect(client.updated, true);
      expect(client.data, {
        'displayName': 'Robin',
        'role': sport.roles.last,
        'jerseyNumber': 10,
        'revision': 3,
      });
      await repo.archive('team', record);
      expect(client.path, endsWith('/permanent/archive'));
      expect(client.data, {'revision': 3});
    });
    testWidgets(
      '$sport preserves schedule, settings and revision while editing',
      (t) async {
        final client = CommandStub();
        final repo = SportsRepository(StoreStub(), 'owner', sport, client);
        final start = DateTime.now().toUtc().add(const Duration(days: 9));
        final end = start.subtract(const Duration(days: 1));
        final record = EditRecord('cup', {
          'name': 'Local Cup',
          'venue': 'Pune',
          'capacity': 12,
          'timeZone': 'Asia/Dubai',
          'config': sport.defaults,
          'startsAt': Timestamp.fromDate(start),
          'registrationDeadline': Timestamp.fromDate(end),
          'revision': 2,
        });
        await t.pumpWidget(
          MaterialApp(home: EntryPage(repo, EntryKind.draft, record: record)),
        );
        await t.enterText(find.byType(TextFormField).at(1), 'Mumbai');
        await t.pumpAndSettle();
        await t.ensureVisible(find.text('Save'));
        await t.pumpAndSettle();
        await t.tap(find.text('Save'));
        await t.pump();
        expect(client.path, 'sports/${sport.name}/tournaments/cup');
        expect(client.updated, true);
        expect(client.data, {
          'name': 'Local Cup',
          'venue': 'Mumbai',
          'capacity': 12,
          'timeZone': 'Asia/Dubai',
          'config': sport.defaults,
          'startsAt': start.millisecondsSinceEpoch,
          'registrationDeadline': end.millisecondsSinceEpoch,
          'revision': 2,
        });
      },
    );
  }
}
