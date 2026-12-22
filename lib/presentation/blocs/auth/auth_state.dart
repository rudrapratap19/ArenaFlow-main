part of 'auth_bloc.dart';

abstract class AuthState extends Equatable {
  const AuthState();

  @override
  List<Object?> get props => [];
}

class AuthInitial extends AuthState {}

class AuthLoading extends AuthState {}

class AuthAuthenticated extends AuthState {
  final UserModel user;

  const AuthAuthenticated({required this.user});

  @override
  List<Object?> get props => [user];
}

class AuthUnauthenticated extends AuthState {}

class AuthError extends AuthState {
  final String message;

  const AuthError({required this.message});

  @override
  List<Object?> get props => [message];
}

class AuthPasswordResetSent extends AuthState {}

class AuthProfileUnavailable extends AuthState {}

class AuthEmailUnverified extends AuthState {
  final String email;
  final DateTime? resendAt;
  final String message;
  const AuthEmailUnverified(this.email, this.resendAt, this.message);
  @override
  List<Object?> get props => [email, resendAt, message];
}

class AuthRestricted extends AuthState {
  final Restriction reason;
  const AuthRestricted(this.reason);
  @override
  List<Object> get props => [reason];
}
