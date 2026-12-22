import 'package:firebase_auth/firebase_auth.dart';
import '../../models/auth/user_model.dart';
import '../../services/firebase/firebase_service.dart';

enum Restriction { suspended, deletionPending, disabled }

class AccountRestricted implements Exception {
  final Restriction reason;
  const AccountRestricted(this.reason);
}

class ProfileUnavailable implements Exception {
  const ProfileUnavailable();
}

class AuthRepository {
  final FirebaseService _firebase;
  AuthRepository({required FirebaseService firebaseService})
    : _firebase = firebaseService;

  String? _pendingName;
  String? _pendingUid;
  String? get unverifiedEmail {
    final user = _firebase.currentUser;
    return user != null && !user.emailVerified ? user.email ?? '' : null;
  }

  Future<void> sendVerification() async {
    final user = _firebase.currentUser;
    if (user == null || user.emailVerified) throw const ProfileUnavailable();
    await user.sendEmailVerification();
  }

  // The first server snapshot also covers changes between the transaction and subscription.
  Stream<void> profileChanges(UserModel profile) {
    // Keep a single subscription across promotions and revocations. Compare
    // each server snapshot to the last one, not the login-time role.
    var last = (
      profile.role.name,
      'active',
      2,
      profile.name,
      profile.approvedSports.join(','),
    );
    return _firebase
        .getUserDoc(profile.uid)
        .snapshots(includeMetadataChanges: true)
        .where(
          (doc) => !doc.metadata.isFromCache && !doc.metadata.hasPendingWrites,
        )
        .where((doc) {
          final data = doc.data();
          final next = (
            data?['role'] as String? ?? '',
            data?['accountStatus'] as String? ?? '',
            data?['schemaVersion'] as int? ?? 0,
            data?['displayName'] as String? ?? '',
            (data?['approvedSports'] as List?)?.join(',') ??
                (data?['role'] == 'organizer' ? 'football' : ''),
          );
          if (next == last) return false;
          last = next;
          return true;
        })
        .map((_) {});
  }

  Stream<User?> get authStateChanges => _firebase.authStateChanges;

  Future<UserModel> signIn(String email, String password) async {
    final result = await _firebase.auth.signInWithEmailAndPassword(
      email: email.trim(),
      password: password,
    );
    return _profile(result.user!);
  }

  Future<UserModel> signUp(String name, String email, String password) async {
    final result = await _firebase.auth.createUserWithEmailAndPassword(
      email: email.trim(),
      password: password,
    );
    _pendingName = name.trim();
    _pendingUid = result.user!.uid;
    return _profile(result.user!);
  }

  Future<void> signOut() async {
    _pendingName = null;
    _pendingUid = null;
    await _firebase.auth.signOut();
  }

  Future<void> resetPassword(String email) async {
    try {
      await _firebase.auth.sendPasswordResetEmail(email: email.trim());
    } on FirebaseAuthException catch (e) {
      if (e.code != 'user-not-found') rethrow;
    }
  }

  Future<UserModel?> checkAuthState({bool refreshIdentity = true}) async {
    final user = _firebase.currentUser;
    if (user == null) return null;
    // A Firestore profile event already has a live identity. Forcing an ID
    // token rotation here would tear down the stream that delivered it.
    if (!refreshIdentity) return _profile(user);
    final needsVerification = !user.emailVerified;
    await user.reload();
    final fresh = _firebase.currentUser;
    if (fresh == null || fresh.uid != user.uid) return null;
    if (needsVerification && fresh.emailVerified) {
      await fresh.getIdToken(true);
    }
    return _profile(fresh);
  }

  // A retry after interrupted signup must never replace an approved profile.
  Future<UserModel> _profile(User user) async {
    try {
      final ref = _firebase.getUserDoc(user.uid);
      final profile = await _firebase.firestore.runTransaction((tx) async {
        final existing = (await tx.get(ref)).data();
        if (existing != null) {
          for (final reason in Restriction.values) {
            if (existing['accountStatus'] == reason.name) {
              throw AccountRestricted(reason);
            }
          }
          return UserModel.fromMap(user.uid, existing);
        }
        final displayName =
            (_pendingUid == user.uid ? _pendingName : null) ?? 'Participant';
        final data = UserModel.newParticipant(displayName);
        tx.set(ref, data);
        return UserModel.fromMap(user.uid, data);
      });
      if (_firebase.currentUser?.uid != user.uid) {
        throw const ProfileUnavailable();
      }
      _pendingName = null;
      _pendingUid = null;
      return profile;
    } on AccountRestricted {
      rethrow;
    } catch (_) {
      throw const ProfileUnavailable();
    }
  }
}
