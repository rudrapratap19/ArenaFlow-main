import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:equatable/equatable.dart';

enum UserRole { participant, organizer }

class UserModel extends Equatable {
  final String uid;
  final String name;
  final UserRole role;
  final List<String> approvedSports;

  const UserModel({
    required this.uid,
    required this.name,
    this.approvedSports = const [],
    required this.role,
  });

  factory UserModel.fromMap(String uid, Map<String, dynamic> data) {
    if (data['schemaVersion'] != 2 || data['accountStatus'] != 'active') {
      throw const FormatException('Unavailable profile');
    }
    return UserModel(
      uid: uid,
      approvedSports: List<String>.unmodifiable(
        data['approvedSports'] ??
            (data['role'] == 'organizer' ? ['football'] : []),
      ),
      name: data['displayName'] as String,
      role: UserRole.values.byName(data['role'] as String),
    );
  }

  static Map<String, dynamic> newParticipant(String name) => {
    'displayName': name.trim(),
    'role': UserRole.participant.name,
    'accountStatus': 'active',
    'createdAt': FieldValue.serverTimestamp(),
    'updatedAt': FieldValue.serverTimestamp(),
    'schemaVersion': 2,
  };

  bool get isOrganizer => role == UserRole.organizer;

  @override
  List<Object> get props => [uid, name, role, approvedSports];
}

class OrganizerProfile {
  final String uid;
  final String name;
  const OrganizerProfile(this.uid, this.name);
}
