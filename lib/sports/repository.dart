import 'commands.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Settings;
import 'domain.dart';

typedef SportRow = QueryDocumentSnapshot<Fields>;
typedef Listing = Query<Fields>;

class EditRecord {
  final String id;
  final Fields fields;
  EditRecord(this.id, Fields data) : fields = Map.unmodifiable(data);
  factory EditRecord.fromRow(SportRow row) => EditRecord(row.id, row.data());
  int get revision => fields['revision'] as int;
}

class SportsRepository {
  final FirebaseFirestore db;
  final String uid;
  final Sport sport;
  final CommandClient commands;
  SportsRepository(this.db, this.uid, this.sport, this.commands);
  CollectionReference<Fields> _collection(String name) =>
      db.doc(sport.root).collection(name);
  Listing _scope(String name) => _collection(
    name,
  ).where('schemaVersion', isEqualTo: 2).where('sport', isEqualTo: sport.name);
  Listing history(String event) => _scope('registrations')
      .where('ownerUid', isEqualTo: uid)
      .where('tournamentId', isEqualTo: event)
      .orderBy('createdAt', descending: true);
  Listing entries(String event) => _collection(
    'tournaments',
  ).doc(event).collection('entries').orderBy('createdAt');
  Future<Fields> snapshot(String id, int version) async => (await _collection(
    'registrations',
  ).doc(id).collection('versions').doc(version.toString()).get()).data()!;
  Future<EditRecord> currentTeam(String team) async => EditRecord(
    team,
    (await _collection(
      'teams',
    ).doc(team).get(const GetOptions(source: Source.server))).data()!,
  );
  Listing get teams => _scope('teams')
      .where('ownerUid', isEqualTo: uid)
      .where('status', isEqualTo: 'active')
      .orderBy('createdAt', descending: true);
  Listing managed(String status) => _scope('tournaments')
      .where('organizerUid', isEqualTo: uid)
      .where('visibility', isEqualTo: 'private')
      .where('status', isEqualTo: status)
      .orderBy('startsAt');
  Listing get events => db
      .collection('publicEvents')
      .where('visibility', isEqualTo: 'public')
      .where('sport', isEqualTo: sport.name)
      .orderBy('startsAt');
  Listing publicFixtures(String id, int bracketVersion) =>
      _scope('publicFixtures')
          .where('visibility', isEqualTo: 'public')
          .where('tournamentId', isEqualTo: id)
          .where('bracketVersion', isEqualTo: bracketVersion)
          .orderBy('round')
          .orderBy('position');
  Listing fixtureSummaries(String id) => _collection(
    'tournaments',
  ).doc(id).collection('fixtureSummaries').orderBy('round').orderBy('position');
  Stream<Fields?> publicFixture(String matchId) {
    if (matchId.isEmpty || matchId.contains('/')) throw const FormatException();
    return _collection(
      'publicFixtures',
    ).doc(matchId).snapshots(includeMetadataChanges: true).map((doc) {
      final data = doc.data();
      if (data == null) return null;
      return {...data, 'cached': doc.metadata.isFromCache};
    });
  }

  Stream<Fields?> myAssignment(String matchId) => _collection('matches')
      .doc(matchId)
      .collection('assignments')
      .doc(uid)
      .snapshots()
      .map((doc) => doc.data());

  Future<Fields> generateDraw(String tournamentId) => commands.send(
    '${sport.root}/tournaments/$tournamentId/draw',
    const {},
    emptyBody: true,
  );
  Future<Fields> publishBracket(
    String tournamentId,
    int revision,
    int bracketVersion,
  ) => commands.send('${sport.root}/tournaments/$tournamentId/publishBracket', {
    'revision': revision,
    'bracketVersion': bracketVersion,
  });
  Future<Fields> scheduleMatch(
    String matchId, {
    required int version,
    required int bracketVersion,
    required DateTime startsAt,
    required DateTime endsAt,
    required String playingArea,
  }) => commands.send('${sport.root}/matches/$matchId/schedule', {
    'version': version,
    'bracketVersion': bracketVersion,
    'startsAt': startsAt.millisecondsSinceEpoch,
    'endsAt': endsAt.millisecondsSinceEpoch,
    'playingArea': playingArea.trim(),
  }, put: true);
  Future<Fields> setScorer(
    String matchId, {
    required int version,
    required String scorerUid,
    required bool assign,
  }) => commands.send('${sport.root}/matches/$matchId/scorer', {
    'version': version,
    'scorerUid': scorerUid.trim(),
    'action': assign ? 'assign' : 'revoke',
  }, put: true);
  Future<Fields> startMatch(String matchId, {required int version}) => commands
      .send('${sport.root}/matches/$matchId/start', {'version': version});
  Future<Fields> markReview(
    String matchId, {
    required int version,
    required String reason,
  }) => commands.send('${sport.root}/matches/$matchId/review', {
    'version': version,
    'reason': reason.trim(),
  });

  // Stage 5 — Live scoring endpoints & bounded spectator queries
  Future<Fields> historyPage(
    String id,
    int version, {
    int? before,
  }) => commands.get(
    '${sport.root}/matches/$id/history?version=$version${before == null ? '' : '&beforeSeq=$before'}',
  );
  Future<Fields> correction(
    String id,
    Fields proposal, {
    String? confirmation,
  }) => commands.send(
    '${sport.root}/matches/$id/${confirmation == null ? "correctionPreview" : "correct"}',
    {...proposal, if (confirmation != null) 'confirmation': confirmation},
  );

