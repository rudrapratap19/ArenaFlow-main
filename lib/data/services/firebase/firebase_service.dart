import 'package:firebase_core/firebase_core.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

class FirebaseService {
  FirebaseService(FirebaseApp app)
    : _auth = FirebaseAuth.instanceFor(app: app),
      _firestore = FirebaseFirestore.instanceFor(app: app);
  final FirebaseAuth _auth;
  final FirebaseFirestore _firestore;

  Stream<QuerySnapshot<Map<String, dynamic>>> get activeOrganizers => _firestore
      .collection('organizerProfiles')
      .where('active', isEqualTo: true)
      .limit(30)
      .snapshots();

  // Getters
  FirebaseAuth get auth => _auth;
  FirebaseFirestore get firestore => _firestore;
  User? get currentUser => _auth.currentUser;
  String? get currentUserId => _auth.currentUser?.uid;
  bool get isAuthenticated => _auth.currentUser != null;

  // Auth Stream
  Stream<User?> get authStateChanges => _auth.authStateChanges();

  // Collection References
  CollectionReference<Map<String, dynamic>> get usersCollection =>
      _firestore.collection('users');
  CollectionReference get teamsCollection => _firestore.collection('teams');
  CollectionReference get playersCollection => _firestore.collection('players');
  CollectionReference get matchesCollection => _firestore.collection('matches');
  CollectionReference get tournamentsCollection =>
      _firestore.collection('tournaments');
  CollectionReference get tournamentMatchesCollection =>
      _firestore.collection('tournamentMatches');
  CollectionReference get performancesCollection =>
      _firestore.collection('performances');

  // Get document reference by ID
  DocumentReference<Map<String, dynamic>> getUserDoc(String uid) =>
      usersCollection.doc(uid);
  DocumentReference getTeamDoc(String teamId) => teamsCollection.doc(teamId);
  DocumentReference getPlayerDoc(String playerId) =>
      playersCollection.doc(playerId);
  DocumentReference getMatchDoc(String matchId) =>
      matchesCollection.doc(matchId);
  DocumentReference getTournamentDoc(String tournamentId) =>
      tournamentsCollection.doc(tournamentId);
  DocumentReference getTournamentMatchDoc(String matchId) =>
      tournamentMatchesCollection.doc(matchId);
}