  Future<Fields> getScoringState(String matchId) =>
      commands.get('${sport.root}/matches/$matchId/scoringState');
  Future<Fields> confirmLineup(
    String matchId, {
    required int version,
    required String side,
    required List<String> starters,
    required List<String> bench,
  }) => commands.send('${sport.root}/matches/$matchId/lineup', {
    'version': version,
    'side': side,
    'starters': starters,
    'bench': bench,
  });
  Future<Fields> postScoringEvent(
    String matchId, {
    required int version,
    required Fields action,
  }) => commands.send('${sport.root}/matches/$matchId/events', {
    'version': version,
    'action': action,
  });
  Future<Fields> voidScoringEvent(
    String matchId, {
    required int seq,
    required int version,
    required String reason,
  }) => commands.send('${sport.root}/matches/$matchId/events/$seq/void', {
    'version': version,
    'reason': reason.trim(),
  });
  Future<Fields> amendScoringEvent(
    String matchId, {
    required int seq,
    required int version,
    required String reason,
    required Fields action,
  }) => commands.send('${sport.root}/matches/$matchId/events/$seq/amend', {
    'version': version,
    'reason': reason.trim(),
    'action': action,
  });
  Future<Fields> postCommentary(
    String matchId, {
    required int version,
    required int eventSeq,
    required String message,
  }) => commands.send('${sport.root}/matches/$matchId/commentary', {
    'version': version,
    'eventSeq': eventSeq,
    'message': message.trim(),
  });
  Future<Fields> finalizeMatch(String matchId, {required int version}) =>
      commands.send('${sport.root}/matches/$matchId/finalize', {
        'version': version,
      });

  Listing timelineQuery(
    String matchId, {
    required String tournamentId,
    required int bracketVersion,
    bool includeVoided = false,
  }) {
    var q = _collection('publicFixtures')
        .doc(matchId)
        .collection('timeline')
        .where('schemaVersion', isEqualTo: 2)
        .where('sport', isEqualTo: sport.name)
        .where('tournamentId', isEqualTo: tournamentId)
        .where('bracketVersion', isEqualTo: bracketVersion);
    if (!includeVoided) {
      q = q.where('voided', isEqualTo: false);
    }
    return q.orderBy('seq', descending: true);
  }

  Listing statsQuery(
    String matchId, {
    required String tournamentId,
    required int bracketVersion,
  }) => _collection('publicFixtures')
      .doc(matchId)
      .collection('stats')
      .where('schemaVersion', isEqualTo: 2)
      .where('sport', isEqualTo: sport.name)
      .where('tournamentId', isEqualTo: tournamentId)
      .where('bracketVersion', isEqualTo: bracketVersion)
      .orderBy('teamSide')
      .orderBy('jerseyNumber');
  Listing roster(String team, String status) => _collection('teams')
      .doc(team)
      .collection('players')
      .where('status', isEqualTo: status)
      .orderBy('createdAt');

  Stream<Fields> event(String id) {
    if (id.isEmpty || id.contains('/')) throw const FormatException();
    return db
        .collection('publicEvents')
        .doc('${sport.name}_$id')
        .snapshots(includeMetadataChanges: true)
        .map((doc) {
          final d = doc.data();
          if (d == null ||
              d['sport'] != sport.name ||
              d['tournamentId'] != id ||
              d['rulesVersion'] != 1 ||
              d['visibility'] != 'public' ||
              d['schemaVersion'] != 2) {
            throw const FormatException();
          }
          sport.settings(d['config']);
          return {...d, 'cached': doc.metadata.isFromCache};
        });
  }

  Fields get _base => {
    'sport': sport.name,
    'schemaVersion': 2,
    'createdAt': FieldValue.serverTimestamp(),
    'updatedAt': FieldValue.serverTimestamp(),
  };
  Future<void> createTeam(String name) async {
    await _collection('teams').add({
      ..._base,
      'name': name.trim(),
      'ownerUid': uid,
      'status': 'active',
      'playerCount': 0,
      'rosterVersion': 0,
    });
  }

  Future<void> rename(String collection, String id, String name) async {
    if (collection != 'teams') throw ArgumentError();
    await _collection(collection).doc(id).update({
      'name': name.trim(),
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }

  Future<void> addPlayer(String team, Player player) =>
      savePlayer(team, player);
  Future<void> savePlayer(String team, Player player, {EditRecord? current}) {
    if (player.sport != sport) throw ArgumentError();
    final path = '${sport.root}/teams/$team/players';
    return commands.send(current == null ? path : '$path/${current.id}', {
      'displayName': player.name.trim(),
      'role': player.role,
      'jerseyNumber': player.jersey,
      if (current != null) 'revision': current.revision,
    }, patch: current != null);
  }

  Future<void> archive(String team, EditRecord player) => commands.send(
    '${sport.root}/teams/$team/players/${player.id}/archive',
    {'revision': player.revision},
  );
  Future<void> draft(
    String name,
    String venue,
    DateTime start,
    int capacity,
    Settings settings, {
    required DateTime deadline,
    required String zone,
    EditRecord? current,
  }) {
    if (settings.sport != sport) throw ArgumentError();
    final path = '${sport.root}/tournaments';
    return commands.send(current == null ? path : '$path/${current.id}', {
      'name': name.trim(),
      'venue': venue.trim(),
      'startsAt': start.millisecondsSinceEpoch,
      'registrationDeadline': deadline.millisecondsSinceEpoch,
      'timeZone': zone,
      'capacity': capacity,
      'config': settings.toMap(),
      if (current != null) 'revision': current.revision,
    }, patch: current != null);
  }

  Future<void> transition(SportRow event, String action, {String? reason}) =>
      commands.send('${sport.root}/tournaments/${event.id}/$action', {
        'revision': event['revision'],
        if (reason != null) 'reason': reason,
      });
}
